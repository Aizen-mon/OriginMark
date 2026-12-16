import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Alert, Batch, MARKETPLACES, Product, PurchaseReport, ReceiptImage, Seller } from "../../db/models.js";
import { notFound } from "../../lib/errors.js";
import { toCsv } from "../../lib/csv.js";
import { body, query } from "../../middleware/validate.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import type { AppDeps } from "../../deps.js";
import { MARKETPLACE_LABELS, reportPurchase, suspicionScore } from "./service.js";

const STATUSES = ["unreviewed", "authorized", "suspicious", "blocked"] as const;

const reportInput = z.object({
  code: z.string().min(1).max(200),
  deviceId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "invalid device id"),
  marketplace: z.enum(MARKETPLACES),
  sellerName: z.string().trim().max(120).optional(),
  listingUrl: z
    .string()
    .trim()
    .max(500)
    .url("Listing link: paste the full link, starting with https://")
    .refine((u) => u.startsWith("https://"), "Listing link: paste the full link, starting with https://")
    .optional(),
  storeCity: z.string().trim().max(80).optional(),
  price: z.number().min(0).max(10_000_000).optional(),
  receipt: z.string().max(600_000).optional(),
});

/** Public: the shopper says where they bought the pack. */
export function sellerReportRoutes(deps: AppDeps): Router {
  const r = Router();
  r.post("/reports", async (req, res) => {
    const input = body(req, reportInput);
    const clean = {
      ...input,
      sellerName: input.sellerName || undefined,
      listingUrl: input.listingUrl || undefined,
      storeCity: input.storeCity || undefined,
    };
    const result = await reportPurchase(input.code, clean, { pepper: deps.env.HASH_PEPPER, city: deps.geo(req).city });
    res.status(201).json(result);
  });
  return r;
}

type SellerLean = {
  _id: Types.ObjectId;
  marketplace: string;
  name?: string | null;
  url?: string | null;
  status: string;
  note?: string | null;
  reports: number;
  warningReports: number;
  cities: string[];
  lastReportAt?: Date | null;
  createdAt?: Date;
};

/** Per seller: how many of the packs they sold later raised an alert. */
async function flaggedCounts(brandId: Types.ObjectId, sellerIds: Types.ObjectId[]): Promise<Map<string, number>> {
  const pairs = await PurchaseReport.find({ brandId, sellerId: { $in: sellerIds } }).select("sellerId unitId").lean();
  const flagged = new Set(
    (await Alert.distinct("unitId", { brandId, unitId: { $in: pairs.map((p) => p.unitId) } })).map(String),
  );
  const out = new Map<string, Set<string>>();
  for (const p of pairs) {
    if (!flagged.has(String(p.unitId))) continue;
    const k = String(p.sellerId);
    if (!out.has(k)) out.set(k, new Set());
    out.get(k)!.add(String(p.unitId));
  }
  return new Map([...out].map(([k, v]) => [k, v.size]));
}

function serialize(s: SellerLean, flagged: number) {
  return {
    id: String(s._id),
    marketplace: s.marketplace,
    marketplaceLabel: MARKETPLACE_LABELS[s.marketplace as keyof typeof MARKETPLACE_LABELS] ?? s.marketplace,
    name: s.name ?? null,
    url: s.url ?? null,
    status: s.status,
    note: s.note ?? null,
    reports: s.reports,
    warningReports: s.warningReports,
    flaggedUnits: flagged,
    score: suspicionScore(s.reports, s.warningReports, flagged),
    cities: s.cities.slice(0, 10),
    firstReportAt: s.createdAt ?? null,
    lastReportAt: s.lastReportAt ?? null,
  };
}

/** Console: sellers shoppers named, ranked by how likely they sell copies. */
export function sellerRoutes(): Router {
  const r = Router({ mergeParams: true });

  const listSellers = async (brandId: Types.ObjectId, status?: string) => {
    const filter: Record<string, unknown> = { brandId };
    if (status) filter.status = status;
    const sellers = await Seller.find(filter)
      .sort({ lastReportAt: -1 })
      .limit(1000)
      .lean<SellerLean[]>();
    const flagged = await flaggedCounts(brandId, sellers.map((s) => s._id));
    return sellers
      .map((s) => serialize(s, flagged.get(String(s._id)) ?? 0))
      .sort((a, b) => b.score - a.score || b.reports - a.reports);
  };

  r.get("/", requireMembership(), async (req, res) => {
    const { status } = query(req, z.object({ status: z.enum(STATUSES).optional() }));
    const sellers = await listSellers(brandScope(req).brandId, status);
    const all = status ? await listSellers(brandScope(req).brandId) : sellers;
    res.json({
      summary: {
        sellers: all.length,
        reports: all.reduce((n, s) => n + s.reports, 0),
        likelyFake: all.filter((s) => s.score >= 50 && s.status !== "authorized").length,
        blocked: all.filter((s) => s.status === "blocked").length,
      },
      sellers,
    });
  });

  r.get("/export.csv", requireMembership(), async (req, res) => {
    const sellers = await listSellers(brandScope(req).brandId);
    const rows = sellers.map((s) => [
      s.marketplaceLabel,
      s.name ?? "",
      s.url ?? "",
      s.status,
      s.score,
      s.reports,
      s.warningReports,
      s.flaggedUnits,
      s.cities.join("; "),
      s.lastReportAt ? new Date(s.lastReportAt).toISOString() : "",
      s.note ?? "",
    ]);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="sellers.csv"');
    res.setHeader("Cache-Control", "no-store");
    res.send(
      toCsv(
        ["marketplace", "seller", "link", "status", "suspicion_score", "reports", "reports_with_warning", "packs_later_flagged", "cities", "last_report_at", "note"],
        rows,
      ),
    );
  });

  r.get("/receipts/:receiptId", requireMembership(), async (req, res) => {
    const id = String(req.params.receiptId);
    if (!Types.ObjectId.isValid(id)) throw notFound("Receipt");
    const img = await ReceiptImage.findOne({ _id: id, ...brandScope(req) }).lean();
    if (!img) throw notFound("Receipt");
    res.setHeader("Content-Type", img.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", "inline");
    res.send(Buffer.from(img.data.buffer ?? img.data));
  });

  const loadSeller = async (req: Parameters<Parameters<typeof r.get>[1]>[0]) => {
    const id = String(req.params.sellerId);
    if (!Types.ObjectId.isValid(id)) throw notFound("Seller");
    const s = await Seller.findOne({ _id: id, ...brandScope(req) }).lean<SellerLean>();
    if (!s) throw notFound("Seller");
    return s;
  };

  r.get("/:sellerId", requireMembership(), async (req, res) => {
    const s = await loadSeller(req);
    const scope = brandScope(req);
    const reports = await PurchaseReport.find({ ...scope, sellerId: s._id }).sort({ createdAt: -1 }).limit(300).lean();
    const [products, batches, flaggedUnits] = await Promise.all([
      Product.find({ ...scope, _id: { $in: reports.map((x) => x.productId) } }).select("name").lean(),
      Batch.find({ ...scope, _id: { $in: reports.map((x) => x.batchId) } }).select("batchNumber").lean(),
      Alert.distinct("unitId", { ...scope, unitId: { $in: reports.map((x) => x.unitId) } }),
    ]);
    const pName = new Map(products.map((p) => [String(p._id), p.name]));
    const bNum = new Map(batches.map((b) => [String(b._id), b.batchNumber]));
    const flagged = new Set(flaggedUnits.map(String));
    const flaggedCount = new Set(reports.filter((x) => flagged.has(String(x.unitId))).map((x) => String(x.unitId))).size;
    res.json({
      seller: serialize(s, flaggedCount),
      reports: reports.map((x) => ({
        id: String(x._id),
        productName: pName.get(String(x.productId)) ?? "",
        batchNumber: bNum.get(String(x.batchId)) ?? "",
        city: x.city ?? null,
        price: x.price ?? null,
        scanStatus: x.scanStatus,
        warning: x.warning,
        packFlagged: flagged.has(String(x.unitId)),
        receiptId: x.receiptId ? String(x.receiptId) : null,
        reportedAt: x.updatedAt ?? x.createdAt,
      })),
    });
  });

  r.patch("/:sellerId", requireMembership("admin"), async (req, res) => {
    const input = body(
      req,
      z
        .object({ status: z.enum(STATUSES).optional(), note: z.string().trim().max(500).optional() })
        .refine((v) => v.status !== undefined || v.note !== undefined, "Nothing to update"),
    );
    const s = await loadSeller(req);
    await Seller.updateOne({ _id: s._id, ...brandScope(req) }, { $set: input });
    const updated = await Seller.findById(s._id).lean<SellerLean>();
    const flagged = await flaggedCounts(brandScope(req).brandId, [s._id]);
    res.json({ seller: serialize(updated!, flagged.get(String(s._id)) ?? 0) });
  });

  return r;
}
