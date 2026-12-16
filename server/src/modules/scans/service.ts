import { randomInt } from "node:crypto";
import { Types } from "mongoose";
import { Alert, Batch, Brand, Claim, Customer, OtpChallenge, Product, ScanEvent, Unit } from "../../db/models.js";
import { conflict, badRequest, HttpError } from "../../lib/errors.js";
import { decrypt, encrypt, keyedHash, safeEqual } from "../../lib/crypto.js";
import type { OtpSender } from "../../lib/sms.js";
import { rulesModel, type RiskModel } from "../risk/model.js";
import { scanFeatures } from "../risk/features.js";
import type { GeoInfo } from "../../lib/geo.js";
import { verifyCode } from "../codes/codes.js";
import { serializeProduct } from "../products/routes.js";
import {
  addMonths,
  effectiveReward,
  hasAnyReward,
  needsRegistration,
  publicOffer,
  type Reward,
} from "../rewards/rewards.js";

export type ScanStatus =
  | "invalid" // code wasn't minted by any brand (forged or mistyped)
  | "first_scan" // genuine, nobody has scanned it before
  | "repeat_scan" // genuine, scanned before but nothing suspicious
  | "claimed_by_you" // genuine, this device claimed it
  | "already_claimed" // genuine code but someone else claimed it: likely copied
  | "suspicious" // same code seen in several cities: likely copied
  | "recalled"; // brand recalled this batch

export interface ScanContext {
  deviceId?: string;
  ip?: string;
  geo: GeoInfo;
  pepper: string;
  /** Scores fraud risk; defaults to the built-in rules. */
  risk?: RiskModel;
  /** Clock override for replaying history (demo seed, tests). */
  now?: Date;
}

/** Repeat scans from the same device within this window don't count again. */
const DEDUPE_MS = 10 * 60 * 1000;
const FORGED_ALERT_WINDOW_MS = 60 * 60 * 1000;

function cityLabel(g: { city?: string | null; country?: string | null }): string | undefined {
  if (!g.city) return g.country ?? undefined;
  return g.country ? `${g.city}, ${g.country}` : g.city;
}

async function raiseAlert(
  brandId: Types.ObjectId,
  type: "multi_city" | "post_claim_scan" | "forged_code" | "high_risk",
  message: string,
  refs: { unitId?: Types.ObjectId; batchId?: Types.ObjectId; productId?: Types.ObjectId },
  cities: string[],
  risk?: { score: number; reasons: string[] },
) {
  // One open alert per unit and type; later scans just add cities and reasons to it.
  if (refs.unitId) {
    await Alert.findOneAndUpdate(
      { brandId, unitId: refs.unitId, type, status: "open" },
      {
        $setOnInsert: { brandId, type, ...refs },
        // Reasons describe the latest scan, which carries the fullest picture.
        $set: { message, ...(risk ? { reasons: risk.reasons } : {}) },
        $addToSet: { cities: { $each: cities } },
        ...(risk ? { $max: { riskScore: risk.score } } : {}),
      },
      { upsert: true },
    );
    return;
  }
  const recent = await Alert.exists({ brandId, type, createdAt: { $gt: new Date(Date.now() - FORGED_ALERT_WINDOW_MS) } });
  if (!recent) await Alert.create({ brandId, type, message, cities, ...refs });
}

export async function recordScan(code: string, ctx: ScanContext) {
  const deviceHash = ctx.deviceId ? keyedHash(`d:${ctx.deviceId}`, ctx.pepper) : undefined;
  const ipHash = ctx.ip ? keyedHash(`ip:${ctx.ip}`, ctx.pepper) : undefined;
  const where = cityLabel(ctx.geo);
  const geoFields = {
    city: ctx.geo.city,
    region: ctx.geo.region,
    country: ctx.geo.country,
    lat: ctx.geo.lat,
    lng: ctx.geo.lng,
  };

  const verified = await verifyCode(code);
  if (!verified.ok) {
    if (verified.reason === "bad_signature" && verified.brandId) {
      await ScanEvent.create({ brandId: verified.brandId, result: "invalid_signature", deviceHash, ipHash, ...geoFields, at: ctx.now ?? new Date() });
      await raiseAlert(
        verified.brandId,
        "forged_code",
        `Someone scanned a code with your key id but a forged signature${where ? ` in ${where}` : ""}.`,
        {},
        where ? [where] : [],
      );
    }
    if (verified.reason === "revoked_key" && verified.brandId) {
      // The brand withdrew this key (e.g. it leaked), so its codes can't be trusted.
      await ScanEvent.create({ brandId: verified.brandId, result: "revoked_key", deviceHash, ipHash, ...geoFields, at: ctx.now ?? new Date() });
      return { status: "invalid" as ScanStatus, reason: "revoked_key" as const };
    }
    return { status: "invalid" as ScanStatus };
  }

  const unit = await Unit.findOne({ serial: verified.parsed.serial, brandId: verified.brandId }).lean();
  if (!unit) return { status: "invalid" as ScanStatus };

  const [brand, batch, product] = await Promise.all([
    Brand.findById(unit.brandId).lean(),
    Batch.findOne({ _id: unit.batchId, brandId: unit.brandId }).lean(),
    Product.findOne({ _id: unit.productId, brandId: unit.brandId }).lean(),
  ]);
  if (!brand || !batch || !product) return { status: "invalid" as ScanStatus };

  const now = ctx.now ?? new Date();
  const previous = await ScanEvent.find({ unitId: unit._id, at: { $lte: now } }).sort({ at: -1 }).limit(50).lean();
  const isDuplicateOfLast =
    !!deviceHash && previous[0]?.deviceHash === deviceHash && now.getTime() - previous[0].at.getTime() < DEDUPE_MS;

  const claimedByThisDevice = !!unit.claimedAt && !!deviceHash && unit.claimDeviceHash === deviceHash;
  const cities = new Set(unit.cities);
  if (where) cities.add(where);
  const threshold = brand.settings?.cityAlertThreshold ?? 2;

  let status: ScanStatus;
  if (batch.status === "recalled") status = "recalled";
  else if (unit.claimedAt && !claimedByThisDevice) status = "already_claimed";
  else if (claimedByThisDevice) status = "claimed_by_you";
  else if (unit.scanCount === 0 || (isDuplicateOfLast && unit.scanCount === 1)) status = "first_scan";
  else if (cities.size >= threshold) status = "suspicious";
  else status = "repeat_scan";

  if (!isDuplicateOfLast) {
    const features = await scanFeatures({
      brandId: unit.brandId,
      unitId: unit._id,
      previous,
      cities: cities.size,
      cityThreshold: threshold,
      claimedByOther: !!unit.claimedAt && !claimedByThisDevice,
      markets: batch.markets ?? [],
      mfgDate: batch.mfgDate,
      geo: ctx.geo,
      deviceHash,
      ipHash,
      now,
    });
    const last = previous[0];
    const risk = await (ctx.risk ?? rulesModel).assess(features, {
      where,
      previousWhere: last ? cityLabel({ city: last.city, country: last.country }) : undefined,
      claimWhere: unit.claimCity ?? undefined,
      markets: batch.markets ?? [],
    });
    // A clean-looking scan with strong fraud signals (say, impossible travel) is
    // shown to the shopper as suspicious.
    if (risk.level === "high" && (status === "first_scan" || status === "repeat_scan")) status = "suspicious";
    const reasons = risk.signals.map((s) => s.reason);

    const result = status === "claimed_by_you" ? "repeat_scan" : status;
    await ScanEvent.create({
      brandId: unit.brandId,
      unitId: unit._id,
      batchId: unit.batchId,
      productId: unit.productId,
      result,
      deviceHash,
      ipHash,
      ...geoFields,
      at: now,
      risk: { score: risk.score, level: risk.level, signals: risk.signals.map((s) => s.id), model: risk.model },
      features,
    });
    await Unit.updateOne(
      { _id: unit._id },
      {
        $inc: { scanCount: 1 },
        $set: {
          lastScanAt: now,
          ...(risk.score > 0 && risk.score >= (unit.riskScore ?? 0) ? { riskReasons: reasons } : {}),
        },
        $min: { firstScanAt: now },
        $max: { riskScore: risk.score },
        ...(where ? { $addToSet: { cities: where } } : {}),
      },
    );
    // The alert's own message already states its main signal, so list the others.
    const alertRisk = (skip?: string) => ({
      score: risk.score,
      reasons: risk.signals.filter((x) => x.id !== skip).map((x) => x.reason),
    });
    const refs = { unitId: unit._id, batchId: unit.batchId, productId: unit.productId };
    if (status === "already_claimed") {
      await raiseAlert(
        unit.brandId,
        "post_claim_scan",
        `Unit #${unit.seq} of batch ${batch.batchNumber} was scanned${where ? ` in ${where}` : ""} after a customer claimed it${unit.claimCity ? ` in ${unit.claimCity}` : ""}.`,
        refs,
        [unit.claimCity, where].filter((c): c is string => !!c),
        alertRisk("post_claim"),
      );
    } else if (status === "suspicious" && cities.size >= threshold) {
      await raiseAlert(
        unit.brandId,
        "multi_city",
        `Unit #${unit.seq} of batch ${batch.batchNumber} has been scanned in ${cities.size} cities.`,
        refs,
        [...cities],
        alertRisk("multi_city"),
      );
    } else if (risk.level === "high" && status !== "recalled") {
      await raiseAlert(
        unit.brandId,
        "high_risk",
        `Unit #${unit.seq} of batch ${batch.batchNumber}: ${risk.signals[0]?.reason ?? "unusual scan pattern"}`,
        refs,
        where ? [where] : [],
        alertRisk(risk.signals[0]?.id),
      );
    }
  }

  const reward = effectiveReward(product, batch);
  const rewards = await scanRewards(unit, reward, claimedByThisDevice);

  return {
    status,
    brand: {
      name: brand.name,
      phoneCapture: !!brand.settings?.phoneCapture || rewards.needsPhone,
      support: { email: brand.settings?.supportEmail || null, phone: brand.settings?.supportPhone || null },
    },
    rewards: { offer: rewards.offer, mine: rewards.mine },
    // The product's reward config (incl. certificate link) is never public; see `rewards`.
    product: (({ reward: _reward, ...rest }) => rest)(serializeProduct(product)),
    batch: {
      batchNumber: batch.batchNumber,
      mfgDate: batch.mfgDate ?? null,
      expiryDate: batch.expiryDate ?? null,
      recalled: batch.status === "recalled",
    },
    unit: {
      seq: unit.seq,
      scanCount: unit.scanCount + (isDuplicateOfLast ? 0 : 1),
      firstScanAt: unit.firstScanAt ?? now,
    },
    // Only coarse location and time of earlier scans are public, never device or IP data.
    previousScans: previous
      .filter((e) => !(isDuplicateOfLast && e === previous[0]))
      .slice(0, 5)
      .map((e) => ({ at: e.at, city: e.city ?? null, country: e.country ?? null })),
    claim: unit.claimedAt ? { claimedAt: unit.claimedAt, city: unit.claimCity ?? null } : null,
    canClaim: !unit.claimedAt && batch.status !== "recalled",
  };
}

export function normalizePhone(raw: string): string {
  const cleaned = raw.replace(/[\s().-]/g, "");
  if (!/^\+?[1-9][0-9]{7,14}$/.test(cleaned)) throw badRequest("phone: enter a valid number with country code");
  return cleaned.startsWith("+") ? cleaned : `+${cleaned}`;
}

export async function loadGenuineUnit(code: string) {
  const verified = await verifyCode(code);
  if (!verified.ok) throw badRequest("This code is not genuine");
  const unit = await Unit.findOne({ serial: verified.parsed.serial, brandId: verified.brandId }).lean();
  if (!unit) throw badRequest("This code is not genuine");
  const [brand, batch, product] = await Promise.all([
    Brand.findById(unit.brandId).lean(),
    Batch.findOne({ _id: unit.batchId, brandId: unit.brandId }).lean(),
    Product.findOne({ _id: unit.productId, brandId: unit.brandId }).lean(),
  ]);
  if (!brand || !batch || !product) throw badRequest("This code is not genuine");
  return { unit, brand, batch, product, reward: effectiveReward(product, batch) };
}

interface PhoneInput {
  phone?: string;
  consent?: boolean;
}

function acceptPhone(input: PhoneInput, allowed: boolean): string | undefined {
  if (!input.phone) return undefined;
  if (!allowed) throw badRequest("This brand doesn't collect phone numbers");
  if (!input.consent) throw badRequest("consent: please agree before sharing your phone number");
  return normalizePhone(input.phone);
}

/** Adds the claim to the shopper's loyalty account (created on first claim). */
async function registerCustomer(brandId: Types.ObjectId, phone: string, points: number, ctx: { pepper: string; masterKey: string }) {
  const now = new Date();
  return Customer.findOneAndUpdate(
    { brandId, phoneHash: keyedHash(`p:${phone}`, ctx.pepper) },
    {
      $setOnInsert: { phoneEnc: encrypt(phone, ctx.masterKey), phoneLast4: phone.slice(-4), consentAt: now },
      $inc: { points, claims: 1 },
      $set: { lastClaimAt: now },
    },
    { upsert: true, returnDocument: "after" },
  ).lean();
}

function personalRewards(reward: Reward, registered: boolean, claimedAt: Date) {
  return {
    warrantyUntil: registered && reward.warrantyMonths > 0 ? addMonths(claimedAt, reward.warrantyMonths) : undefined,
    points: registered ? reward.loyaltyPoints : 0,
    certificateUrl: reward.certificateUrl || undefined,
    certificateLabel: reward.certificateUrl ? reward.certificateLabel || "Lab report" : undefined,
    grantedAt: new Date(),
  };
}

export type ClaimRewardsView = ReturnType<typeof claimRewardsView>;

export function claimRewardsView(
  claim: { rewards?: { warrantyUntil?: Date | null; points?: number | null; certificateUrl?: string | null; certificateLabel?: string | null } | null; phoneLast4?: string | null; customerId?: unknown },
  customer: { points?: number | null } | null,
) {
  const r = claim.rewards ?? {};
  return {
    registered: !!claim.customerId,
    phoneLast4: claim.phoneLast4 ?? null,
    warrantyUntil: r.warrantyUntil ?? null,
    points: r.points ?? 0,
    totalPoints: customer?.points ?? null,
    certificate: r.certificateUrl ? { url: r.certificateUrl, label: r.certificateLabel || "Lab report" } : null,
  };
}

/** Phone verification settings, passed in from the app's dependencies. */
export interface ClaimCtx {
  pepper: string;
  masterKey: string;
  /** Texts one-time codes. Undefined or null: verification is off and numbers are trusted. */
  otp?: OtpSender | null;
}

export async function claimUnit(
  code: string,
  input: { deviceId: string } & PhoneInput,
  ctx: ClaimCtx & { geo: GeoInfo },
) {
  const { unit, brand, batch, reward } = await loadGenuineUnit(code);
  if (batch.status === "recalled") throw badRequest("This batch was recalled and can't be claimed");
  const phone = acceptPhone(input, !!brand.settings?.phoneCapture || needsRegistration(reward));

  const city = cityLabel(ctx.geo);
  const deviceHash = keyedHash(`d:${input.deviceId}`, ctx.pepper);
  // Atomic: only the first claimer wins, even if two people press "claim" at once.
  const claimed = await Unit.findOneAndUpdate(
    { _id: unit._id, claimedAt: { $exists: false } },
    { $set: { claimedAt: new Date(), claimCity: city, claimDeviceHash: deviceHash } },
    { returnDocument: "after" },
  ).lean();
  if (!claimed) throw conflict("This product was already claimed");

  // With verification on, the pack is claimed now and the phone is attached once
  // the shopper types the code we text them.
  const verify = !!(phone && ctx.otp);
  const customer = phone && !verify ? await registerCustomer(unit.brandId, phone, reward.loyaltyPoints, ctx) : null;
  const claim = await Claim.create({
    brandId: unit.brandId,
    unitId: unit._id,
    productId: unit.productId,
    city,
    rewards: personalRewards(reward, !!customer, claimed.claimedAt!),
    ...(phone && customer
      ? { phoneEnc: encrypt(phone, ctx.masterKey), phoneLast4: phone.slice(-4), consentAt: new Date(), customerId: customer._id }
      : {}),
  });
  const verification = verify
    ? await startVerification({ unitId: unit._id, brandId: unit.brandId, brandName: brand.name, deviceHash, phone: phone! }, ctx).catch(
        // The pack stays claimed; the shopper can ask for a new code from the page.
        (err: unknown) => {
          if (err instanceof HttpError) return { error: err.message };
          throw err;
        },
      )
    : null;
  return {
    claimedAt: claimed.claimedAt,
    city: city ?? null,
    rewards: claimRewardsView(claim.toObject(), customer),
    verification,
  };
}

async function loadOwnClaim(code: string, deviceId: string, pepper: string) {
  const loaded = await loadGenuineUnit(code);
  const deviceHash = keyedHash(`d:${deviceId}`, pepper);
  if (!loaded.unit.claimedAt || loaded.unit.claimDeviceHash !== deviceHash) {
    throw new HttpError(403, "Only the person who claimed this pack can register it", "forbidden");
  }
  return { ...loaded, deviceHash };
}

/**
 * Lets the shopper who claimed a unit add their phone afterwards, to activate the
 * warranty and collect points. Only the claiming device can do this, once. With
 * verification on, this texts a code and verifyClaim finishes the registration.
 */
export async function registerClaim(code: string, input: { deviceId: string; phone: string; consent?: boolean }, ctx: ClaimCtx) {
  const { unit, brand, reward, deviceHash } = await loadOwnClaim(code, input.deviceId, ctx.pepper);
  const phone = acceptPhone(input, !!brand.settings?.phoneCapture || needsRegistration(reward))!;
  if (ctx.otp) {
    if (await Claim.exists({ brandId: unit.brandId, unitId: unit._id, customerId: { $exists: true } })) {
      throw conflict("This pack is already registered");
    }
    const verification = await startVerification(
      { unitId: unit._id, brandId: unit.brandId, brandName: brand.name, deviceHash, phone },
      ctx,
    );
    return { verification };
  }
  return { rewards: await attachPhone(unit, reward, phone, ctx) };
}

/** Checks the texted code and, if it matches, ties the phone and rewards to the claim. */
export async function verifyClaim(code: string, input: { deviceId: string; challengeId: string; otp: string }, ctx: ClaimCtx) {
  const { unit, reward, deviceHash } = await loadOwnClaim(code, input.deviceId, ctx.pepper);
  if (!Types.ObjectId.isValid(input.challengeId)) throw badRequest("This code has expired. Ask for a new one.");
  const challenge = await OtpChallenge.findOne({ _id: input.challengeId, unitId: unit._id, deviceHash, verifiedAt: { $exists: false } }).lean();
  if (!challenge || challenge.expiresAt.getTime() < Date.now()) throw badRequest("This code has expired. Ask for a new one.");
  if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
    throw new HttpError(429, "Too many wrong codes. Ask for a new one.", "otp_locked");
  }
  const ok = safeEqual(otpHash(String(challenge._id), input.otp, ctx.pepper), challenge.codeHash);
  if (!ok) {
    const after = await OtpChallenge.findOneAndUpdate({ _id: challenge._id }, { $inc: { attempts: 1 } }, { returnDocument: "after" }).lean();
    const left = OTP_MAX_ATTEMPTS - (after?.attempts ?? OTP_MAX_ATTEMPTS);
    throw badRequest(left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong codes. Ask for a new one.");
  }
  // Single use: only one request can mark it verified.
  const won = await OtpChallenge.findOneAndUpdate(
    { _id: challenge._id, verifiedAt: { $exists: false } },
    { $set: { verifiedAt: new Date() } },
  ).lean();
  if (!won) throw conflict("This pack is already registered");
  const phone = decrypt(challenge.phoneEnc, ctx.masterKey);
  return { rewards: await attachPhone(unit, reward, phone, ctx) };
}

async function attachPhone(
  unit: { _id: Types.ObjectId; brandId: Types.ObjectId; claimedAt?: Date | null },
  reward: Reward,
  phone: string,
  ctx: ClaimCtx,
) {
  // Reserve the claim first so a double submit can't award points twice.
  const reserved = await Claim.findOneAndUpdate(
    { brandId: unit.brandId, unitId: unit._id, customerId: { $exists: false }, "rewards.registering": { $ne: true } },
    { $set: { "rewards.registering": true } },
  ).lean();
  if (!reserved) throw conflict("This pack is already registered");

  const customer = await registerCustomer(unit.brandId, phone, reward.loyaltyPoints, ctx);
  const granted = personalRewards(reward, true, unit.claimedAt ?? new Date());
  const claim = await Claim.findOneAndUpdate(
    { _id: reserved._id },
    {
      $set: {
        customerId: customer!._id,
        phoneEnc: encrypt(phone, ctx.masterKey),
        phoneLast4: phone.slice(-4),
        consentAt: new Date(),
        rewards: granted,
      },
    },
    { returnDocument: "after" },
  ).lean();
  return claimRewardsView(claim!, customer);
}

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_SENDS_PER_HOUR = 5;

function otpHash(challengeId: string, otp: string, pepper: string) {
  return keyedHash(`otp:${challengeId}:${otp.replace(/\D/g, "")}`, pepper);
}

export interface VerificationView {
  challengeId: string;
  phoneLast4: string;
  expiresAt: Date;
  resendAfterSeconds: number;
  /** Only with the console sender outside production, so the code can be tested locally. */
  devCode?: string;
}

/**
 * Texts a 6-digit code to the phone. Limits: one text per 30 seconds per pack,
 * five per hour per phone number, five wrong guesses per code.
 */
async function startVerification(
  target: { unitId: Types.ObjectId; brandId: Types.ObjectId; brandName: string; deviceHash: string; phone: string },
  ctx: ClaimCtx,
): Promise<VerificationView> {
  const sender = ctx.otp!;
  const now = Date.now();
  const phoneHash = keyedHash(`p:${target.phone}`, ctx.pepper);

  const last = await OtpChallenge.findOne({ unitId: target.unitId, deviceHash: target.deviceHash, verifiedAt: { $exists: false } })
    .sort({ lastSentAt: -1 })
    .lean();
  if (last && now - last.lastSentAt.getTime() < OTP_RESEND_MS) {
    const wait = Math.ceil((OTP_RESEND_MS - (now - last.lastSentAt.getTime())) / 1000);
    throw new HttpError(429, `Please wait ${wait} seconds before asking for another code.`, "otp_wait");
  }
  const recent = await OtpChallenge.aggregate<{ sends: number }>([
    { $match: { phoneHash, lastSentAt: { $gt: new Date(now - 60 * 60 * 1000) } } },
    { $group: { _id: null, sends: { $sum: "$sends" } } },
  ]);
  if ((recent[0]?.sends ?? 0) >= OTP_MAX_SENDS_PER_HOUR) {
    throw new HttpError(429, "Too many codes were sent to this number. Try again in an hour.", "otp_limit");
  }

  // One live code per pack and phone: a new request replaces the old one.
  await OtpChallenge.deleteMany({ unitId: target.unitId, deviceHash: target.deviceHash, verifiedAt: { $exists: false } });
  const otp = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const challenge = new OtpChallenge({
    brandId: target.brandId,
    unitId: target.unitId,
    deviceHash: target.deviceHash,
    phoneHash,
    phoneEnc: encrypt(target.phone, ctx.masterKey),
    phoneLast4: target.phone.slice(-4),
    codeHash: "pending",
    expiresAt: new Date(now + OTP_TTL_MS),
    lastSentAt: new Date(now),
    purgeAt: new Date(now + 24 * 60 * 60 * 1000),
  });
  challenge.codeHash = otpHash(String(challenge._id), otp, ctx.pepper);
  await challenge.save();

  try {
    await sender.send(target.phone, otp, target.brandName);
  } catch (err) {
    await OtpChallenge.deleteOne({ _id: challenge._id });
    console.error("OTP send failed:", err instanceof Error ? err.message : err);
    throw new HttpError(502, "We couldn't send a text right now. Please try again in a minute.", "sms_failed");
  }
  return {
    challengeId: String(challenge._id),
    phoneLast4: challenge.phoneLast4,
    expiresAt: challenge.expiresAt,
    resendAfterSeconds: OTP_RESEND_MS / 1000,
    ...(sender.revealsCode && process.env.NODE_ENV !== "production" ? { devCode: otp } : {}),
  };
}

/** Rewards for the scan response: the offer, plus the claimer's own perks on their device. */
export async function scanRewards(
  unit: { _id: Types.ObjectId; brandId: Types.ObjectId },
  reward: Reward,
  claimedByThisDevice: boolean,
) {
  let mine: ClaimRewardsView | null = null;
  if (claimedByThisDevice) {
    const claim = await Claim.findOne({ brandId: unit.brandId, unitId: unit._id }).lean();
    if (claim) {
      const customer = claim.customerId ? await Customer.findOne({ brandId: unit.brandId, _id: claim.customerId }).lean() : null;
      mine = claimRewardsView(claim, customer);
    }
  }
  return { offer: hasAnyReward(reward) ? publicOffer(reward) : null, mine, needsPhone: needsRegistration(reward) };
}
