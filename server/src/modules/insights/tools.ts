import { Types } from "mongoose";
import { z } from "zod";
import { Alert, Batch, Claim, Product, ScanEvent, Unit } from "../../db/models.js";

/**
 * Read-only queries the insights assistant may call.
 *
 * Tenant safety: every tool receives the brand id from the server (the signed-in
 * member's workspace, resolved by requireMembership), never from the model. No
 * tool schema has a brand, user or id field the model could point at another
 * workspace, and every query starts with `{ brandId }`. Tools return aggregates
 * and names only: no phone numbers, device or IP hashes, or signing material.
 */

const DAY = 24 * 60 * 60 * 1000;
const WARNING_RESULTS = ["already_claimed", "suspicious", "invalid_signature", "revoked_key"];

const days = z.number().int().min(1).max(365).default(30);
const limit = (max: number, def: number) => z.number().int().min(1).max(max).default(def);
const shortText = z.string().trim().min(1).max(64);

export interface ToolContext {
  brandId: Types.ObjectId;
  now: Date;
}

interface ToolDef<S extends z.ZodObject> {
  name: string;
  description: string;
  schema: S;
  run(ctx: ToolContext, input: z.infer<S>): Promise<unknown>;
}

const define = <S extends z.ZodObject>(def: ToolDef<S>) => def;

const since = (ctx: ToolContext, d: number) => new Date(ctx.now.getTime() - d * DAY);
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const isWarning = { $cond: [{ $in: ["$result", WARNING_RESULTS] }, 1, 0] };

async function productIdsBySku(ctx: ToolContext, sku?: string): Promise<Types.ObjectId[] | null> {
  if (!sku) return null;
  const p = await Product.findOne({ brandId: ctx.brandId, sku }).select("_id").lean();
  return p ? [p._id] : [];
}

async function names(ctx: ToolContext, productIds: unknown[], batchIds: unknown[]) {
  const [products, batches] = await Promise.all([
    Product.find({ brandId: ctx.brandId, _id: { $in: productIds.filter(Boolean) } }).select("name sku").lean(),
    Batch.find({ brandId: ctx.brandId, _id: { $in: batchIds.filter(Boolean) } }).select("batchNumber").lean(),
  ]);
  return {
    product: new Map(products.map((p) => [String(p._id), { name: p.name, sku: p.sku }])),
    batch: new Map(batches.map((b) => [String(b._id), b.batchNumber])),
  };
}

export const insightTools = [
  define({
    name: "get_overview",
    description:
      "Headline numbers for this brand over the last N days: scans, warning scans (copied, claimed-elsewhere, forged or revoked codes), claims, open alerts by type, and scans by result. Start here for broad questions.",
    schema: z.object({ days }),
    async run(ctx, { days }) {
      const from = since(ctx, days);
      const scope = { brandId: ctx.brandId };
      const inRange = { ...scope, at: { $gte: from } };
      const [products, batches, units, claims, byResult, openAlerts] = await Promise.all([
        Product.countDocuments(scope),
        Batch.countDocuments(scope),
        Unit.countDocuments(scope),
        Claim.countDocuments({ ...scope, createdAt: { $gte: from } }),
        ScanEvent.aggregate<{ _id: string; n: number }>([{ $match: inRange }, { $group: { _id: "$result", n: { $sum: 1 } } }]),
        Alert.aggregate<{ _id: string; n: number }>([
          { $match: { ...scope, status: "open" } },
          { $group: { _id: "$type", n: { $sum: 1 } } },
        ]),
      ]);
      const scans = byResult.reduce((s, r) => s + r.n, 0);
      const warnings = byResult.filter((r) => WARNING_RESULTS.includes(r._id)).reduce((s, r) => s + r.n, 0);
      return {
        period: { days, from: from.toISOString(), to: ctx.now.toISOString() },
        catalogue: { products, batches, unitsPrinted: units },
        scans,
        warningScans: warnings,
        warningRatePct: pct(warnings, scans),
        claims,
        scansByResult: Object.fromEntries(byResult.map((r) => [r._id, r.n])),
        openAlertsByType: Object.fromEntries(openAlerts.map((a) => [a._id, a.n])),
      };
    },
  }),

  define({
    name: "scans_by_location",
    description:
      "Scans and warning scans grouped by city, region (state) or country over the last N days, sorted by warnings or scans. Use for 'where' questions.",
    schema: z.object({
      days,
      level: z.enum(["city", "region", "country"]).default("city"),
      sortBy: z.enum(["warnings", "scans"]).default("warnings"),
      limit: limit(50, 15),
      productSku: shortText.optional(),
    }),
    async run(ctx, { days, level, sortBy, limit, productSku }) {
      const productIds = await productIdsBySku(ctx, productSku);
      if (productIds && !productIds.length) return { error: `No product with SKU ${productSku}` };
      const rows = await ScanEvent.aggregate<{ _id: string | null; scans: number; warnings: number }>([
        {
          $match: {
            brandId: ctx.brandId,
            at: { $gte: since(ctx, days) },
            ...(productIds ? { productId: { $in: productIds } } : {}),
          },
        },
        { $group: { _id: `$${level}`, scans: { $sum: 1 }, warnings: { $sum: isWarning } } },
        { $sort: { [sortBy]: -1, scans: -1 } },
        { $limit: limit },
      ]);
      return {
        period: { days },
        level,
        rows: rows.map((r) => ({ [level]: r._id ?? "Unknown", scans: r.scans, warnings: r.warnings, warningRatePct: pct(r.warnings, r.scans) })),
      };
    },
  }),

  define({
    name: "warning_changes_by_location",
    description:
      "Compares warning scans per city (or region/country) in the last N days against the N days before that, sorted by the biggest increase. Use for 'where are fakes rising/falling' questions.",
    schema: z.object({ days, level: z.enum(["city", "region", "country"]).default("city"), limit: limit(50, 10) }),
    async run(ctx, { days, level, limit }) {
      const mid = since(ctx, days);
      const start = since(ctx, days * 2);
      const rows = await ScanEvent.aggregate<{ _id: string | null; current: number; previous: number; scans: number }>([
        { $match: { brandId: ctx.brandId, at: { $gte: start }, result: { $in: WARNING_RESULTS } } },
        {
          $group: {
            _id: `$${level}`,
            current: { $sum: { $cond: [{ $gte: ["$at", mid] }, 1, 0] } },
            previous: { $sum: { $cond: [{ $lt: ["$at", mid] }, 1, 0] } },
          },
        },
      ]);
      const out = rows
        .map((r) => ({ [level]: r._id ?? "Unknown", current: r.current, previous: r.previous, change: r.current - r.previous }))
        .sort((a, b) => b.change - a.change);
      return {
        currentPeriod: { from: mid.toISOString(), to: ctx.now.toISOString() },
        previousPeriod: { from: start.toISOString(), to: mid.toISOString() },
        totals: { current: rows.reduce((s, r) => s + r.current, 0), previous: rows.reduce((s, r) => s + r.previous, 0) },
        rising: out.filter((r) => r.change > 0).slice(0, limit),
        falling: out.filter((r) => r.change < 0).reverse().slice(0, limit),
      };
    },
  }),

  define({
    name: "scan_trend",
    description: "Scans, warning scans and claims per day or per week over the last N days. Use for 'over time' and spike questions.",
    schema: z.object({ days, interval: z.enum(["day", "week"]).default("day"), productSku: shortText.optional() }),
    async run(ctx, { days, interval, productSku }) {
      const productIds = await productIdsBySku(ctx, productSku);
      if (productIds && !productIds.length) return { error: `No product with SKU ${productSku}` };
      const from = since(ctx, days);
      const product = productIds ? { productId: { $in: productIds } } : {};
      const bucket = (field: string) =>
        interval === "day"
          ? { $dateToString: { format: "%Y-%m-%d", date: field } }
          : { $dateToString: { format: "%G-W%V", date: field } };
      const [scans, claims] = await Promise.all([
        ScanEvent.aggregate<{ _id: string; scans: number; warnings: number }>([
          { $match: { brandId: ctx.brandId, at: { $gte: from }, ...product } },
          { $group: { _id: bucket("$at"), scans: { $sum: 1 }, warnings: { $sum: isWarning } } },
          { $sort: { _id: 1 } },
        ]),
        Claim.aggregate<{ _id: string; n: number }>([
          { $match: { brandId: ctx.brandId, createdAt: { $gte: from }, ...product } },
          { $group: { _id: bucket("$createdAt"), n: { $sum: 1 } } },
        ]),
      ]);
      const claimMap = new Map(claims.map((c) => [c._id, c.n]));
      const keys = [...new Set([...scans.map((s) => s._id), ...claimMap.keys()])].sort();
      const scanMap = new Map(scans.map((s) => [s._id, s]));
      return {
        period: { days },
        interval,
        rows: keys.map((k) => ({ [interval]: k, scans: scanMap.get(k)?.scans ?? 0, warnings: scanMap.get(k)?.warnings ?? 0, claims: claimMap.get(k) ?? 0 })),
      };
    },
  }),

  define({
    name: "list_alerts",
    description:
      "Duplicate and forgery alerts for this brand: type (multi_city, post_claim_scan, forged_code), status, message, cities, product and batch. Newest first.",
    schema: z.object({
      days,
      status: z.enum(["open", "acknowledged", "all"]).default("all"),
      type: z.enum(["multi_city", "post_claim_scan", "forged_code"]).optional(),
      limit: limit(50, 20),
    }),
    async run(ctx, { days, status, type, limit }) {
      const filter = {
        brandId: ctx.brandId,
        createdAt: { $gte: since(ctx, days) },
        ...(status === "all" ? {} : { status }),
        ...(type ? { type } : {}),
      };
      const [total, alerts] = await Promise.all([
        Alert.countDocuments(filter),
        Alert.find(filter).sort({ createdAt: -1 }).limit(limit).lean(),
      ]);
      const n = await names(ctx, alerts.map((a) => a.productId), alerts.map((a) => a.batchId));
      return {
        total,
        shown: alerts.length,
        alerts: alerts.map((a) => ({
          type: a.type,
          status: a.status,
          message: a.message,
          cities: a.cities,
          product: a.productId ? (n.product.get(String(a.productId))?.name ?? null) : null,
          batch: a.batchId ? (n.batch.get(String(a.batchId)) ?? null) : null,
          createdAt: a.createdAt,
        })),
      };
    },
  }),

  define({
    name: "batch_stats",
    description:
      "Per-batch numbers: product, batch number, units printed, status (active/recalled), dates, scans and warning scans in the last N days, and units claimed so far. Sort by warnings to find the batches being copied most.",
    schema: z.object({
      days,
      sortBy: z.enum(["warnings", "scans", "warningRate", "newest"]).default("warnings"),
      limit: limit(50, 10),
      batchNumber: shortText.optional(),
      productSku: shortText.optional(),
    }),
    async run(ctx, { days, sortBy, limit, batchNumber, productSku }) {
      const productIds = await productIdsBySku(ctx, productSku);
      if (productIds && !productIds.length) return { error: `No product with SKU ${productSku}` };
      const batches = await Batch.find({
        brandId: ctx.brandId,
        ...(batchNumber ? { batchNumber } : {}),
        ...(productIds ? { productId: { $in: productIds } } : {}),
      })
        .select("productId batchNumber quantity status mfgDate expiryDate createdAt")
        .sort({ createdAt: -1 })
        .limit(500)
        .lean();
      if (!batches.length) return { rows: [], note: batchNumber ? `No batch ${batchNumber}` : "No batches yet" };
      const ids = batches.map((b) => b._id);
      const [scans, claimed] = await Promise.all([
        ScanEvent.aggregate<{ _id: Types.ObjectId; scans: number; warnings: number }>([
          { $match: { brandId: ctx.brandId, batchId: { $in: ids }, at: { $gte: since(ctx, days) } } },
          { $group: { _id: "$batchId", scans: { $sum: 1 }, warnings: { $sum: isWarning } } },
        ]),
        Unit.aggregate<{ _id: Types.ObjectId; n: number }>([
          { $match: { brandId: ctx.brandId, batchId: { $in: ids }, claimedAt: { $ne: null } } },
          { $group: { _id: "$batchId", n: { $sum: 1 } } },
        ]),
      ]);
      const s = new Map(scans.map((r) => [String(r._id), r]));
      const c = new Map(claimed.map((r) => [String(r._id), r.n]));
      const n = await names(ctx, batches.map((b) => b.productId), []);
      const rows = batches.map((b) => {
        const st = s.get(String(b._id));
        const scansN = st?.scans ?? 0;
        const warnings = st?.warnings ?? 0;
        return {
          batch: b.batchNumber,
          product: n.product.get(String(b.productId))?.name ?? null,
          sku: n.product.get(String(b.productId))?.sku ?? null,
          status: b.status,
          unitsPrinted: b.quantity,
          unitsClaimed: c.get(String(b._id)) ?? 0,
          mfgDate: b.mfgDate ?? null,
          expiryDate: b.expiryDate ?? null,
          createdAt: b.createdAt,
          scans: scansN,
          warnings,
          warningRatePct: pct(warnings, scansN),
        };
      });
      const key = { warnings: "warnings", scans: "scans", warningRate: "warningRatePct" } as const;
      if (sortBy !== "newest") rows.sort((a, b) => b[key[sortBy]] - a[key[sortBy]] || b.scans - a.scans);
      return { period: { days }, totalBatches: rows.length, rows: rows.slice(0, limit) };
    },
  }),

  define({
    name: "product_stats",
    description: "Per-product numbers over the last N days: scans, warning scans, warning rate and claims, plus batches and units printed.",
    schema: z.object({ days, limit: limit(50, 20) }),
    async run(ctx, { days, limit }) {
      const from = since(ctx, days);
      const [products, scans, claims, batches] = await Promise.all([
        Product.find({ brandId: ctx.brandId }).select("name sku category").limit(500).lean(),
        ScanEvent.aggregate<{ _id: Types.ObjectId; scans: number; warnings: number }>([
          { $match: { brandId: ctx.brandId, at: { $gte: from } } },
          { $group: { _id: "$productId", scans: { $sum: 1 }, warnings: { $sum: isWarning } } },
        ]),
        Claim.aggregate<{ _id: Types.ObjectId; n: number }>([
          { $match: { brandId: ctx.brandId, createdAt: { $gte: from } } },
          { $group: { _id: "$productId", n: { $sum: 1 } } },
        ]),
        Batch.aggregate<{ _id: Types.ObjectId; batches: number; units: number }>([
          { $match: { brandId: ctx.brandId } },
          { $group: { _id: "$productId", batches: { $sum: 1 }, units: { $sum: "$quantity" } } },
        ]),
      ]);
      const s = new Map(scans.map((r) => [String(r._id), r]));
      const c = new Map(claims.map((r) => [String(r._id), r.n]));
      const b = new Map(batches.map((r) => [String(r._id), r]));
      const rows = products
        .map((p) => {
          const st = s.get(String(p._id));
          return {
            product: p.name,
            sku: p.sku,
            category: p.category || null,
            batches: b.get(String(p._id))?.batches ?? 0,
            unitsPrinted: b.get(String(p._id))?.units ?? 0,
            scans: st?.scans ?? 0,
            warnings: st?.warnings ?? 0,
            warningRatePct: pct(st?.warnings ?? 0, st?.scans ?? 0),
            claims: c.get(String(p._id)) ?? 0,
          };
        })
        .sort((x, y) => y.warnings - x.warnings || y.scans - x.scans);
      return { period: { days }, rows: rows.slice(0, limit) };
    },
  }),

  define({
    name: "claims_summary",
    description:
      "Claims (buyers registering a genuine pack) over the last N days: totals for the whole period (including how many distinct loyalty members claimed), plus rows grouped by city or product. Never returns phone numbers.",
    schema: z.object({ days, groupBy: z.enum(["city", "product"]).default("city"), limit: limit(50, 15) }),
    async run(ctx, { days, groupBy, limit }) {
      const match = { brandId: ctx.brandId, createdAt: { $gte: since(ctx, days) } };
      const withPhone = { $sum: { $cond: [{ $ifNull: ["$customerId", false] }, 1, 0] } };
      const points = { $sum: { $ifNull: ["$rewards.points", 0] } };
      const [rows, totals] = await Promise.all([
        Claim.aggregate<{ _id: unknown; claims: number; withPhone: number; points: number }>([
          { $match: match },
          { $group: { _id: groupBy === "city" ? "$city" : "$productId", claims: { $sum: 1 }, withPhone, points } },
          { $sort: { claims: -1 } },
          { $limit: limit },
        ]),
        // Totals come from all claims, not the top rows, so the model never has to add rows up.
        Claim.aggregate<{ claims: number; withPhone: number; points: number; members: unknown[] }>([
          { $match: match },
          { $group: { _id: null, claims: { $sum: 1 }, withPhone, points, members: { $addToSet: "$customerId" } } },
        ]),
      ]);
      const t = totals[0];
      const n = groupBy === "product" ? await names(ctx, rows.map((r) => r._id), []) : null;
      return {
        period: { days },
        // One loyalty member can claim several packs, so loyaltyMembers can be lower than registeredWithPhone.
        totals: {
          claims: t?.claims ?? 0,
          registeredWithPhone: t?.withPhone ?? 0,
          loyaltyMembers: t ? t.members.filter((m) => m != null).length : 0,
          loyaltyPointsGranted: t?.points ?? 0,
        },
        groupBy,
        rows: rows.map((r) => ({
          [groupBy]: n ? (n.product.get(String(r._id))?.name ?? "Unknown") : ((r._id as string | null) ?? "Unknown"),
          claims: r.claims,
          registeredWithPhone: r.withPhone,
          loyaltyPointsGranted: r.points,
        })),
      };
    },
  }),
];

export type InsightTool = (typeof insightTools)[number];

/** Tool specs (JSON Schema parameters) for the model, generated from its zod schema so the two never drift. */
export function toolDefinitions() {
  return insightTools.map((t) => {
    const schema = z.toJSONSchema(t.schema, { io: "input" }) as Record<string, unknown>;
    delete schema.$schema;
    return { name: t.name, description: t.description, parameters: schema };
  });
}

/**
 * Runs one tool call for the given brand. Input from the model is validated with
 * the tool's zod schema (unknown keys are dropped), so it can only narrow a query
 * inside this brand, never widen it.
 */
export async function runTool(ctx: ToolContext, name: string, input: unknown): Promise<{ ok: boolean; result: unknown }> {
  const tool = insightTools.find((t) => t.name === name);
  if (!tool) return { ok: false, result: { error: `Unknown tool ${name}` } };
  const parsed = tool.schema.safeParse(input ?? {});
  if (!parsed.success) {
    return { ok: false, result: { error: "Invalid input", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) } };
  }
  // Each tool's input type matches its own schema; TypeScript can't link them through the union.
  const result = await (tool.run as (c: ToolContext, i: unknown) => Promise<unknown>)(ctx, parsed.data);
  return { ok: true, result };
}
