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
  GEO_PROVIDER: z.enum(["headers", "none"]).default("headers"),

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

  /** How invite emails are sent: console logs them (local), resend sends them. */
  EMAIL_PROVIDER: z.enum(["console", "resend"]).default("console"),
  RESEND_API_KEY: z.string().optional(),
  /** Sender, e.g. "OriginMark <invites@yourdomain.com>" on a domain verified in Resend. */
  EMAIL_FROM: z.string().optional(),

  /** Anthropic API key for the brand insights assistant. Leave empty to turn the assistant off. */
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Claude model the insights assistant uses. */
  INSIGHTS_MODEL: z.string().min(1).default("claude-opus-5-5"),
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
