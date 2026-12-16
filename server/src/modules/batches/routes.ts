import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Batch, Product, ScanEvent, Unit } from "../../db/models.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { parseCsv, toCsv } from "../../lib/csv.js";
import { cleanText } from "../../lib/text.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { body } from "../../middleware/validate.js";
import { formatCode, scanUrl } from "../codes/codes.js";
import { createBatchWithUnits, MAX_UNITS_PER_BATCH } from "./service.js";
import type { AppDeps } from "../../deps.js";
import { normalizeReward, rewardInput, type Reward } from "../rewards/rewards.js";

const batchNumber = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._/-]+$/, "use letters, numbers, dot, dash, slash or underscore");
const optionalDate = z
  .union([z.iso.date(), z.literal("")])
  .optional()
  .transform((v) => (v ? new Date(`${v}T00:00:00Z`) : undefined));

/** "IN", "IN-MH", "Maharashtra", "Dubai": a country code, region or city. */
const marketEntry = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[\p{L}0-9 .'-]+$/u, "use a country code like IN, a region or a city");

const createBatchInput = z.object({
  productId: z.string(),
  batchNumber,
  quantity: z.number().int().min(1).max(MAX_UNITS_PER_BATCH),
  mfgDate: optionalDate,
  expiryDate: optionalDate,
  rewardOverride: rewardInput.nullable().optional(),
  markets: z.array(marketEntry).max(30).optional(),
});

const importInput = z.object({ csv: z.string().min(1).max(500_000) });
const MAX_IMPORT_UNITS = 100_000;

function batchId(raw: unknown): Types.ObjectId {
  if (typeof raw !== "string" || !Types.ObjectId.isValid(raw)) throw notFound("Batch");
  return new Types.ObjectId(raw);
}

function serializeBatch(
  b: {
    _id: unknown;
    productId: unknown;
    batchNumber: string;
    quantity: number;
    mfgDate?: Date | null;
    expiryDate?: Date | null;
    status: string;
    rewardOverride?: Partial<Reward> | null;
    markets?: string[] | null;
    createdAt?: Date;
  },
  extra: Record<string, unknown> = {},
) {
  return {
    id: String(b._id),
    productId: String(b.productId),
    batchNumber: b.batchNumber,
    quantity: b.quantity,
    mfgDate: b.mfgDate ?? null,
    expiryDate: b.expiryDate ?? null,
    status: b.status,
    rewardOverride: b.rewardOverride ? normalizeReward(b.rewardOverride) : null,
    markets: b.markets ?? [],
    createdAt: b.createdAt,
    ...extra,
  };
}

function safeFilename(s: string) {
  return s.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
}

export function batchRoutes(deps: AppDeps): Router {
  const r = Router({ mergeParams: true });

  r.get("/", requireMembership(), async (req, res) => {
    const batches = await Batch.find(brandScope(req)).sort({ createdAt: -1 }).limit(500).lean();
    const products = await Product.find({ ...brandScope(req), _id: { $in: batches.map((b) => b.productId) } })
      .select("name sku")
      .lean();
    const scanned = await Unit.aggregate<{ _id: Types.ObjectId; scanned: number; claimed: number; highRisk: number; maxRisk: number }>([
      { $match: { ...brandScope(req), batchId: { $in: batches.map((b) => b._id) }, scanCount: { $gt: 0 } } },
      {
        $group: {
          _id: "$batchId",
          scanned: { $sum: 1 },
          claimed: { $sum: { $cond: [{ $ifNull: ["$claimedAt", false] }, 1, 0] } },
          highRisk: { $sum: { $cond: [{ $gte: ["$riskScore", 60] }, 1, 0] } },
          maxRisk: { $max: "$riskScore" },
        },
      },
    ]);
    const pById = new Map(products.map((p) => [String(p._id), p]));
    const sById = new Map(scanned.map((s) => [String(s._id), s]));
    res.json({
      batches: batches.map((b) => {
        const p = pById.get(String(b.productId));
        const s = sById.get(String(b._id));
        return serializeBatch(b, {
          productName: p?.name ?? "",
          sku: p?.sku ?? "",
          unitsScanned: s?.scanned ?? 0,
          unitsClaimed: s?.claimed ?? 0,
          unitsHighRisk: s?.highRisk ?? 0,
          maxRisk: s?.maxRisk ?? 0,
        });
      }),
    });
  });

  r.post("/", requireMembership("admin"), async (req, res) => {
    const input = body(req, createBatchInput);
    const batch = await createBatchWithUnits(brandScope(req).brandId, input, req.userId!, deps.env.MASTER_ENCRYPTION_KEY);
    res.status(201).json({ batch: serializeBatch(batch) });
  });

  /**
   * Bulk upload: CSV with header sku,batch_number,quantity[,mfg_date,expiry_date].
   * Every row is validated before anything is created.
   */
  r.post("/import", requireMembership("admin"), async (req, res) => {
    const { csv } = body(req, importInput);
    const rows = parseCsv(csv);
    const header = rows.shift()?.map((h) => h.trim().toLowerCase());
    if (!header || !["sku", "batch_number", "quantity"].every((h) => header.includes(h))) {
      throw badRequest("CSV header must include sku, batch_number, quantity");
    }
    if (rows.length === 0) throw badRequest("CSV has no rows");
    if (rows.length > 200) throw badRequest("At most 200 batches per upload");
    const col = (row: string[], name: string) => cleanText(row[header.indexOf(name)] ?? "");

    const products = await Product.find(brandScope(req)).select("sku").lean();
    const productBySku = new Map(products.map((p) => [p.sku, String(p._id)]));
    const seen = new Set<string>();
    let total = 0;
    const planned = rows.map((row, i) => {
      const line = i + 2;
      const sku = col(row, "sku");
      const productId = productBySku.get(sku);
      if (!productId) throw badRequest(`Line ${line}: unknown SKU "${sku}"`);
      const parsed = createBatchInput.safeParse({
        productId,
        batchNumber: col(row, "batch_number"),
        quantity: Number(col(row, "quantity")),
        mfgDate: col(row, "mfg_date") || undefined,
        expiryDate: col(row, "expiry_date") || undefined,
      });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw badRequest(`Line ${line}: ${issue?.path.join(".")} ${issue?.message}`);
      }
      if (seen.has(parsed.data.batchNumber)) throw badRequest(`Line ${line}: duplicate batch number`);
      seen.add(parsed.data.batchNumber);
      total += parsed.data.quantity;
      return parsed.data;
    });
    if (total > MAX_IMPORT_UNITS) throw badRequest(`At most ${MAX_IMPORT_UNITS} units per upload`);
    const existing = await Batch.find({ ...brandScope(req), batchNumber: { $in: [...seen] } }).select("batchNumber").lean();
    if (existing.length) throw badRequest(`Batch ${existing[0]!.batchNumber} already exists`);

    const created = [];
    for (const input of planned) {
      const b = await createBatchWithUnits(brandScope(req).brandId, input, req.userId!, deps.env.MASTER_ENCRYPTION_KEY);
      created.push(serializeBatch(b));
    }
    res.status(201).json({ batches: created });
  });

  r.get("/:batchId", requireMembership(), async (req, res) => {
    const batch = await Batch.findOne({ ...brandScope(req), _id: batchId(req.params.batchId) }).lean();
    if (!batch) throw notFound("Batch");
    res.json({ batch: serializeBatch(batch) });
  });

  r.post("/:batchId/recall", requireMembership("admin"), async (req, res) => {
    const { recalled } = body(req, z.object({ recalled: z.boolean() }));
    const batch = await Batch.findOneAndUpdate(
      { ...brandScope(req), _id: batchId(req.params.batchId) },
      { $set: { status: recalled ? "recalled" : "active" } },
      { returnDocument: "after" },
    ).lean();
    if (!batch) throw notFound("Batch");
    res.json({ batch: serializeBatch(batch) });
  });

  /** Where the batch is meant to be sold; scans elsewhere add risk. */
  r.put("/:batchId/markets", requireMembership("admin"), async (req, res) => {
    const { markets } = body(req, z.object({ markets: z.array(marketEntry).max(30) }));
    const batch = await Batch.findOneAndUpdate(
      { ...brandScope(req), _id: batchId(req.params.batchId) },
      { $set: { markets: [...new Set(markets)] } },
      { returnDocument: "after" },
    ).lean();
    if (!batch) throw notFound("Batch");
    res.json({ batch: serializeBatch(batch) });
  });

  /** Set (or clear with null) a reward that replaces the product's reward for this batch. */
  r.put("/:batchId/reward", requireMembership("admin"), async (req, res) => {
    const { rewardOverride } = body(req, z.object({ rewardOverride: rewardInput.nullable() }));
    const batch = await Batch.findOneAndUpdate(
      { ...brandScope(req), _id: batchId(req.params.batchId) },
      { $set: { rewardOverride } },
      { returnDocument: "after" },
    ).lean();
    if (!batch) throw notFound("Batch");
    res.json({ batch: serializeBatch(batch) });
  });

  r.delete("/:batchId", requireMembership("owner"), async (req, res) => {
    const _id = batchId(req.params.batchId);
    if (await ScanEvent.exists({ ...brandScope(req), batchId: _id })) {
      throw badRequest("Codes from this batch have been scanned; recall it instead of deleting");
    }
    const result = await Batch.deleteOne({ ...brandScope(req), _id });
    if (result.deletedCount === 0) throw notFound("Batch");
    await Unit.deleteMany({ ...brandScope(req), batchId: _id });
    res.json({ ok: true });
  });

  async function loadForExport(req: Parameters<Parameters<typeof r.get>[1]>[0]) {
    const batch = await Batch.findOne({ ...brandScope(req), _id: batchId(req.params.batchId) }).lean();
    if (!batch) throw notFound("Batch");
    const product = await Product.findOne({ ...brandScope(req), _id: batch.productId }).lean();
    const units = await Unit.find({ ...brandScope(req), batchId: batch._id })
      .sort({ seq: 1 })
      .select("seq serial kid signature")
      .lean();
    return { batch, product, units };
  }

  r.get("/:batchId/codes.csv", requireMembership("admin"), async (req, res) => {
    const { batch, product, units } = await loadForExport(req);
    const rows = units.map((u) => {
      const code = formatCode({ kid: u.kid, serial: u.serial, signature: u.signature });
      return [u.seq, u.serial, code, scanUrl(deps.env.PUBLIC_SCAN_BASE_URL, code), product?.sku ?? "", batch.batchNumber];
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="codes-${safeFilename(batch.batchNumber)}.csv"`);
    res.send(toCsv(["seq", "serial", "code", "scan_url", "sku", "batch_number"], rows));
  });

  r.get("/:batchId/codes.pdf", requireMembership("admin"), async (req, res) => {
    const { batch, product, units } = await loadForExport(req);
    const { writeLabelSheet } = await import("./labels.js");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="labels-${safeFilename(batch.batchNumber)}.pdf"`);
    writeLabelSheet(
      res,
      units.map((u) => ({
        seq: u.seq,
        url: scanUrl(deps.env.PUBLIC_SCAN_BASE_URL, formatCode({ kid: u.kid, serial: u.serial, signature: u.signature })),
      })),
      { appName: deps.env.APP_NAME, productName: product?.name ?? "", batchNumber: batch.batchNumber },
    );
  });

  return r;
}
