import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { AppDeps } from "../../deps.js";
import { AI_OFF_MESSAGE, AiUnavailableError } from "../../lib/ai.js";
import { HttpError } from "../../lib/errors.js";
import { requireMembership } from "../../middleware/tenant.js";
import { body } from "../../middleware/validate.js";
import { askInsights } from "./assistant.js";

const chatBody = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(4000) }))
    .min(1)
    .max(30)
    .refine((m) => m[0]?.role === "user" && m.at(-1)?.role === "user", "must start and end with a question"),
});

export function insightsRoutes(deps: AppDeps, perMinute = 20): Router {
  const r = Router({ mergeParams: true });

  // Each question can take several model calls, so keep a tighter per-user limit than the rest of the API.
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `ai:${req.userId}`,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: "rate_limited", message: "Too many questions in a minute. Wait a moment and try again." } }),
  });

  r.get("/status", requireMembership(), async (_req, res) => {
    if (!deps.ai) return void res.json({ enabled: false, message: AI_OFF_MESSAGE });
    const health = await deps.ai.health();
    res.json(health.ok ? { enabled: true, model: deps.ai.label } : { enabled: false, model: deps.ai.label, message: health.message });
  });

  r.post("/chat", requireMembership(), limiter, async (req, res) => {
    if (!deps.ai) throw new HttpError(503, AI_OFF_MESSAGE, "ai_off");
    const { messages } = body(req, chatBody);
    try {
      res.json(await askInsights(deps.ai, req.brand!, messages));
    } catch (err) {
      if (err instanceof AiUnavailableError) throw new HttpError(503, err.message, "ai_unavailable");
      throw err;
    }
  });

  return r;
}
