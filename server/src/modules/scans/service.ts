import type { Types } from "mongoose";
import { Alert, Batch, Brand, Claim, Product, ScanEvent, Unit } from "../../db/models.js";
import { conflict, badRequest } from "../../lib/errors.js";
import { encrypt, keyedHash } from "../../lib/crypto.js";
import type { GeoInfo } from "../../lib/geo.js";
import { verifyCode } from "../codes/codes.js";
import { serializeProduct } from "../products/routes.js";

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
  type: "multi_city" | "post_claim_scan" | "forged_code",
  message: string,
  refs: { unitId?: Types.ObjectId; batchId?: Types.ObjectId; productId?: Types.ObjectId },
  cities: string[],
) {
  // One open alert per unit and type; later scans just add cities to it.
  if (refs.unitId) {
    await Alert.findOneAndUpdate(
      { brandId, unitId: refs.unitId, type, status: "open" },
      { $setOnInsert: { brandId, type, ...refs }, $set: { message }, $addToSet: { cities: { $each: cities } } },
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
      await ScanEvent.create({ brandId: verified.brandId, result: "invalid_signature", deviceHash, ipHash, ...geoFields });
      await raiseAlert(
        verified.brandId,
        "forged_code",
        `Someone scanned a code with your key id but a forged signature${where ? ` in ${where}` : ""}.`,
        {},
        where ? [where] : [],
      );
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

  const previous = await ScanEvent.find({ unitId: unit._id }).sort({ at: -1 }).limit(20).lean();
  const isDuplicateOfLast =
    !!deviceHash && previous[0]?.deviceHash === deviceHash && Date.now() - previous[0].at.getTime() < DEDUPE_MS;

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
    });
    const now = new Date();
    await Unit.updateOne(
      { _id: unit._id },
      {
        $inc: { scanCount: 1 },
        $set: { lastScanAt: now },
        $min: { firstScanAt: now },
        ...(where ? { $addToSet: { cities: where } } : {}),
      },
    );
    const refs = { unitId: unit._id, batchId: unit.batchId, productId: unit.productId };
    if (status === "already_claimed") {
      await raiseAlert(
        unit.brandId,
        "post_claim_scan",
        `Unit #${unit.seq} of batch ${batch.batchNumber} was scanned${where ? ` in ${where}` : ""} after a customer claimed it${unit.claimCity ? ` in ${unit.claimCity}` : ""}.`,
        refs,
        [unit.claimCity, where].filter((c): c is string => !!c),
      );
    } else if (status === "suspicious") {
      await raiseAlert(
        unit.brandId,
        "multi_city",
        `Unit #${unit.seq} of batch ${batch.batchNumber} has been scanned in ${cities.size} cities.`,
        refs,
        [...cities],
      );
    }
  }

  return {
    status,
    brand: { name: brand.name, phoneCapture: !!brand.settings?.phoneCapture },
    product: serializeProduct(product),
    batch: {
      batchNumber: batch.batchNumber,
      mfgDate: batch.mfgDate ?? null,
      expiryDate: batch.expiryDate ?? null,
      recalled: batch.status === "recalled",
    },
    unit: {
      seq: unit.seq,
      scanCount: unit.scanCount + (isDuplicateOfLast ? 0 : 1),
      firstScanAt: unit.firstScanAt ?? new Date(),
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

export async function claimUnit(
  code: string,
  input: { deviceId: string; phone?: string; consent?: boolean },
  ctx: { geo: GeoInfo; pepper: string; masterKey: string },
) {
  const verified = await verifyCode(code);
  if (!verified.ok) throw badRequest("This code is not genuine");
  const unit = await Unit.findOne({ serial: verified.parsed.serial, brandId: verified.brandId }).lean();
  if (!unit) throw badRequest("This code is not genuine");
  const [brand, batch] = await Promise.all([
    Brand.findById(unit.brandId).lean(),
    Batch.findOne({ _id: unit.batchId, brandId: unit.brandId }).lean(),
  ]);
  if (!brand || !batch) throw badRequest("This code is not genuine");
  if (batch.status === "recalled") throw badRequest("This batch was recalled and can't be claimed");

  let phone: string | undefined;
  if (input.phone) {
    if (!brand.settings?.phoneCapture) throw badRequest("This brand doesn't collect phone numbers");
    if (!input.consent) throw badRequest("consent: please agree before sharing your phone number");
    phone = normalizePhone(input.phone);
  }

  const city = cityLabel(ctx.geo);
  const deviceHash = keyedHash(`d:${input.deviceId}`, ctx.pepper);
  // Atomic: only the first claimer wins, even if two people press "claim" at once.
  const claimed = await Unit.findOneAndUpdate(
    { _id: unit._id, claimedAt: { $exists: false } },
    { $set: { claimedAt: new Date(), claimCity: city, claimDeviceHash: deviceHash } },
    { new: true },
  ).lean();
  if (!claimed) throw conflict("This product was already claimed");

  await Claim.create({
    brandId: unit.brandId,
    unitId: unit._id,
    productId: unit.productId,
    city,
    ...(phone ? { phoneEnc: encrypt(phone, ctx.masterKey), phoneLast4: phone.slice(-4), consentAt: new Date() } : {}),
  });
  return { claimedAt: claimed.claimedAt, city: city ?? null };
}
