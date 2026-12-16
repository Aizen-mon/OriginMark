import type { Env } from "../config/env.js";

/**
 * The insights assistant talks to a chat model through this small interface, so
 * the provider can be swapped without touching the assistant. The default is a
 * free, open-source model running locally in Ollama. Any server that speaks the
 * OpenAI-compatible chat completions API with tool calling works the same way
 * (Ollama, LM Studio, llama.cpp server, vLLM), so no paid key is needed.
 */

export interface AiToolCall {
  id: string;
  name: string;
  /** Parsed arguments, or the raw string when the model sent invalid JSON. */
  input: unknown;
}

export type AiMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: AiToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export interface AiToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiReply {
  text: string;
  toolCalls: AiToolCall[];
  /** "length" when the model ran out of output room. */
  finish: "stop" | "tool_calls" | "length";
}

export interface AiHealth {
  ok: boolean;
  /** Shown to brand members when ok is false. */
  message?: string;
}

export interface AiClient {
  /** e.g. "qwen3:8b via Ollama". */
  label: string;
  /** With json: true the model is asked to reply with a single JSON object (no tools). */
  chat(req: { messages: AiMessage[]; tools: AiToolSpec[]; json?: boolean }): Promise<AiReply>;
  /** Cheap check that the model server is up and the model is installed. */
  health(): Promise<AiHealth>;
}

/** The model server answered with an error or couldn't be reached. Message is safe to show. */
export class AiUnavailableError extends Error {}

export const AI_OFF_MESSAGE = "The insights assistant is turned off on this server (AI_PROVIDER=off).";

export function makeAiClient(env: Env): AiClient | null {
  if (env.AI_PROVIDER === "off") return null;
  return openAiCompatibleClient({
    baseUrl: env.AI_BASE_URL,
    model: env.AI_MODEL,
    apiKey: env.AI_API_KEY,
    timeoutMs: env.AI_TIMEOUT_MS,
    isOllama: env.AI_PROVIDER === "ollama",
  });
}

export interface OpenAiCompatOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs: number;
  isOllama: boolean;
  fetchImpl?: typeof fetch;
}

type WireMessage = {
  role: string;
  content?: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
};

/** Some open models (Qwen 3, DeepSeek R1) put their reasoning in <think> tags; users only need the answer. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
}

export function openAiCompatibleClient(opts: OpenAiCompatOptions): AiClient {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  const where = opts.isOllama ? "Ollama" : "the model server";
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;

  async function call(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    try {
      return await doFetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new AiUnavailableError(
        timedOut
          ? "The AI model took too long to answer. Try a shorter question, or a smaller model in AI_MODEL."
          : `Can't reach ${where} at ${base}. Check that it's running${opts.isOllama ? " (ollama serve)" : ""} and that AI_BASE_URL is right.`,
      );
    }
  }

  const toWire = (m: AiMessage): WireMessage => {
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant",
        content: m.content,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: typeof c.input === "string" ? c.input : JSON.stringify(c.input ?? {}) },
        })),
      };
    }
    return { role: m.role, content: m.content };
  };

  return {
    label: `${opts.model} via ${opts.isOllama ? "Ollama" : base}`,

    async chat({ messages, tools, json }) {
      const res = await call(
        "/v1/chat/completions",
        {
          method: "POST",
          body: JSON.stringify({
            model: opts.model,
            messages: messages.map(toWire),
            ...(tools.length ? { tools: tools.map((t) => ({ type: "function", function: t })) } : {}),
            ...(json ? { response_format: { type: "json_object" } } : {}),
            temperature: 0.2,
            stream: false,
          }),
        },
        opts.timeoutMs,
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        console.error("[insights] model server error", res.status, detail.slice(0, 500));
        if (res.status === 404 && /model/i.test(detail)) {
          throw new AiUnavailableError(`The model "${opts.model}" isn't installed. Run "ollama pull ${opts.model}" on the server.`);
        }
        if (res.status === 400 && /tool/i.test(detail)) {
          throw new AiUnavailableError(`The model "${opts.model}" doesn't support tool calling. Pick one that does, such as qwen3:8b.`);
        }
        throw new AiUnavailableError("The AI model couldn't answer right now. Try again in a minute.");
      }
      const body = (await res.json()) as {
        choices?: { message?: { content?: string | null; tool_calls?: WireMessage["tool_calls"] }; finish_reason?: string }[];
      };
      const choice = body.choices?.[0];
      const toolCalls: AiToolCall[] = (choice?.message?.tool_calls ?? []).map((c, i) => {
        let input: unknown = c.function.arguments;
        try {
          input = JSON.parse(c.function.arguments || "{}");
        } catch {
          /* leave the raw string; the tool reports invalid input back to the model */
        }
        return { id: c.id || `call_${i}`, name: c.function.name, input };
      });
      const finish = choice?.finish_reason === "length" ? "length" : toolCalls.length ? "tool_calls" : "stop";
      return { text: stripThinking(choice?.message?.content ?? ""), toolCalls, finish };
    },

    async health() {
      let res: Response;
      try {
        res = await call("/v1/models", { method: "GET" }, 5_000);
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
      if (!res.ok) return { ok: false, message: `${where} at ${base} answered with an error (${res.status}).` };
      const body = (await res.json().catch(() => ({}))) as { data?: { id: string }[] };
      const ids = (body.data ?? []).map((m) => m.id);
      // Ollama lists "qwen3:8b"; a bare "qwen3" means "qwen3:latest".
      const want = opts.model.includes(":") ? [opts.model] : [opts.model, `${opts.model}:latest`];
      if (opts.isOllama && !ids.some((id) => want.includes(id))) {
        return { ok: false, message: `The model "${opts.model}" isn't installed yet. Run "ollama pull ${opts.model}" on the server.` };
      }
      return { ok: true };
    },
  };
}
