import { z } from "zod";

const base64Key32 = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64-encoded");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_NAME: z.string().min(1).default("OriginMark"),
  MONGODB_URI: z.string().min(1),
  CORS_ORIGINS: z
    .string()
    .min(1)
    .transform((v) => v.split(",").map((o) => o.trim()).filter(Boolean)),
  PUBLIC_SCAN_BASE_URL: z.url(),
  CLERK_PUBLISHABLE_KEY: z.string().optional(),
  CLERK_SECRET_KEY: z.string().optional(),
  /** How far (ms) this server's clock may differ from Clerk's when checking sign-in tokens. */
  CLERK_CLOCK_SKEW_MS: z.coerce.number().int().min(0).max(300_000).default(60_000),
  MASTER_ENCRYPTION_KEY: base64Key32,
  HASH_PEPPER: base64Key32,
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /**
   * Where scan location comes from.
   *   headers  CDN geo headers (Cloudflare "visitor location headers", Vercel, App Engine)
   *   edge     the Cloudflare Pages proxy in functions/api (needs EDGE_PROXY_SECRET)
   *   none     don't record location
   */
  GEO_PROVIDER: z.enum(["headers", "edge", "none"]).default("headers"),
  /**
   * Shared secret between the Cloudflare Pages proxy (functions/api) and this API.
   * When set, every request except /api/health must come through the proxy, which
   * passes the visitor's IP and location. Generate with: openssl rand -base64 32
   */
  EDGE_PROXY_SECRET: z.string().min(32, "must be at least 32 characters").optional(),

  /** Web app origin for links in emails (invites). Defaults to PUBLIC_SCAN_BASE_URL. */
  APP_BASE_URL: z.url().optional(),

  /**
   * How shoppers' phone numbers are verified before rewards are granted.
   *   console  log the one-time code on the server (local development only)
   *   msg91    MSG91 OTP API (India; needs a DLT-approved OTP template)
   *   twilio   Twilio Programmable Messaging
   *   off      no verification: rewards are granted as soon as a number is entered
   */
  SMS_PROVIDER: z.enum(["console", "msg91", "twilio", "off"]).default("console"),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_TEMPLATE_ID: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  /** A Twilio phone number (+1...) or Messaging Service SID (MG...). */
  TWILIO_FROM: z.string().optional(),

  /**
   * Optional fraud model endpoint. Gets {"features": {...}} per scan and answers
   * {"score": 0..1}; the built-in rules are used if it's unset, slow or down.
   */
  RISK_MODEL_URL: z.url().optional(),

  /** How invite emails are sent: console logs them (local), resend sends them. */
  EMAIL_PROVIDER: z.enum(["console", "resend"]).default("console"),
  RESEND_API_KEY: z.string().optional(),
  /** Sender, e.g. "OriginMark <invites@yourdomain.com>" on a domain verified in Resend. */
  EMAIL_FROM: z.string().optional(),

  /**
   * Model behind the brand insights assistant. Free and local by default.
   *   ollama   an open-source model in Ollama on this machine or your network (default)
   *   openai   any other OpenAI-compatible server with tool calling (LM Studio, llama.cpp, vLLM)
   *   off      hide the assistant
   */
  AI_PROVIDER: z.enum(["ollama", "openai", "off"]).default("ollama"),
  /** Where the model server listens. Ollama's default is http://localhost:11434. */
  AI_BASE_URL: z.url().default("http://localhost:11434"),
  /** A model that supports tool calling, e.g. qwen3:8b (needs ~8 GB RAM) or qwen3:4b (~4 GB). */
  AI_MODEL: z.string().min(1).default("qwen3:8b"),
  /** Only for servers that require a key. Not needed for Ollama. */
  AI_API_KEY: z.string().optional(),
  /** How long one model call may take. Local models on a CPU can be slow. */
  AI_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(600_000).default(120_000),
});

export type Env = z.infer<typeof schema>;

/**
 * Reads and validates configuration from process.env. Fails fast with a readable
 * message so a misconfigured deploy never starts with a missing or weak secret.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === "production") {
    if (!env.CLERK_SECRET_KEY || !env.CLERK_PUBLISHABLE_KEY) {
      throw new Error("CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY are required in production");
    }
    if (env.SMS_PROVIDER === "console") {
      throw new Error("SMS_PROVIDER=console only logs codes. Use msg91 or twilio in production (or off to skip verification)");
    }
    if (env.CORS_ORIGINS.includes("*")) {
      throw new Error("CORS_ORIGINS must list explicit origins in production");
    }
  }
  if (env.GEO_PROVIDER === "edge" && !env.EDGE_PROXY_SECRET) {
    throw new Error("EDGE_PROXY_SECRET is required when GEO_PROVIDER=edge");
  }
  const need = (keys: (keyof Env)[], why: string) => {
    const missing = keys.filter((k) => !env[k]);
    if (missing.length) throw new Error(`${missing.join(", ")} required when ${why}`);
  };
  if (env.SMS_PROVIDER === "msg91") need(["MSG91_AUTH_KEY", "MSG91_TEMPLATE_ID"], "SMS_PROVIDER=msg91");
  if (env.SMS_PROVIDER === "twilio") need(["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM"], "SMS_PROVIDER=twilio");
  if (env.EMAIL_PROVIDER === "resend") need(["RESEND_API_KEY", "EMAIL_FROM"], "EMAIL_PROVIDER=resend");
  return env;
}

export function appBaseUrl(env: Env): string {
  return (env.APP_BASE_URL ?? env.PUBLIC_SCAN_BASE_URL).replace(/\/+$/, "");
}
