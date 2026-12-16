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
    if (env.CORS_ORIGINS.includes("*")) {
      throw new Error("CORS_ORIGINS must list explicit origins in production");
    }
  }
  return env;
}
