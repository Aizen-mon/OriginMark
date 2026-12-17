/**
 * Seeds a realistic demo brand so the console has something to show.
 *
 *   npm run seed:demo --workspace server -- --owner user_xxx [--reset]
 *
 * Creates "PureForm Nutrition" (a sports-supplement brand) owned by the given Clerk
 * user, with products, rewards, batches of signed units, and ~30 days of scans from
 * Indian cities: genuine first scans, claims with loyalty sign-ups, codes copied to
 * several cities, scans after a claim, forged codes, and a recalled batch.
 *
 * Scans and claims go through the same services the API uses, so alerts, claims and
 * customers are exactly what real traffic would produce; their timestamps are then
 * moved back to spread them over the last month. Uses a fixed random seed, so a
 * re-run with --reset produces the same story. Refuses to run in production.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import mongoose, { type Types } from "mongoose";
import { loadEnv } from "../config/env.js";
import { connectDb, disconnectDb } from "../db/connect.js";
import {
  Alert,
  Batch,
  Brand,
  Claim,
  Customer,
  FollowUpRule,
  FollowUpSend,
  Membership,
  Product,
  PurchaseReport,
  ReceiptImage,
  ScanEvent,
  Seller,
  SigningKey,
  Unit,
} from "../db/models.js";
import { formatCode, getOrCreateSigningKey } from "../modules/codes/codes.js";
import { createBatchWithUnits } from "../modules/batches/service.js";
import { claimUnit, recordScan } from "../modules/scans/service.js";
import { addMonths } from "../modules/rewards/rewards.js";
import { reportPurchase, type ReportInput } from "../modules/sellers/service.js";
import type { GeoInfo } from "../lib/geo.js";

const DEMO_SLUG = "pureform-demo";
const DAY = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;

// ---------------------------------------------------------------------------
// Deterministic randomness

let seed = 20261216;
function rand(): number {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const chance = (p: number) => rand() < p;
const deviceId = () => `demo-${Math.floor(rand() * 1e12).toString(36)}`;

// ---------------------------------------------------------------------------
// Data

interface City {
  city: string;
  region: string;
  lat: number;
  lng: number;
  weight: number;
}

const CITIES: City[] = [
  { city: "Mumbai", region: "MH", lat: 19.076, lng: 72.8777, weight: 18 },
  { city: "Delhi", region: "DL", lat: 28.6139, lng: 77.209, weight: 16 },
  { city: "Bengaluru", region: "KA", lat: 12.9716, lng: 77.5946, weight: 15 },
  { city: "Hyderabad", region: "TG", lat: 17.385, lng: 78.4867, weight: 10 },
  { city: "Pune", region: "MH", lat: 18.5204, lng: 73.8567, weight: 9 },
  { city: "Chennai", region: "TN", lat: 13.0827, lng: 80.2707, weight: 8 },
  { city: "Kolkata", region: "WB", lat: 22.5726, lng: 88.3639, weight: 6 },
  { city: "Ahmedabad", region: "GJ", lat: 23.0225, lng: 72.5714, weight: 5 },
  { city: "Jaipur", region: "RJ", lat: 26.9124, lng: 75.7873, weight: 4 },
  { city: "Chandigarh", region: "CH", lat: 30.7333, lng: 76.7794, weight: 3 },
  { city: "Lucknow", region: "UP", lat: 26.8467, lng: 80.9462, weight: 3 },
  { city: "Kochi", region: "KL", lat: 9.9312, lng: 76.2673, weight: 2 },
  { city: "Indore", region: "MP", lat: 22.7196, lng: 75.8577, weight: 2 },
];
const CITY_TOTAL = CITIES.reduce((s, c) => s + c.weight, 0);

function pickCity(except?: City[]): City {
  for (;;) {
    let r = rand() * CITY_TOTAL;
    for (const c of CITIES) {
      r -= c.weight;
      if (r <= 0) {
        if (!except?.includes(c)) return c;
        break;
      }
    }
  }
}

function geo(c: City, country = "IN"): GeoInfo {
  // Jitter within a few km so the hotspot map shows a spread, not a single dot.
  return {
    city: c.city,
    region: c.region,
    country,
    lat: +(c.lat + (rand() - 0.5) * 0.08).toFixed(4),
    lng: +(c.lng + (rand() - 0.5) * 0.08).toFixed(4),
  };
}

// Where shoppers say they bought packs. Genuine buyers mostly name official stores;
// people holding copied labels keep naming the same few shady sellers.
type Shop = Omit<ReportInput, "deviceId"> & { price: number };
const GOOD_SHOPS: Shop[] = [
  { marketplace: "flipkart", sellerName: "PureForm Official", price: 2499 },
  { marketplace: "amazon", sellerName: "PureForm Nutrition Store", listingUrl: "https://www.amazon.in/sp?seller=A2PUREFORM01", price: 2549 },
  { marketplace: "healthkart", sellerName: "HealthKart", price: 2599 },
  { marketplace: "brand_website", sellerName: "pureform.example", price: 2399 },
  { marketplace: "nykaa", sellerName: "Nykaa Wellness", price: 2575 },
];
const BAD_SHOPS: Shop[] = [
  { marketplace: "amazon", sellerName: "Muscle Deals India", listingUrl: "https://www.amazon.in/sp?seller=A9MDEALS77", price: 1499 },
  { marketplace: "meesho", sellerName: "SuppMart Wholesale", price: 1299 },
  { marketplace: "instagram_whatsapp", sellerName: "gains.supplements.hub", price: 1199 },
];

const LAB = "https://example.com/pureform/lab-reports";

const PRODUCTS = [
  {
    name: "Whey Protein Isolate, Double Rich Chocolate",
    sku: "PF-WPI-CHOC-1KG",
    category: "Protein",
    description: "Cold-filtered whey isolate. 27 g protein per scoop, no added sugar, third-party tested for label accuracy.",
    attributes: { Flavour: "Double Rich Chocolate", "Net weight": "1 kg", Servings: "30", "Protein per serving": "27 g" },
    reward: { warrantyMonths: 0, loyaltyPoints: 150, certificateUrl: `${LAB}/wpi-choc.pdf`, certificateLabel: "Lab report (protein & heavy metals)" },
  },
  {
    name: "Whey Protein Isolate, Kesar Pista",
    sku: "PF-WPI-KP-1KG",
    category: "Protein",
    description: "The same isolate in a kesar pista flavour made for Indian palates.",
    attributes: { Flavour: "Kesar Pista", "Net weight": "1 kg", Servings: "30", "Protein per serving": "26 g" },
    reward: { warrantyMonths: 0, loyaltyPoints: 150, certificateUrl: `${LAB}/wpi-kp.pdf`, certificateLabel: "Lab report (protein & heavy metals)" },
  },
  {
    name: "Creatine Monohydrate, Unflavoured",
    sku: "PF-CRE-250G",
    category: "Performance",
    description: "Micronised creatine monohydrate, 3 g per serving.",
    attributes: { "Net weight": "250 g", Servings: "83" },
    reward: { warrantyMonths: 0, loyaltyPoints: 60, certificateUrl: `${LAB}/creatine.pdf`, certificateLabel: "Purity report" },
  },
  {
    name: "Plant Protein, Madagascar Vanilla",
    sku: "PF-PLANT-VAN-1KG",
    category: "Protein",
    description: "Pea and brown-rice protein blend with digestive enzymes.",
    attributes: { Flavour: "Madagascar Vanilla", "Net weight": "1 kg", Servings: "33" },
    reward: { warrantyMonths: 0, loyaltyPoints: 120, certificateUrl: "", certificateLabel: "" },
  },
  {
    name: "PureForm Steel Shaker 750 ml",
    sku: "PF-SHAKER-750",
    category: "Accessories",
    description: "Double-walled stainless steel shaker with a leak-proof lid.",
    attributes: { Capacity: "750 ml", Material: "Stainless steel" },
    reward: { warrantyMonths: 12, loyaltyPoints: 40, certificateUrl: "", certificateLabel: "" },
  },
];

interface BatchPlan {
  sku: string;
  batchNumber: string;
  quantity: number;
  mfgDaysAgo: number;
  shelfMonths: number;
  // How many units of this batch shoppers scan over the window.
  scanned: number;
  recalled?: boolean;
  rewardOverride?: { warrantyMonths: number; loyaltyPoints: number; certificateUrl: string; certificateLabel: string };
}

const BATCHES: BatchPlan[] = [
  { sku: "PF-WPI-CHOC-1KG", batchNumber: "WPC2611A", quantity: 400, mfgDaysAgo: 75, shelfMonths: 18, scanned: 120 },
  { sku: "PF-WPI-CHOC-1KG", batchNumber: "WPC2612B", quantity: 300, mfgDaysAgo: 28, shelfMonths: 18, scanned: 45 },
  { sku: "PF-WPI-KP-1KG", batchNumber: "WPK2611A", quantity: 250, mfgDaysAgo: 60, shelfMonths: 18, scanned: 70,
    // Launch promo: double points on the first Kesar Pista batch.
    rewardOverride: { warrantyMonths: 0, loyaltyPoints: 300, certificateUrl: `${LAB}/wpi-kp.pdf`, certificateLabel: "Lab report (protein & heavy metals)" } },
  { sku: "PF-CRE-250G", batchNumber: "CRE2610C", quantity: 300, mfgDaysAgo: 90, shelfMonths: 24, scanned: 60 },
  { sku: "PF-PLANT-VAN-1KG", batchNumber: "PLV2611A", quantity: 150, mfgDaysAgo: 55, shelfMonths: 12, scanned: 25, recalled: true },
  { sku: "PF-SHAKER-750", batchNumber: "SHK2610A", quantity: 200, mfgDaysAgo: 80, shelfMonths: 60, scanned: 35 },
];

// A pool of made-up shopper numbers (reserved-looking +91 90000 range) so some
// shoppers claim several packs and build up points.
const PHONES = Array.from({ length: 45 }, (_, i) => `+9190000${String(10001 + i * 37).padStart(5, "0")}`);

// ---------------------------------------------------------------------------
// Event plan

type Step = { at: number; code?: string; run: () => Promise<void> };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const env = loadEnv();
  if (env.NODE_ENV === "production") throw new Error("Refusing to seed demo data in production");
  const owner = arg("--owner") ?? process.env.DEMO_OWNER_ID;
  if (!owner || !/^user_[A-Za-z0-9]{10,64}$/.test(owner)) {
    throw new Error("Pass your Clerk user id: npm run seed:demo --workspace server -- --owner user_xxx");
  }
  const reset = process.argv.includes("--reset");

  await connectDb(env.MONGODB_URI);

  const existing = await Brand.findOne({ slug: DEMO_SLUG }).lean();
  if (existing) {
    if (!reset) throw new Error(`Demo brand already exists (slug ${DEMO_SLUG}). Re-run with --reset to rebuild it.`);
    const brandId = existing._id;
    await Promise.all(
      [Membership, SigningKey, Product, Batch, Unit, ScanEvent, Alert, Claim, Customer, Seller, PurchaseReport, ReceiptImage, FollowUpRule, FollowUpSend].map((m) =>
        (m as unknown as mongoose.Model<unknown>).deleteMany({ brandId }),
      ),
    );
    await Brand.deleteOne({ _id: brandId });
    console.log("Removed the previous demo brand.");
  }

  const now = Date.now();
  const windowStart = now - WINDOW_DAYS * DAY;
  const runStart = new Date();

  const brand = await Brand.create({
    name: "PureForm Nutrition",
    slug: DEMO_SLUG,
    createdBy: owner,
    settings: { phoneCapture: true, cityAlertThreshold: 2, supportEmail: "care@pureform.example", supportPhone: "+91 80 4000 1234" },
  });
  const brandId = brand._id as Types.ObjectId;
  await Membership.create({ brandId, userId: owner, role: "owner" });
  await getOrCreateSigningKey(brandId, env.MASTER_ENCRYPTION_KEY);
  const backdate = (date: Date) => ({ createdAt: date, updatedAt: date });
  await Brand.collection.updateOne({ _id: brandId }, { $set: backdate(new Date(now - 100 * DAY)) });

  const products = new Map<string, Types.ObjectId>();
  for (const p of PRODUCTS) {
    const doc = await Product.create({ ...p, brandId });
    products.set(p.sku, doc._id as Types.ObjectId);
    await Product.collection.updateOne({ _id: doc._id }, { $set: backdate(new Date(now - 98 * DAY)) });
  }

  const units: { batch: BatchPlan; batchId: Types.ObjectId; code: string; unitId: Types.ObjectId }[][] = [];
  for (const b of BATCHES) {
    const mfg = new Date(now - b.mfgDaysAgo * DAY);
    const batch = await createBatchWithUnits(
      brandId,
      {
        productId: String(products.get(b.sku)),
        batchNumber: b.batchNumber,
        quantity: b.quantity,
        mfgDate: mfg,
        expiryDate: addMonths(mfg, b.shelfMonths),
        rewardOverride: b.rewardOverride ?? null,
        // Every batch is made for India; scans abroad suggest diverted stock.
        markets: ["IN"],
      },
      owner,
      env.MASTER_ENCRYPTION_KEY,
    );
    await Batch.collection.updateOne({ _id: batch._id }, { $set: backdate(new Date(mfg.getTime() + 2 * DAY)) });
    const docs = await Unit.find({ brandId, batchId: batch._id }).sort({ seq: 1 }).lean();
    units.push(
      docs.map((u) => ({
        batch: b,
        batchId: batch._id as Types.ObjectId,
        unitId: u._id as Types.ObjectId,
        code: formatCode({ kid: u.kid, serial: u.serial, signature: u.signature }),
      })),
    );
    console.log(`Batch ${b.batchNumber}: ${b.quantity} units`);
  }

  // --- Build the stories ---------------------------------------------------
  const steps: Step[] = [];
  // Weight toward recent days so the trend line climbs.
  const when = (minAt = windowStart) => {
    const lo = Math.max(minAt, windowStart);
    return lo + Math.sqrt(rand()) * (now - DAY / 24 - lo);
  };
  // A follow-up event some hours after t. Events that would land in the future are
  // dropped (null) rather than clamped, so they don't all pile up at "a minute ago".
  const later = (t: number, minHours: number, maxHours: number): number | null => {
    const at = t + (minHours + rand() * (maxHours - minHours)) * 3600_000;
    return at < now - 60_000 ? at : null;
  };

  const scan = (code: string, at: number, city: City, device: string, country?: string): Step => ({
    at,
    code,
    run: async () => {
      // Replay at the story's time so risk signals (travel speed, bursts) see real gaps.
      await recordScan(code, { deviceId: device, geo: geo(city, country), pepper: env.HASH_PEPPER, now: new Date(at) });
      await settleTimes(at);
    },
  });
  const claim = (code: string, at: number, city: City, device: string, phone?: string): Step => ({
    at,
    code,
    run: async () => {
      await claimUnit(code, { deviceId: device, ...(phone ? { phone, consent: true } : {}) }, {
        geo: geo(city),
        pepper: env.HASH_PEPPER,
        masterKey: env.MASTER_ENCRYPTION_KEY,
      });
      await settleTimes(at);
    },
  });

  const report = (code: string, at: number, city: City, device: string, shop: Shop): Step => ({
    at,
    run: async () => {
      const { price, ...input } = shop;
      const paid = Math.round(price * (0.92 + rand() * 0.12));
      await reportPurchase(code, { ...input, price: paid, deviceId: device }, { pepper: env.HASH_PEPPER, city: city.city });
      await settleTimes(at);
    },
  });
  const goodShop = () => (chance(0.08) ? { marketplace: "gym_or_local_store" as const, sellerName: "Iron Paradise Gym", price: 2450 } : pick(GOOD_SHOPS));
  // Copies cluster: most come from the first two shady sellers.
  const badShop = () => BAD_SHOPS[chance(0.45) ? 0 : chance(0.6) ? 1 : 2]!;

  // Everything written during this step happened "now" in real time; move it to `at`.
  async function settleTimes(at: number) {
    const t = new Date(at);
    const fresh = { $gte: runStart };
    const latest = await ScanEvent.findOne({ brandId, at: fresh }).sort({ _id: -1 }).lean();
    if (latest) await ScanEvent.collection.updateOne({ _id: latest._id }, { $set: { at: t } });
    await Alert.collection.updateMany({ brandId, createdAt: fresh }, { $set: backdate(t) });
    await Alert.collection.updateMany({ brandId, updatedAt: fresh }, { $set: { updatedAt: t } });
    const claims = await Claim.find({ brandId, createdAt: fresh }).lean();
    for (const c of claims) {
      const unit = await Unit.findById(c.unitId).lean();
      const reward = c.rewards;
      const months = reward?.warrantyUntil && unit?.claimedAt
        ? Math.round((reward.warrantyUntil.getTime() - unit.claimedAt.getTime()) / (30.44 * DAY))
        : 0;
      await Claim.collection.updateOne(
        { _id: c._id },
        {
          $set: {
            ...backdate(t),
            ...(c.consentAt ? { consentAt: t } : {}),
            "rewards.grantedAt": t,
            ...(months > 0 ? { "rewards.warrantyUntil": addMonths(t, months) } : {}),
          },
        },
      );
      await Unit.collection.updateOne({ _id: c.unitId }, { $set: { claimedAt: t } });
    }
    await PurchaseReport.collection.updateMany({ brandId, createdAt: fresh }, { $set: backdate(t) });
    await Seller.collection.updateMany({ brandId, createdAt: fresh }, { $set: { createdAt: t } });
    await Seller.collection.updateMany({ brandId, lastReportAt: fresh }, { $set: { lastReportAt: t, updatedAt: t } });
    await Customer.collection.updateMany({ brandId, createdAt: fresh }, { $set: { createdAt: t, consentAt: t } });
    await Customer.collection.updateMany({ brandId, lastClaimAt: fresh }, { $set: { lastClaimAt: t, updatedAt: t } });
  }

  let copied = 0;
  let afterClaim = 0;
  for (const batchUnits of units) {
    const b = batchUnits[0]!.batch;
    const shuffled = [...batchUnits].sort(() => rand() - 0.5).slice(0, b.scanned);
    const batchStart = now - Math.min(b.mfgDaysAgo - 7, WINDOW_DAYS) * DAY;
    for (const u of shuffled) {
      const home = pickCity();
      const buyer = deviceId();
      const t0 = when(batchStart);

      // A copied label: the same code turns up in other cities on other phones.
      const push = (at: number | null, make: (at: number) => Step) => {
        if (at === null) return false;
        steps.push(make(at));
        return true;
      };

      if (!b.recalled && copied < 7 && t0 < now - 4 * DAY && chance(0.06)) {
        copied++;
        steps.push(scan(u.code, t0, home, buyer));
        const seen = [home];
        let t: number | null = t0;
        for (let i = 0; i < 2 + Math.floor(rand() * 3) && t !== null; i++) {
          const c = pickCity(seen);
          seen.push(c);
          // The first copied label turns up in two cities within the hour: impossible travel.
          t = copied === 1 ? later(t, 0.3, 0.9) : later(t, 4, 72);
          const holder = deviceId();
          if (push(t, (at) => scan(u.code, at, c, holder)) && chance(0.6)) {
            push(later(t!, 0.01, 0.1), (at) => report(u.code, at, c, holder, badShop()));
          }
        }
        continue;
      }

      steps.push(scan(u.code, t0, home, buyer));
      if (b.recalled) {
        if (chance(0.3)) push(later(t0, 1, 48), (at) => scan(u.code, at, home, buyer));
        continue;
      }
      const tc = chance(0.55) ? later(t0, 0.02, 0.2) : null;
      if (tc !== null) {
        const phone = chance(0.75) ? pick(PHONES) : undefined;
        steps.push(claim(u.code, tc, home, buyer, phone));
        if (chance(0.35)) push(later(tc, 0.01, 0.1), (at) => report(u.code, at, home, buyer, goodShop()));
        if (chance(0.2)) push(later(tc, 24, 240), (at) => scan(u.code, at, home, buyer));
        // Someone else scans the claimed pack later: a refilled or resold tub.
        if (afterClaim < 5 && chance(0.04)) {
          const resold = deviceId();
          const where = pickCity([home]);
          const ta = later(tc, 48, 400);
          if (push(ta, (at) => scan(u.code, at, where, resold))) {
            afterClaim++;
            push(later(ta!, 0.01, 0.1), (at) => report(u.code, at, where, resold, badShop()));
          }
        }
      } else if (chance(0.15)) {
        // Genuine second look in the same city by a friend or the shop.
        push(later(t0, 1, 96), (at) => scan(u.code, at, home, deviceId()));
      }
    }
  }

  // Diverted stock: a few packs meant for India are scanned in Dubai.
  const DUBAI: City = { city: "Dubai", region: "Dubai", lat: 25.2048, lng: 55.2708, weight: 0 };
  const chocolate = units[0]!.filter((u) => !steps.some((s) => s.code === u.code)).slice(0, 4);
  for (const u of chocolate) steps.push(scan(u.code, when(now - 12 * DAY), DUBAI, deviceId(), "AE"));

  // A handful of forged codes: the brand's key id with a made-up signature.
  const kid = (await SigningKey.findOne({ brandId }).lean())!.kid;
  for (let i = 0; i < 3; i++) {
    const forged = `${kid}.${randomBytes(12).toString("base64url")}.${randomBytes(64).toString("base64url").slice(0, 86)}`;
    steps.push(scan(forged, when(now - 20 * DAY), pick(CITIES.slice(0, 6)), deviceId()));
  }

  // The plant-protein batch is recalled (say, after a lab finding), so its scans warn shoppers.
  for (const b of BATCHES.filter((x) => x.recalled)) {
    await Batch.updateOne({ brandId, batchNumber: b.batchNumber }, { $set: { status: "recalled" } });
  }

  steps.sort((a, b) => a.at - b.at);
  console.log(`Replaying ${steps.length} scans and claims...`);
  let done = 0;
  for (const s of steps) {
    await s.run();
    if (++done % 100 === 0) console.log(`  ${done}/${steps.length}`);
  }

  // Two follow-ups to start from: a thank-you that's on, and a reorder nudge left paused.
  await FollowUpRule.create([
    {
      brandId,
      name: "Thank you",
      enabled: true,
      trigger: "after_claim",
      days: 1,
      channel: "sms",
      message: "Thanks for choosing {brand}! Your {product} is genuine and you have {points} points. Tips and offers: {link}",
      linkUrl: "https://pureform.example/welcome",
      createdBy: owner,
    },
    {
      brandId,
      name: "Reorder reminder",
      enabled: false,
      trigger: "after_claim",
      days: 25,
      channel: "whatsapp",
      message: "Running low on {product}? Reorder from the official {brand} store and use your {points} points: {link}",
      linkUrl: "https://pureform.example/reorder",
      waTemplate: { name: "reorder_reminder", contentSid: "", language: "en" },
      createdBy: owner,
    },
  ]);
  // The brand has already confirmed its own stores.
  await Seller.updateMany(
    { brandId, name: { $in: ["PureForm Official", "PureForm Nutrition Store", "pureform.example"] } },
    { $set: { status: "authorized" } },
  );

  // Unit first/last scan times from the (backdated) events.
  const spans = await ScanEvent.aggregate<{ _id: Types.ObjectId; first: Date; last: Date }>([
    { $match: { brandId, unitId: { $ne: null } } },
    { $group: { _id: "$unitId", first: { $min: "$at" }, last: { $max: "$at" } } },
  ]);
  if (spans.length) {
    await Unit.collection.bulkWrite(
      spans.map((s) => ({ updateOne: { filter: { _id: s._id }, update: { $set: { firstScanAt: s.first, lastScanAt: s.last } } } })),
    );
  }

  const [scans, claims, customers, alerts, reports, sellers] = await Promise.all([
    ScanEvent.countDocuments({ brandId }),
    Claim.countDocuments({ brandId }),
    Customer.countDocuments({ brandId }),
    Alert.countDocuments({ brandId }),
    PurchaseReport.countDocuments({ brandId }),
    Seller.countDocuments({ brandId }),
  ]);
  console.log(`\nDone: "PureForm Nutrition" for ${owner}`);
  console.log(`  ${PRODUCTS.length} products, ${BATCHES.length} batches, ${scans} scans, ${claims} claims, ${customers} loyalty members, ${alerts} alerts, ${reports} seller reports from ${sellers} sellers`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDb());
