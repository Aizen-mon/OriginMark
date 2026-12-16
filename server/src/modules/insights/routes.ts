import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import type { AppDeps } from "../../deps.js";
import { AI_NOT_CONFIGURED } from "../../lib/ai.js";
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

  // Each question can cost several model calls, so keep a tighter per-user limit than the rest of the API.
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `ai:${req.userId}`,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: "rate_limited", message: "Too many questions in a minute. Wait a moment and try again." } }),
  });

  r.get("/status", requireMembership(), (_req, res) => {
    res.json(deps.ai ? { enabled: true, model: deps.ai.model } : { enabled: false, message: AI_NOT_CONFIGURED });
  });

  r.post("/chat", requireMembership(), limiter, async (req, res) => {
    if (!deps.ai) throw new HttpError(503, AI_NOT_CONFIGURED, "ai_not_configured");
    const { messages } = body(req, chatBody);
    try {
      const answer = await askInsights(deps.ai, req.brand!, messages);
      res.json(answer);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        console.error("[insights] Anthropic rejected the API key:", err.message);
        throw new HttpError(503, "The insights assistant's API key was rejected. Ask your OriginMark admin to check ANTHROPIC_API_KEY.", "ai_not_configured");
      }
      if (err instanceof Anthropic.RateLimitError) {
        throw new HttpError(503, "The insights assistant is busy right now. Try again in a minute.", "ai_busy");
      }
      if (err instanceof Anthropic.APIError) {
        console.error("[insights] Anthropic API error", err.status, err.message);
        throw new HttpError(502, "The insights assistant couldn't answer right now. Try again in a minute.", "ai_error");
      }
      throw err;
    }
  });

  return r;
}
