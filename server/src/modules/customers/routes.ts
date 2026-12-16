import { Router } from "express";
import { Claim, Customer, Product } from "../../db/models.js";
import { decrypt } from "../../lib/crypto.js";
import { toCsv } from "../../lib/csv.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import type { AppDeps } from "../../deps.js";

const iso = (d: Date | null | undefined) => d?.toISOString() ?? "";

/**
 * Claims and the rewards they earned, plus registered loyalty members.
 * Phone numbers are masked everywhere except the owner-only exports.
 */
export function customerRoutes(deps: AppDeps): Router {
  const r = Router({ mergeParams: true });

  r.get("/", requireMembership(), async (req, res) => {
    const [claims, members, totals] = await Promise.all([
      Claim.find(brandScope(req)).sort({ createdAt: -1 }).limit(500).lean(),
      Customer.find(brandScope(req)).sort({ points: -1, lastClaimAt: -1 }).limit(500).lean(),
      Claim.aggregate<{ claims: number; registered: number; points: number; warranties: number; certificates: number }>([
        { $match: brandScope(req) },
        {
          $group: {
            _id: null,
            claims: { $sum: 1 },
            registered: { $sum: { $cond: [{ $ifNull: ["$customerId", false] }, 1, 0] } },
            points: { $sum: { $ifNull: ["$rewards.points", 0] } },
            warranties: { $sum: { $cond: [{ $ifNull: ["$rewards.warrantyUntil", false] }, 1, 0] } },
            certificates: { $sum: { $cond: [{ $ifNull: ["$rewards.certificateUrl", false] }, 1, 0] } },
          },
        },
      ]),
    ]);
    const products = await Product.find({ ...brandScope(req), _id: { $in: claims.map((c) => c.productId) } }).select("name").lean();
    const pName = new Map(products.map((p) => [String(p._id), p.name]));
    const t = totals[0];
    res.json({
      summary: {
        claims: t?.claims ?? 0,
        registered: t?.registered ?? 0,
        members: members.length,
        pointsIssued: t?.points ?? 0,
        warranties: t?.warranties ?? 0,
        certificates: t?.certificates ?? 0,
      },
      claims: claims.map((c) => ({
        id: String(c._id),
        productName: pName.get(String(c.productId)) ?? "",
        city: c.city ?? null,
        phone: c.phoneLast4 ? `•••• ${c.phoneLast4}` : null,
        claimedAt: c.createdAt,
        warrantyUntil: c.rewards?.warrantyUntil ?? null,
        points: c.rewards?.points ?? 0,
        certificate: !!c.rewards?.certificateUrl,
      })),
      members: members.map((m) => ({
        id: String(m._id),
        phone: `•••• ${m.phoneLast4}`,
        points: m.points,
        claims: m.claims,
        joinedAt: m.createdAt,
        lastClaimAt: m.lastClaimAt ?? null,
      })),
    });
  });

  r.get("/export.csv", requireMembership("owner"), async (req, res) => {
    const members = await Customer.find(brandScope(req)).select("+phoneEnc").sort({ points: -1 }).lean();
    const claims = await Claim.find({ ...brandScope(req), customerId: { $in: members.map((m) => m._id) } })
      .sort({ createdAt: -1 })
      .lean();
    const products = await Product.find({ ...brandScope(req), _id: { $in: claims.map((c) => c.productId) } }).select("name").lean();
    const pName = new Map(products.map((p) => [String(p._id), p.name]));
    const phoneById = new Map(members.map((m) => [String(m._id), decrypt(m.phoneEnc, deps.env.MASTER_ENCRYPTION_KEY)]));
    const pointsById = new Map(members.map((m) => [String(m._id), m.points]));
    const rows = claims.map((c) => [
      phoneById.get(String(c.customerId)) ?? "",
      pointsById.get(String(c.customerId)) ?? 0,
      pName.get(String(c.productId)) ?? "",
      c.city ?? "",
      iso(c.createdAt),
      iso(c.rewards?.warrantyUntil),
      c.rewards?.points ?? 0,
      iso(c.consentAt),
    ]);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="customers.csv"');
    res.setHeader("Cache-Control", "no-store");
    res.send(
      toCsv(["phone", "total_points", "product", "city", "claimed_at", "warranty_until", "points_for_claim", "consent_at"], rows),
    );
  });

  return r;
}
