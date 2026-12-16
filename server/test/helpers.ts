import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import supertest from "supertest";
import { inject } from "vitest";
import type { Request } from "express";
import { createApp, type RateLimits } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import type { AuthProvider } from "../src/middleware/auth.js";
import type { GeoInfo } from "../src/lib/geo.js";

export const testEnv = loadEnv({
  NODE_ENV: "test",
  MONGODB_URI: "unused",
  CORS_ORIGINS: "http://localhost:5173",
  PUBLIC_SCAN_BASE_URL: "https://verify.example.com",
  MASTER_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  HASH_PEPPER: randomBytes(32).toString("base64"),
});

/** Stand-in for Clerk: the user id comes from a test-only header. */
export const fakeAuth: AuthProvider = {
  middleware: (_req, _res, next) => next(),
  getUserId: (req) => (req.headers["x-test-user"] as string | undefined) ?? null,
};

/** Tests set location per request with x-test-city / x-test-lat / x-test-lng headers. */
export function fakeGeo(req: Request): GeoInfo {
  const city = req.headers["x-test-city"] as string | undefined;
  const lat = req.headers["x-test-lat"];
  const lng = req.headers["x-test-lng"];
  return {
    city,
    country: city ? "IN" : undefined,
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

export function makeApp(limits?: RateLimits) {
  const app = createApp({ env: testEnv, auth: fakeAuth, geo: fakeGeo }, limits ?? { publicPerMinute: 10_000, apiPerMinute: 10_000 });
  return supertest(app);
}

export const ALICE = "user_aliceAAAAAAAAAA";
export const BOB = "user_bobBBBBBBBBBBBB";
export const CAROL = "user_carolCCCCCCCCCC";
