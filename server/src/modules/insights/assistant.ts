import type Anthropic from "@anthropic-ai/sdk";
import type { Types } from "mongoose";
import type { AiClient } from "../../lib/ai.js";
import { runTool, toolDefinitions } from "./tools.js";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ToolCallSummary {
  tool: string;
  input: unknown;
  ok: boolean;
}

export interface AssistantReply {
  reply: string;
  toolCalls: ToolCallSummary[];
  /** "refusal" or "limit" when the answer is incomplete for a reason worth showing. */
  stopped?: "refusal" | "limit";
}

/** Upper bound on model round trips per question, so a confused loop can't run up a bill. */
const MAX_ROUNDS = 8;

const SYSTEM = `You are the insights assistant inside OriginMark, a product-authentication console for direct-to-consumer brands. Brand team members ask you about their own data: scans of the QR codes printed on their packs, warning scans, duplicate and forgery alerts, claims by buyers, regions and batches.

How OriginMark data works:
- Every unit has a signed code. A scan result is first_scan, repeat_scan, already_claimed (a different device scanned a code someone already claimed), suspicious (the same code seen in several cities), recalled, invalid_signature (forged code) or revoked_key.
- "Warning scans" are already_claimed + suspicious + invalid_signature + revoked_key. They are the best signal of copied or fake packs.
- Alerts: multi_city (one code seen in several cities), post_claim_scan (scanned after a buyer claimed it), forged_code (signature check failed).
- A claim is a buyer registering a genuine pack; they may share a phone for warranty and loyalty points.
- Locations are approximate, from the scanner's network, and may be "Unknown".

How to answer:
- Use the tools to fetch numbers. Never guess or invent figures; if the tools return nothing, say so plainly.
- The tools only ever see this brand's workspace. If asked about other brands, competitors or the whole market, explain you can only see this brand's own data.
- You can't change anything (acknowledge alerts, recall batches, edit products). Point the user to the right console page instead: Alerts, Batches & codes, Products, Customers & rewards, Settings.
- Lead with the answer in one or two sentences, then the supporting numbers. Use short bullet lists or a small Markdown table when comparing more than three items. Keep it under about 200 words unless asked for more.
- Say which period the numbers cover. Default to the last 30 days unless the user says otherwise.
- When warning counts are small (under about 10), say the signal is early rather than drawing strong conclusions.
- Suggest one concrete next step when it helps (for example: check a batch's alerts, consider recalling, or watch a city).
- Never reveal or ask for phone numbers, device identifiers or keys.`;

/**
 * Answers one question with Claude, letting it call the read-only, brand-scoped
 * tools as needed. The brand id comes from the caller (the signed-in member's
 * workspace) and is bound into every tool call here; the model never supplies it.
 */
export async function askInsights(
  ai: AiClient,
  brand: { _id: Types.ObjectId; name: string },
  history: ChatTurn[],
  now = new Date(),
): Promise<AssistantReply> {
  const ctx = { brandId: brand._id, now };
  const system = `${SYSTEM}\n\nBrand: ${JSON.stringify(brand.name)}. Today is ${now.toISOString().slice(0, 10)} (UTC).`;
  const tools = toolDefinitions();
  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((t) => ({ role: t.role, content: t.content }));
  const toolCalls: ToolCallSummary[] = [];
  const texts: string[] = [];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await ai.createMessage({ system, tools, messages });
    const text = res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    if (text) texts.push(text);

    if (res.stop_reason === "refusal") {
      return { reply: text || "I can't help with that one. Try asking about your scans, alerts, regions or batches.", toolCalls, stopped: "refusal" };
    }
    // Paused server-side turn: send it back unchanged so the API continues it.
    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content });
      continue;
    }
    if (res.stop_reason !== "tool_use") {
      return { reply: text || texts.at(-1) || "I couldn't find an answer to that.", toolCalls, ...(res.stop_reason === "max_tokens" ? { stopped: "limit" as const } : {}) };
    }

    const uses = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    messages.push({ role: "assistant", content: res.content });
    const results = await Promise.all(
      uses.map(async (u): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
        try {
          const { ok, result } = await runTool(ctx, u.name, u.input);
          toolCalls.push({ tool: u.name, input: u.input, ok });
          return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(result), ...(ok ? {} : { is_error: true }) };
        } catch (err) {
          console.error("[insights] tool failed", u.name, err);
          toolCalls.push({ tool: u.name, input: u.input, ok: false });
          return { type: "tool_result", tool_use_id: u.id, content: "The query failed. Try a different question.", is_error: true };
        }
      }),
    );
    // All results go back in one user message so Claude keeps making parallel calls.
    messages.push({ role: "user", content: results });
  }

  return {
    reply: texts.at(-1) || "That question needed more lookups than I'm allowed in one go. Try asking something narrower.",
    toolCalls,
    stopped: "limit",
  };
}
