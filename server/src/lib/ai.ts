import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "../config/env.js";

export type AiMessage = Anthropic.Beta.BetaMessage;
export type AiRequest = Pick<Anthropic.Beta.MessageCreateParamsNonStreaming, "system" | "tools" | "messages">;

/**
 * The one call the insights assistant needs from Claude. Injected through
 * AppDeps so tests can script replies without a network or an API key.
 */
export interface AiClient {
  model: string;
  createMessage(req: AiRequest): Promise<AiMessage>;
}

/** Shown to brand members (and in the API log) when the assistant isn't set up. */
export const AI_NOT_CONFIGURED =
  "The insights assistant isn't set up yet. Ask your OriginMark admin to add an Anthropic API key (ANTHROPIC_API_KEY) to the server.";

export function makeAiClient(env: Env): AiClient | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 90_000, maxRetries: 2 });
  const model = env.INSIGHTS_MODEL;
  // Server-side refusal fallbacks exist for the Opus 5 / Fable 5 / Sonnet 5.5 families only.
  const fallback = /^claude-(opus-5|fable-5|sonnet-5-5)/.test(model)
    ? { betas: ["server-side-fallback-2026-07-01"] as Anthropic.Beta.AnthropicBeta[], fallbacks: "default" as const }
    : {};
  return {
    model,
    createMessage(req) {
      return client.beta.messages.create({
        model,
        max_tokens: 16_000,
        // Thinking is adaptive by default on current models; effort keeps answers quick for chat.
        output_config: { effort: "medium" },
        // Cache the stable prefix (tools + system) across turns of a conversation.
        cache_control: { type: "ephemeral" },
        // If a safety classifier declines, the API retries on a suitable fallback model.
        ...fallback,
        ...req,
      });
    },
  };
}
