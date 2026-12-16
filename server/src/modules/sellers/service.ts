import type { Types } from "mongoose";
import { PurchaseReport, ReceiptImage, Seller, type MARKETPLACES } from "../../db/models.js";
import { badRequest } from "../../lib/errors.js";
import { keyedHash } from "../../lib/crypto.js";
import { cleanText } from "../../lib/text.js";
import { loadGenuineUnit } from "../scans/service.js";

export type Marketplace = (typeof MARKETPLACES)[number];

export const MARKETPLACE_LABELS: Record<Marketplace, string> = {
  amazon: "Amazon",
  flipkart: "Flipkart",
  meesho: "Meesho",
  nykaa: "Nykaa",
  healthkart: "HealthKart",
  jiomart: "JioMart",
  tata_cliq: "Tata CLiQ",
  myntra: "Myntra",
  brand_website: "Brand's own website",
  instagram_whatsapp: "Instagram or WhatsApp seller",
  gym_or_local_store: "Gym or local store",
  pharmacy: "Pharmacy or chemist",
  other: "Somewhere else",
};

const LOCAL: Marketplace[] = ["gym_or_local_store", "pharmacy"];
const MAX_RECEIPT_BYTES = 400 * 1024;

/** "Muscle-Store  India!" -> "musclestoreindia" so spelling variants group together. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Host and first path segments of a listing link, e.g. "amazon.in/sp?seller=a1b2". */
export function linkKey(url: string): string {
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const seller = u.searchParams.get("seller") ?? u.searchParams.get("sellerId") ?? u.searchParams.get("smid");
  return seller ? `${host}/seller/${seller.toLowerCase()}` : `${host}${u.pathname.toLowerCase().split("/").slice(0, 3).join("/")}`;
}

export function sellerKey(input: { marketplace: Marketplace; name?: string; url?: string; city?: string }): string {
  const name = input.name ? normalizeName(input.name) : "";
  const where = LOCAL.includes(input.marketplace) && input.city ? `@${normalizeName(input.city)}` : "";
  if (name) return `${input.marketplace}:${name}${where}`.slice(0, 200);
  if (input.url) return `${input.marketplace}:link:${linkKey(input.url)}`.slice(0, 200);
  return `${input.marketplace}:unknown${where}`;
}

/** Accepts a small data: URL image and checks the bytes really are that image type. */
export function parseReceipt(dataUrl: string): { contentType: "image/jpeg" | "image/png" | "image/webp"; data: Buffer } {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest("Receipt: upload a JPEG, PNG or WebP photo");
  const data = Buffer.from(m[2]!, "base64");
  if (data.length > MAX_RECEIPT_BYTES) throw badRequest("Receipt: the photo is too large");
  const type = m[1] as "image/jpeg" | "image/png" | "image/webp";
  const magic: Record<typeof type, (b: Buffer) => boolean> = {
    "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
  };
  if (!magic[type](data)) throw badRequest("Receipt: that file isn't a valid image");
  return { contentType: type, data };
}

export interface ReportInput {
  deviceId: string;
  marketplace: Marketplace;
  sellerName?: string;
  listingUrl?: string;
  storeCity?: string;
  price?: number;
  receipt?: string;
}

/**
 * Records where a shopper bought a pack. One report per pack and phone; sending
 * again updates it. Whether the pack already looked copied is noted, so sellers
 * who keep selling flagged packs rise to the top of the brand's list.
 */
export async function reportPurchase(code: string, input: ReportInput, ctx: { pepper: string; city?: string }) {
  const { unit, brand } = await loadGenuineUnit(code);
  const deviceHash = keyedHash(`d:${input.deviceId}`, ctx.pepper);
  const threshold = brand.settings?.cityAlertThreshold ?? 2;
  const claimedByOther = !!unit.claimedAt && unit.claimDeviceHash !== deviceHash;
  const scanStatus = claimedByOther ? "already_claimed" : unit.cities.length >= threshold ? "suspicious" : "genuine";
  const warning = scanStatus !== "genuine";

  const name = input.sellerName ? cleanText(input.sellerName).slice(0, 120) : undefined;
  const city = input.storeCity ? cleanText(input.storeCity).slice(0, 80) : ctx.city;
  const key = sellerKey({ marketplace: input.marketplace, name, url: input.listingUrl, city });
  const receipt = input.receipt ? parseReceipt(input.receipt) : null;

  const previous = await PurchaseReport.findOne({ unitId: unit._id, deviceHash }).lean();
  const seller = await Seller.findOneAndUpdate(
    { brandId: unit.brandId, key },
    {
      $setOnInsert: { brandId: unit.brandId, key, marketplace: input.marketplace, name, url: input.listingUrl },
      $set: { lastReportAt: new Date() },
      ...(city ? { $addToSet: { cities: city } } : {}),
    },
    { upsert: true, returnDocument: "after" },
  ).lean();

  const receiptDoc = receipt ? await ReceiptImage.create({ brandId: unit.brandId, ...receipt }) : null;
  if (receiptDoc && previous?.receiptId) await ReceiptImage.deleteOne({ _id: previous.receiptId, brandId: unit.brandId });

  await PurchaseReport.updateOne(
    { unitId: unit._id, deviceHash },
    {
      $set: {
        brandId: unit.brandId,
        sellerId: seller!._id,
        batchId: unit.batchId,
        productId: unit.productId,
        scanStatus,
        warning,
        price: input.price,
        city,
        ...(receiptDoc ? { receiptId: receiptDoc._id } : {}),
      },
    },
    { upsert: true },
  );
  await recount(unit.brandId, [seller!._id, ...(previous && String(previous.sellerId) !== String(seller!._id) ? [previous.sellerId] : [])]);
  return { ok: true, updated: !!previous };
}

/** Keeps the per-seller counters in step with the reports (handles changed answers). */
async function recount(brandId: Types.ObjectId, sellerIds: Types.ObjectId[]) {
  for (const sellerId of sellerIds) {
    const [c] = await PurchaseReport.aggregate<{ n: number; w: number }>([
      { $match: { brandId, sellerId } },
      { $group: { _id: null, n: { $sum: 1 }, w: { $sum: { $cond: ["$warning", 1, 0] } } } },
    ]);
    await Seller.updateOne({ _id: sellerId, brandId }, { $set: { reports: c?.n ?? 0, warningReports: c?.w ?? 0 } });
  }
}

/**
 * 0..100: how strongly reports point at this seller selling copies. Mixes the
 * share of reports where the pack already looked copied with the share of packs
 * that later raised alerts, damped when there are only a few reports.
 */
export function suspicionScore(reports: number, warnings: number, flaggedUnits: number): number {
  if (reports === 0) return 0;
  const warnRate = warnings / reports;
  const flagRate = Math.min(flaggedUnits / reports, 1);
  const evidence = 1 - (1 - 0.8 * warnRate) * (1 - 0.6 * flagRate);
  return Math.round(100 * evidence * (reports / (reports + 2)));
}
