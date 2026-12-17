import express, { type Request } from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { HttpError } from "./lib/errors.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";
import { requireUser } from "./middleware/auth.js";
import { edgeProxy } from "./middleware/edgeProxy.js";
import { brandRoutes } from "./modules/brands/routes.js";
import { productRoutes } from "./modules/products/routes.js";
import { batchRoutes } from "./modules/batches/routes.js";
import { scanRoutes } from "./modules/scans/routes.js";
import { dashboardRoutes } from "./modules/dashboard/routes.js";
import { alertRoutes } from "./modules/alerts/routes.js";
import { customerRoutes } from "./modules/customers/routes.js";
import { inviteRoutes } from "./modules/invites/routes.js";
import { keyRoutes } from "./modules/keys/routes.js";
import { riskRoutes } from "./modules/risk/routes.js";
import { insightsRoutes } from "./modules/insights/routes.js";
import { sellerReportRoutes, sellerRoutes } from "./modules/sellers/routes.js";
import { sellerTriageRoutes } from "./modules/sellers/triageRoutes.js";
import type { AppDeps } from "./deps.js";

export interface RateLimits {
  publicPerMinute: number;
  apiPerMinute: number;
  /** Questions to the AI insights assistant, per user. */
  insightsPerMinute?: number;
  /** AI seller triage runs, per user. */
  triagePerMinute?: number;
}

const defaultLimits: RateLimits = { publicPerMinute: 30, apiPerMinute: 300 };

export function createApp(deps: AppDeps, limits: RateLimits = defaultLimits) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", deps.env.TRUST_PROXY);

  app.use(helmet());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, app: deps.env.APP_NAME });
  });

  // Behind the Cloudflare Pages proxy: refuse requests that skip it, and take the
  // visitor's IP from it. Health checks above stay open for Render and uptime pings.
  if (deps.env.EDGE_PROXY_SECRET) app.use(edgeProxy(deps.env.EDGE_PROXY_SECRET));

  // Strict CORS: only the listed origins, no wildcard. Requests from other sites are refused.
  const allowed = new Set(deps.env.CORS_ORIGINS);
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || allowed.has(origin)) return cb(null, true);
        cb(new HttpError(403, "Origin not allowed", "cors"));
      },
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization"],
      maxAge: 600,
    }),
  );

  app.use(express.json({ limit: "600kb" }));

  const limiter = (limit: number, key?: (req: Request) => string) =>
    rateLimit({
      windowMs: 60_000,
      limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      ...(key ? { keyGenerator: key } : {}),
      handler: (_req, res) =>
        res.status(429).json({ error: { code: "rate_limited", message: "Too many requests, try again in a minute" } }),
    });

  // Public, unauthenticated scan endpoints get a tight per-IP limit.
  app.use("/api/public", limiter(limits.publicPerMinute), scanRoutes(deps), sellerReportRoutes(deps));

  // Everything else needs a signed-in user; limit per user once known.
  const api = express.Router();
  api.use(deps.auth.middleware);
  api.use(requireUser(deps.auth));
  api.use(limiter(limits.apiPerMinute, (req) => `u:${req.userId}`));
  api.use(brandRoutes(deps));
  api.use(keyRoutes(deps));
  api.use(inviteRoutes(deps));
  api.use("/brands/:brandId/products", productRoutes());
  api.use("/brands/:brandId/batches", batchRoutes(deps));
  api.use("/brands/:brandId/dashboard", dashboardRoutes());
  api.use("/brands/:brandId/alerts", alertRoutes());
  api.use("/brands/:brandId/risk", riskRoutes());
  api.use("/brands/:brandId/customers", customerRoutes(deps));
  api.use("/brands/:brandId/insights", insightsRoutes(deps, limits.insightsPerMinute));
  api.use("/brands/:brandId/sellers/triage", sellerTriageRoutes(deps, limits.triagePerMinute));
  api.use("/brands/:brandId/sellers", sellerRoutes());
  app.use("/api", api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
