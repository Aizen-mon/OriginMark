import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPublicKey, verify } from "node:crypto";
import { ALICE, BOB, CAROL, closeTestDb, connectTestDb, makeApp, resetDb } from "./helpers.js";
import { parseCode, signingMessage } from "../src/modules/codes/codes.js";
import { parseCsv } from "../src/lib/csv.js";

const api = makeApp();
const as = (user: string) => ({ "x-test-user": user });

async function setupBrand(user = ALICE, name = "Acme Nutrition") {
  const brand = (await api.post("/api/brands").set(as(user)).send({ name }).expect(201)).body.brand;
  const product = (
    await api
      .post(`/api/brands/${brand.id}/products`)
      .set(as(user))
      .send({ name: "Whey Protein 1kg", sku: "WHEY-1KG", category: "Protein", attributes: { Flavour: "Chocolate" } })
      .expect(201)
  ).body.product;
  const batch = (
    await api
      .post(`/api/brands/${brand.id}/batches`)
      .set(as(user))
      .send({ productId: product.id, batchNumber: "B-001", quantity: 5, mfgDate: "2026-11-01", expiryDate: "2027-11-01" })
      .expect(201)
  ).body.batch;
  return { brand, product, batch };
}

async function codesFor(brandId: string, batchId: string, user = ALICE) {
  const res = await api.get(`/api/brands/${brandId}/batches/${batchId}/codes.csv`).set(as(user)).expect(200);
  const rows = parseCsv(res.text);
  rows.shift();
  return rows.map((r) => r[2]!);
}

beforeAll(() => connectTestDb("api_test"));
afterAll(() => closeTestDb());
beforeEach(() => resetDb());

describe("security foundation", () => {
  it("serves health without auth", async () => {
    const res = await api.get("/api/health").expect(200);
    expect(res.body.ok).toBe(true);
  });

  it("requires sign-in for brand APIs", async () => {
    const anon = await api.get("/api/me/brands").expect(401);
    expect(anon.body.error.message).toBe("Sign in required");
    // A token was sent but rejected (expired, or the clock is off): say so instead of "sign in".
    const rejected = await api.get("/api/me/brands").set("authorization", "Bearer stale").expect(401);
    expect(rejected.body.error.message).toMatch(/date and time/);
  });

  it("allows the configured origin and refuses others", async () => {
    const ok = await api.get("/api/health").set("Origin", "http://localhost:5173").expect(200);
    expect(ok.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const bad = await api.get("/api/health").set("Origin", "https://evil.example").expect(403);
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("sets security headers and hides the framework", async () => {
    const res = await api.get("/api/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("rate limits the public scan endpoint", async () => {
    const limited = makeApp({ publicPerMinute: 3, apiPerMinute: 100 });
    for (let i = 0; i < 3; i++) await limited.post("/api/public/scans").send({ code: "x" }).expect(200);
    await limited.post("/api/public/scans").send({ code: "x" }).expect(429);
  });

  it("rejects query-operator injection", async () => {
    const { brand } = await setupBrand();
    // Express 5's simple query parser never builds objects, so q[$ne] is just an ignored key.
    const res = await api.get(`/api/brands/${brand.id}/products?q[$ne]=x`).set(as(ALICE)).expect(200);
    expect(res.body.products).toHaveLength(1);
    // A regex-looking search term is matched literally, not as a pattern.
    const literal = await api.get(`/api/brands/${brand.id}/products`).query({ q: ".*" }).set(as(ALICE)).expect(200);
    expect(literal.body.products).toHaveLength(0);
    await api.post("/api/public/scans").send({ code: { $gt: "" } }).expect(400);
  });

  it("does not leak internals on malformed JSON", async () => {
    const res = await api.post("/api/public/scans").set("Content-Type", "application/json").send("{bad").expect(400);
    expect(res.body.error.code).toBe("bad_json");
  });
});

describe("brand workspaces (tenant isolation)", () => {
  it("keeps each brand's data private", async () => {
    const { brand, batch } = await setupBrand(ALICE);
    await setupBrand(BOB, "Bob Supplements");

    const bobBrands = (await api.get("/api/me/brands").set(as(BOB)).expect(200)).body.brands;
    expect(bobBrands.map((b: { name: string }) => b.name)).toEqual(["Bob Supplements"]);

    await api.get(`/api/brands/${brand.id}`).set(as(BOB)).expect(404);
    await api.get(`/api/brands/${brand.id}/products`).set(as(BOB)).expect(404);
    await api.get(`/api/brands/${brand.id}/batches/${batch.id}/codes.csv`).set(as(BOB)).expect(404);
    await api.get(`/api/brands/${brand.id}/dashboard`).set(as(BOB)).expect(404);
    await api.get(`/api/brands/${brand.id}/customers`).set(as(BOB)).expect(404);
    await api
      .post(`/api/brands/${brand.id}/products`)
      .set(as(BOB))
      .send({ name: "Fake", sku: "FAKE" })
      .expect(404);
  });

  it("can't reach another brand's product through your own workspace", async () => {
    const alice = await setupBrand(ALICE);
    const bob = await setupBrand(BOB, "Bob Supplements");
    await api.get(`/api/brands/${bob.brand.id}/products/${alice.product.id}`).set(as(BOB)).expect(404);
    await api
      .post(`/api/brands/${bob.brand.id}/batches`)
      .set(as(BOB))
      .send({ productId: alice.product.id, batchNumber: "STEAL", quantity: 1 })
      .expect(404);
  });

  it("enforces roles", async () => {
    const { brand } = await setupBrand(ALICE);
    await api.post(`/api/brands/${brand.id}/members`).set(as(ALICE)).send({ userId: CAROL, role: "viewer" }).expect(201);
    await api.get(`/api/brands/${brand.id}/products`).set(as(CAROL)).expect(200);
    await api.post(`/api/brands/${brand.id}/products`).set(as(CAROL)).send({ name: "X", sku: "X" }).expect(403);
    await api.get(`/api/brands/${brand.id}/customers/export.csv`).set(as(CAROL)).expect(403);
  });
});

describe("products and batches", () => {
  it("creates one signed code per unit", async () => {
    const { brand, batch } = await setupBrand();
    const keys = (await api.get(`/api/brands/${brand.id}/keys`).set(as(ALICE)).expect(200)).body.keys;
    const publicKey = createPublicKey(keys[0].publicKeyPem);
    const codes = await codesFor(brand.id, batch.id);
    expect(codes).toHaveLength(5);
    expect(new Set(codes).size).toBe(5);
    for (const code of codes) {
      const p = parseCode(code)!;
      const ok = verify(null, Buffer.from(signingMessage(p.kid, p.serial)), publicKey, Buffer.from(p.signature, "base64url"));
      expect(ok).toBe(true);
    }
  });

  it("downloads a printable PDF of labels", async () => {
    const { brand, batch } = await setupBrand();
    const res = await api
      .get(`/api/brands/${brand.id}/batches/${batch.id}/codes.pdf`)
      .set(as(ALICE))
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("rejects duplicate batch numbers and oversize batches", async () => {
    const { brand, product } = await setupBrand();
    await api
      .post(`/api/brands/${brand.id}/batches`)
      .set(as(ALICE))
      .send({ productId: product.id, batchNumber: "B-001", quantity: 1 })
      .expect(409);
    await api
      .post(`/api/brands/${brand.id}/batches`)
      .set(as(ALICE))
      .send({ productId: product.id, batchNumber: "B-BIG", quantity: 20_001 })
      .expect(400);
  });

  it("imports batches from CSV, validating every row first", async () => {
    const { brand } = await setupBrand();
    const bad = await api
      .post(`/api/brands/${brand.id}/batches/import`)
      .set(as(ALICE))
      .send({ csv: "sku,batch_number,quantity\nWHEY-1KG,B-100,3\nNOPE,B-101,3\n" })
      .expect(400);
    expect(bad.body.error.message).toMatch(/Line 3/);
    expect((await api.get(`/api/brands/${brand.id}/batches`).set(as(ALICE))).body.batches).toHaveLength(1);

    const ok = await api
      .post(`/api/brands/${brand.id}/batches/import`)
      .set(as(ALICE))
      .send({ csv: "sku,batch_number,quantity,expiry_date\nWHEY-1KG,B-100,3,2027-12-01\nWHEY-1KG,B-101,2,\n" })
      .expect(201);
    expect(ok.body.batches).toHaveLength(2);
  });
});

describe("public scan flow", () => {
  const scan = (code: string, deviceId: string, city?: string) => {
    const req = api.post("/api/public/scans");
    if (city) req.set("x-test-city", city);
    return req.send({ code, deviceId });
  };
  const DEVICE_A = "deviceAAAAAAAAAAAAAA";
  const DEVICE_B = "deviceBBBBBBBBBBBBBB";
  const DEVICE_C = "deviceCCCCCCCCCCCCCC";

  it("reports unknown and malformed codes as not genuine", async () => {
    expect((await scan("garbage", DEVICE_A).expect(200)).body.status).toBe("invalid");
    expect((await scan(`AAAAAAAA.${"a".repeat(16)}.${"b".repeat(86)}`, DEVICE_A)).body.status).toBe("invalid");
  });

  it("flags forged signatures and alerts the brand", async () => {
    const { brand, batch } = await setupBrand();
    const [code] = await codesFor(brand.id, batch.id);
    const p = parseCode(code!)!;
    const forged = `${p.kid}.${"Z".repeat(16)}.${p.signature}`;
    expect((await scan(forged, DEVICE_A, "Delhi")).body.status).toBe("invalid");
    const alerts = (await api.get(`/api/brands/${brand.id}/alerts`).set(as(ALICE))).body.alerts;
    expect(alerts.map((a: { type: string }) => a.type)).toEqual(["forged_code"]);
  });

  it("shows product details on first scan without login", async () => {
    const { brand, batch } = await setupBrand();
    const [code] = await codesFor(brand.id, batch.id);
    const res = await scan(code!, DEVICE_A, "Mumbai").expect(200);
    expect(res.body.status).toBe("first_scan");
    expect(res.body.product.name).toBe("Whey Protein 1kg");
    expect(res.body.product.attributes).toEqual({ Flavour: "Chocolate" });
    expect(res.body.brand.name).toBe("Acme Nutrition");
    expect(res.body.canClaim).toBe(true);
    expect(res.body.previousScans).toEqual([]);
    // No internal identifiers leak to the public page.
    expect(JSON.stringify(res.body)).not.toMatch(/deviceHash|ipHash|brandId/);
  });

  it("doesn't count the same phone rescanning within minutes", async () => {
    const { brand, batch } = await setupBrand();
    const [code] = await codesFor(brand.id, batch.id);
    await scan(code!, DEVICE_A, "Mumbai");
    const again = (await scan(code!, DEVICE_A, "Mumbai")).body;
    expect(again.status).toBe("first_scan");
    expect(again.unit.scanCount).toBe(1);
  });

  it("lets the first buyer claim, then warns anyone else with city and time", async () => {
    const { brand, batch } = await setupBrand();
    const [code] = await codesFor(brand.id, batch.id);
    await scan(code!, DEVICE_A, "Mumbai");
    const claim = await api.post("/api/public/claims").set("x-test-city", "Mumbai").send({ code, deviceId: DEVICE_A }).expect(201);
    expect(claim.body.claim.city).toBe("Mumbai, IN");

    await api.post("/api/public/claims").send({ code, deviceId: DEVICE_B }).expect(409);

    expect((await scan(code!, DEVICE_A, "Mumbai")).body.status).toBe("claimed_by_you");

    const other = (await scan(code!, DEVICE_B, "Delhi")).body;
    expect(other.status).toBe("already_claimed");
    expect(other.claim.city).toBe("Mumbai, IN");
    expect(other.previousScans[0].city).toBe("Mumbai");
    expect(other.previousScans[0].at).toBeTruthy();
    expect(other.canClaim).toBe(false);

    const alerts = (await api.get(`/api/brands/${brand.id}/alerts`).set(as(ALICE))).body.alerts;
    expect(alerts).toHaveLength(1);
    expect(alerts[0].type).toBe("post_claim_scan");
    expect(alerts[0].cities).toEqual(expect.arrayContaining(["Mumbai, IN", "Delhi, IN"]));
  });

  it("warns when one code shows up in several cities", async () => {
    const { brand, batch } = await setupBrand();
    const [code] = await codesFor(brand.id, batch.id);
    await scan(code!, DEVICE_A, "Mumbai");
    const second = (await scan(code!, DEVICE_B, "Kolkata")).body;
    expect(second.status).toBe("suspicious");
    await scan(code!, DEVICE_C, "Chennai");
    const alerts = (await api.get(`/api/brands/${brand.id}/alerts`).set(as(ALICE))).body.alerts;
    expect(alerts).toHaveLength(1); // one alert per unit, updated with new cities
    expect(alerts[0].type).toBe("multi_city");
    expect(alerts[0].cities).toHaveLength(3);

    await api.patch(`/api/brands/${brand.id}/alerts/${alerts[0].id}`).set(as(ALICE)).send({ status: "acknowledged" }).expect(200);
    expect((await api.get(`/api/brands/${brand.id}/alerts`).set(as(ALICE))).body.alerts).toHaveLength(0);
  });

  it("tells shoppers when a batch is recalled", async () => {
    const { brand, batch } = await setupBrand();
    const [code] = await codesFor(brand.id, batch.id);
    await api.post(`/api/brands/${brand.id}/batches/${batch.id}/recall`).set(as(ALICE)).send({ recalled: true }).expect(200);
    const res = (await scan(code!, DEVICE_A)).body;
    expect(res.status).toBe("recalled");
    expect(res.canClaim).toBe(false);
  });
});

describe("optional phone capture", () => {
  it("only collects a phone when the brand enabled it and the shopper consented", async () => {
    const { brand, batch } = await setupBrand();
    const [c1, c2] = await codesFor(brand.id, batch.id);
    const deviceId = "deviceAAAAAAAAAAAAAA";

    await api.post("/api/public/claims").send({ code: c1, deviceId, phone: "+919876543210", consent: true }).expect(400);

    await api.patch(`/api/brands/${brand.id}`).set(as(ALICE)).send({ phoneCapture: true }).expect(200);
    await api.post("/api/public/claims").send({ code: c1, deviceId, phone: "+919876543210" }).expect(400);
    await api.post("/api/public/claims").send({ code: c1, deviceId, phone: "+91 98765 43210", consent: true }).expect(201);
    await api.post("/api/public/claims").send({ code: c2, deviceId }).expect(201);

    const customers = (await api.get(`/api/brands/${brand.id}/customers`).set(as(ALICE))).body.claims;
    expect(customers).toHaveLength(2);
    expect(customers.map((c: { phone: string | null }) => c.phone)).toContain("•••• 3210");
    expect(JSON.stringify(customers)).not.toContain("9876543210");

    const csv = (await api.get(`/api/brands/${brand.id}/customers/export.csv`).set(as(ALICE)).expect(200)).text;
    expect(csv).toContain("'+919876543210"); // decrypted, with the CSV formula guard
  });
});

describe("brand support contact", () => {
  it("is validated, saved, and shown to shoppers on the scan page", async () => {
    const { brand, batch } = await setupBrand();
    const [code] = await codesFor(brand.id, batch.id);
    await api.patch(`/api/brands/${brand.id}`).set(as(ALICE)).send({ supportEmail: "not-an-email" }).expect(400);
    await api.patch(`/api/brands/${brand.id}`).set(as(ALICE)).send({ supportPhone: "call me" }).expect(400);
    await api.patch(`/api/brands/${brand.id}`).set(as(BOB)).send({ supportEmail: "care@acme.example" }).expect(404);
    await api
      .patch(`/api/brands/${brand.id}`)
      .set(as(ALICE))
      .send({ supportEmail: "care@acme.example", supportPhone: "+91 80 4000 1234" })
      .expect(200);

    const scan = (await api.post("/api/public/scans").send({ code, deviceId: "deviceAAAAAAAAAAAAAA" }).expect(200)).body;
    expect(scan.brand.support).toEqual({ email: "care@acme.example", phone: "+91 80 4000 1234" });

    await api.patch(`/api/brands/${brand.id}`).set(as(ALICE)).send({ supportEmail: "" }).expect(200);
    const again = (await api.post("/api/public/scans").send({ code, deviceId: "deviceAAAAAAAAAAAAAA" }).expect(200)).body;
    expect(again.brand.support.email).toBeNull();
  });
});

describe("dashboard", () => {
  it("summarises scans by city and hotspots", async () => {
    const { brand, batch } = await setupBrand();
    const codes = await codesFor(brand.id, batch.id);
    await api.post("/api/public/scans").set({ "x-test-city": "Pune", "x-test-lat": "18.52", "x-test-lng": "73.87" }).send({ code: codes[0], deviceId: "deviceAAAAAAAAAAAAAA" });
    await api.post("/api/public/scans").set({ "x-test-city": "Pune", "x-test-lat": "18.53", "x-test-lng": "73.86" }).send({ code: codes[1], deviceId: "deviceBBBBBBBBBBBBBB" });
    await api.post("/api/public/scans").set({ "x-test-city": "Goa" }).send({ code: codes[0], deviceId: "deviceCCCCCCCCCCCCCC" });

    const d = (await api.get(`/api/brands/${brand.id}/dashboard?days=7`).set(as(ALICE)).expect(200)).body;
    expect(d.totals).toMatchObject({ products: 1, scansAllTime: 3, units: 5, batches: 1, scans: 3, warnings: 1, openAlerts: 1 });
    expect(d.byCity[0]).toMatchObject({ city: "Pune", scans: 2, warnings: 0 });
    expect(d.byCity.find((c: { city: string }) => c.city === "Goa").warnings).toBe(1);
    expect(d.hotspots).toEqual([{ lat: 18.5, lng: 73.9, scans: 2, warnings: 0, city: "Pune" }]);
    expect(d.byDay).toHaveLength(1);
  });
});
