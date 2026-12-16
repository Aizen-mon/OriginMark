import { Router } from "express";
import { Claim, Product } from "../../db/models.js";
import { decrypt } from "../../lib/crypto.js";
import { toCsv } from "../../lib/csv.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import type { AppDeps } from "../../deps.js";

/** Customers who claimed a unit. Phone numbers are masked except in the owner-only export. */
export function customerRoutes(deps: AppDeps): Router {
  const r = Router({ mergeParams: true });

  r.get("/", requireMembership(), async (req, res) => {
    const claims = await Claim.find(brandScope(req)).sort({ createdAt: -1 }).limit(500).lean();
    const products = await Product.find({ ...brandScope(req), _id: { $in: claims.map((c) => c.productId) } }).select("name").lean();
    const pName = new Map(products.map((p) => [String(p._id), p.name]));
    res.json({
      customers: claims.map((c) => ({
        id: String(c._id),
        productName: pName.get(String(c.productId)) ?? "",
        city: c.city ?? null,
        phone: c.phoneLast4 ? `•••• ${c.phoneLast4}` : null,
        consentAt: c.consentAt ?? null,
        claimedAt: c.createdAt,
      })),
    });
  });

  r.get("/export.csv", requireMembership("owner"), async (req, res) => {
    const claims = await Claim.find({ ...brandScope(req), phoneEnc: { $exists: true } })
      .select("+phoneEnc")
      .sort({ createdAt: -1 })
      .lean();
    const products = await Product.find({ ...brandScope(req), _id: { $in: claims.map((c) => c.productId) } }).select("name").lean();
    const pName = new Map(products.map((p) => [String(p._id), p.name]));
    const rows = claims.map((c) => [
      decrypt(c.phoneEnc!, deps.env.MASTER_ENCRYPTION_KEY),
      pName.get(String(c.productId)) ?? "",
      c.city ?? "",
      c.consentAt?.toISOString() ?? "",
      c.createdAt?.toISOString() ?? "",
    ]);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="customers.csv"');
    res.setHeader("Cache-Control", "no-store");
    res.send(toCsv(["phone", "product", "city", "consent_at", "claimed_at"], rows));
  });

  return r;
}
