import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import supertest from "supertest";
import { inject } from "vitest";
import type { Request } from "express";
import { createApp, type RateLimits } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import type { AuthProvider } from "../src/middleware/auth.js";
import type { GeoInfo } from "../src/lib/geo.js";
import type { OtpSender } from "../src/lib/sms.js";
import { rulesModel } from "../src/modules/risk/model.js";
import type { EmailMessage, Mailer } from "../src/lib/email.js";
import type { Messenger, OutboundMessage } from "../src/lib/messaging.js";
import type { AiClient } from "../src/lib/ai.js";

export const testEnv = loadEnv({
  NODE_ENV: "test",
  MONGODB_URI: "unused",
  CORS_ORIGINS: "http://localhost:5173",
  PUBLIC_SCAN_BASE_URL: "https://verify.example.com",
  MASTER_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  HASH_PEPPER: randomBytes(32).toString("base64"),
  // Most tests check rewards directly; the OTP tests turn verification on.
  SMS_PROVIDER: "off",
});

/** Verified emails per test user, for invite tests. */
export const testEmails = new Map<string, string[]>();

/** Stand-in for Clerk: the user id comes from a test-only header. */
export const fakeAuth: AuthProvider = {
  middleware: (_req, _res, next) => next(),
  getUserId: (req) => (req.headers["x-test-user"] as string | undefined) ?? null,
  getVerifiedEmails: async (userId) => testEmails.get(userId) ?? [],
};

/** Captures texts and emails instead of sending them. */
export const outbox = {
  sms: [] as { to: string; code: string }[],
  email: [] as EmailMessage[],
  messages: [] as OutboundMessage[],
  failSms: false,
  failMessages: false,
  clear() {
    this.sms.length = 0;
    this.email.length = 0;
    this.messages.length = 0;
    this.failMessages = false;
    this.failSms = false;
  },
};
export const testOtp: OtpSender = {
  name: "test",
  revealsCode: false,
  async send(to, code) {
    if (outbox.failSms) throw new Error("provider down");
    outbox.sms.push({ to, code });
  },
};
export const testMailer: Mailer = {
  name: "test",
  async send(msg) {
    outbox.email.push(msg);
  },
};

/** Captures follow-ups. SMS only, so WhatsApp rules show the "can't send" path. */
export const testMessenger: Messenger = {
  name: "test",
  channels: ["sms"],
  async send(msg) {
    if (outbox.failMessages) throw new Error("provider down");
    outbox.messages.push(msg);
    return { id: `t${outbox.messages.length}` };
  },
};

/** Tests set location per request with x-test-city / x-test-lat / x-test-lng headers. */
export function fakeGeo(req: Request): GeoInfo {
  const city = req.headers["x-test-city"] as string | undefined;
  const lat = req.headers["x-test-lat"];
  const lng = req.headers["x-test-lng"];
  return {
    city,
    country: (req.headers["x-test-country"] as string | undefined) ?? (city ? "IN" : undefined),
    lat: lat ? Number(lat) : undefined,
    lng: lng ? Number(lng) : undefined,
  };
}

export async function connectTestDb(dbName: string) {
  const uri = inject("mongoUri");
  await mongoose.connect(uri, { dbName });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}

export async function resetDb() {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}

export async function closeTestDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

export function makeApp(limits?: RateLimits, opts: { otp?: boolean; ai?: AiClient | null } = {}) {
  const app = createApp(
    { env: testEnv, auth: fakeAuth, geo: fakeGeo, otp: opts.otp ? testOtp : null, mailer: testMailer, messenger: testMessenger, risk: rulesModel, ai: opts.ai ?? null },
    limits ?? { publicPerMinute: 10_000, apiPerMinute: 10_000 },
  );
  return supertest(app);
}

export const ALICE = "user_aliceAAAAAAAAAA";
export const BOB = "user_bobBBBBBBBBBBBB";
export const CAROL = "user_carolCCCCCCCCCC";
