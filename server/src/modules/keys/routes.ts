import { Router } from "express";
import { z } from "zod";
import { SigningKey, Unit } from "../../db/models.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { body } from "../../middleware/validate.js";
import { rotateSigningKey } from "../codes/codes.js";
import type { AppDeps } from "../../deps.js";

/**
 * Signing key lifecycle. Rotating makes a new key for new batches while old codes
 * keep verifying. Revoking (for a leaked key) makes every code it signed fail.
 */
export function keyRoutes(deps: AppDeps): Router {
  const r = Router();

  r.get("/brands/:brandId/keys", requireMembership(), async (req, res) => {
    const scope = brandScope(req);
    const [keys, counts] = await Promise.all([
      SigningKey.find(scope).sort({ createdAt: -1 }).lean(),
      Unit.aggregate<{ _id: string; units: number; claimed: number }>([
        { $match: scope },
        { $group: { _id: "$kid", units: { $sum: 1 }, claimed: { $sum: { $cond: [{ $ifNull: ["$claimedAt", false] }, 1, 0] } } } },
      ]),
    ]);
    const byKid = new Map(counts.map((c) => [c._id, c]));
    res.json({
      keys: keys.map((k) => ({
        kid: k.kid,
        publicKeyPem: k.publicKeyPem,
        active: k.active,
        status: k.revokedAt ? "revoked" : k.active ? "active" : "retired",
        createdAt: k.createdAt,
        retiredAt: k.retiredAt ?? null,
        revokedAt: k.revokedAt ?? null,
        unitsSigned: byKid.get(k.kid)?.units ?? 0,
        unitsClaimed: byKid.get(k.kid)?.claimed ?? 0,
      })),
    });
  });

  r.post("/brands/:brandId/keys/rotate", requireMembership("owner"), async (req, res) => {
    const key = await rotateSigningKey(brandScope(req).brandId, deps.env.MASTER_ENCRYPTION_KEY);
    res.status(201).json({ key: { kid: key.kid, publicKeyPem: key.publicKeyPem } });
  });

  r.post("/brands/:brandId/keys/:kid/revoke", requireMembership("owner"), async (req, res) => {
    const kid = String(req.params.kid);
    const input = body(req, z.object({ confirm: z.string().max(20) }));
    if (input.confirm !== kid) throw badRequest("confirm: type the key id to revoke it");
    const key = await SigningKey.findOne({ ...brandScope(req), kid }).lean();
    if (!key) throw notFound("Key");
    if (key.active) throw badRequest("Rotate to a new key before revoking the active one");
    if (key.revokedAt) throw conflict("This key is already revoked");
    await SigningKey.updateOne({ _id: key._id }, { $set: { revokedAt: new Date(), revokedBy: req.userId } });
    res.json({ ok: true });
  });

  return r;
}
