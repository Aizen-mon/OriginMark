import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { AppDeps } from "../../deps.js";
import { brandScope, requireMembership } from "../../middleware/tenant.js";
import { triageSellers } from "./triage.js";

/** POST /brands/:brandId/sellers/triage: AI grouping and ranking of sellers awaiting review. Read only. */
export function sellerTriageRoutes(deps: AppDeps, perMinute = 6): Router {
  const r = Router({ mergeParams: true });
  // A triage is one long model call; a few per minute is plenty.
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `triage:${req.userId}`,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: "rate_limited", message: "Triage was just run. Wait a minute and try again." } }),
  });
  r.post("/", requireMembership(), limiter, async (req, res) => {
    res.json(await triageSellers(brandScope(req).brandId, deps.ai));
  });
  return r;
}
