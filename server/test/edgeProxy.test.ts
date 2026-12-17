import { randomBytes } from "node:crypto";
import express from "express";
import supertest from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { geoFromEdge, makeGeoResolver } from "../src/lib/geo.js";
import { edgeProxy } from "../src/middleware/edgeProxy.js";
import { fakeAuth, testEnv, testMailer, testOtp } from "./helpers.js";
import { rulesModel } from "../src/modules/risk/model.js";

const secret = randomBytes(32).toString("base64");

function probe() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(edgeProxy(secret));
  app.get("/api/whoami", (req, res) => res.json({ ip: req.ip, geo: geoFromEdge(req) }));
  return supertest(app);
}

describe("Cloudflare Pages proxy (edge) mode", () => {
  it("refuses requests without the shared secret", async () => {
    const res = await probe().get("/api/whoami").set("x-edge-city", "Fake");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("direct_access");
  });

  it("refuses a wrong secret", async () => {
    const res = await probe().get("/api/whoami").set("x-edge-secret", "x".repeat(44));
    expect(res.status).toBe(403);
  });

  it("takes the visitor's IP and location from the proxy", async () => {
    const res = await probe()
      .get("/api/whoami")
      .set("x-edge-secret", secret)
      .set("x-forwarded-for", "104.16.0.1")
      .set("x-edge-client-ip", "203.0.113.7")
      .set("x-edge-city", encodeURIComponent("São Paulo"))
      .set("x-edge-country", "BR")
      .set("x-edge-lat", "-23.5")
      .set("x-edge-lng", "-46.6");
    expect(res.status).toBe(200);
    expect(res.body.ip).toBe("203.0.113.7");
    expect(res.body.geo).toEqual({ city: "São Paulo", country: "BR", lat: -23.5, lng: -46.6 });
  });

  it("ignores a client IP that isn't an IP address", async () => {
    const res = await probe()
      .get("/api/whoami")
      .set("x-edge-secret", secret)
      .set("x-forwarded-for", "104.16.0.1")
      .set("x-edge-client-ip", "not-an-ip");
    expect(res.body.ip).toBe("104.16.0.1");
  });

  it("keeps /api/health open for uptime checks", async () => {
    const app = createApp({
      env: { ...testEnv, EDGE_PROXY_SECRET: secret, GEO_PROVIDER: "edge" },
      auth: fakeAuth,
      geo: makeGeoResolver("edge"),
      otp: testOtp,
      mailer: testMailer,
      risk: rulesModel,
      ai: null,
    });
    expect((await supertest(app).get("/api/health")).status).toBe(200);
    expect((await supertest(app).post("/api/public/scan").send({})).status).toBe(403);
  });

  it("needs the secret before edge location can be used", () => {
    const base = {
      NODE_ENV: "test",
      MONGODB_URI: "unused",
      CORS_ORIGINS: "https://originmark.pages.dev",
      PUBLIC_SCAN_BASE_URL: "https://originmark.pages.dev",
      MASTER_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      HASH_PEPPER: randomBytes(32).toString("base64"),
      GEO_PROVIDER: "edge",
    };
    expect(() => loadEnv(base)).toThrow(/EDGE_PROXY_SECRET/);
    expect(() => loadEnv({ ...base, EDGE_PROXY_SECRET: "short" })).toThrow(/at least 32/);
    expect(loadEnv({ ...base, EDGE_PROXY_SECRET: secret }).GEO_PROVIDER).toBe("edge");
  });
});
