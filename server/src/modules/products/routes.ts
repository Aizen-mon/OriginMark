import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Batch, Product } from "../../db/models.js";
import { conflict, notFound } from "../../lib/errors.js";
import { cleanText, escapeRegex } from "../../lib/text.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { body, query } from "../../middleware/validate.js";
import { emptyReward, normalizeReward, rewardInput, type Reward } from "../rewards/rewards.js";

const text = (max: number) => z.string().max(max).transform(cleanText);

export const productInput = z.object({
  name: text(160).pipe(z.string().min(1, "is required")),
  sku: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, "use letters, numbers, dot, dash or underscore"),
  category: text(80).optional().default(""),
  description: text(2000).optional().default(""),
  imageUrl: z.union([z.url({ protocol: /^https$/ }), z.literal("")]).optional().default(""),
  attributes: z
    .record(text(40).pipe(z.string().min(1)), text(200))
    .refine((o) => Object.keys(o).length <= 20, "at most 20 attributes")
    .optional()
    .default({}),
  reward: rewardInput.optional().default(emptyReward),
});

const listQuery = z.object({ q: z.string().max(80).optional() });

export function serializeProduct(p: {
  _id: unknown;
  name: string;
  sku: string;
  category?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  attributes?: Map<string, string> | Record<string, string> | null;
  reward?: Partial<Reward> | null;
  createdAt?: Date;
}) {
  const attrs = p.attributes instanceof Map ? Object.fromEntries(p.attributes) : (p.attributes ?? {});
  return {
    id: String(p._id),
    name: p.name,
    sku: p.sku,
    category: p.category ?? "",
    description: p.description ?? "",
    imageUrl: p.imageUrl ?? "",
    attributes: attrs,
    reward: normalizeReward(p.reward),
    createdAt: p.createdAt,
  };
}

function idParam(raw: unknown): Types.ObjectId {
  if (typeof raw !== "string" || !Types.ObjectId.isValid(raw)) throw notFound("Product");
  return new Types.ObjectId(raw);
}

export function productRoutes(): Router {
  const r = Router({ mergeParams: true });

  r.get("/", requireMembership(), async (req, res) => {
    const { q } = query(req, listQuery);
    const filter = q ? { ...brandScope(req), name: { $regex: escapeRegex(q), $options: "i" } } : brandScope(req);
    const products = await Product.find(filter).sort({ createdAt: -1 }).limit(500).lean();
    res.json({ products: products.map(serializeProduct) });
  });

  r.post("/", requireMembership("admin"), async (req, res) => {
    const input = body(req, productInput);
    if (await Product.exists({ ...brandScope(req), sku: input.sku })) throw conflict("A product with this SKU exists");
    const product = await Product.create({ ...input, ...brandScope(req) });
    res.status(201).json({ product: serializeProduct(product.toObject()) });
  });

  r.get("/:productId", requireMembership(), async (req, res) => {
    const product = await Product.findOne({ ...brandScope(req), _id: idParam(req.params.productId) }).lean();
    if (!product) throw notFound("Product");
    res.json({ product: serializeProduct(product) });
  });

  r.put("/:productId", requireMembership("admin"), async (req, res) => {
    const input = body(req, productInput);
    const product = await Product.findOneAndUpdate(
      { ...brandScope(req), _id: idParam(req.params.productId) },
      { $set: input },
      { returnDocument: "after" },
    ).lean();
    if (!product) throw notFound("Product");
    res.json({ product: serializeProduct(product) });
  });

  r.delete("/:productId", requireMembership("admin"), async (req, res) => {
    const _id = idParam(req.params.productId);
    if (await Batch.exists({ ...brandScope(req), productId: _id })) {
      throw conflict("This product has batches with printed codes and can't be deleted");
    }
    const result = await Product.deleteOne({ ...brandScope(req), _id });
    if (result.deletedCount === 0) throw notFound("Product");
    res.json({ ok: true });
  });

  return r;
}
