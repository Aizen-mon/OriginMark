import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ALICE, BOB, closeTestDb, connectTestDb, makeApp, resetDb } from "./helpers.js";
import { parseCsv } from "../src/lib/csv.js";
import { combine, haversineKm, inMarket, levelFor, ruleSignals, type RiskFeatures } from "../src/modules/risk/model.js";

const api = makeApp();
const as = (user: string) => ({ "x-test-user": user });
const PUNE = { "x-test-city": "Pune", "x-test-lat": "18.52", "x-test-lng": "73.86" };
const DELHI = { "x-test-city": "Delhi", "x-test-lat": "28.61", "x-test-lng": "77.21" };
const DUBAI = { "x-test-city": "Dubai", "x-test-country": "AE", "x-test-lat": "25.2", "x-test-lng": "55.27" };

const base: RiskFeatures = {
  priorScans: 1,
  priorDevices: 1,
  cities: 1,
  cityThreshold: 2,
  claimedByOther: false,
  kmFromPrevious: null,
  hoursSincePrevious: null,
  devices24h: 1,
  outsideMarket: null,
  deviceUnits10m: 1,
  ipForged24h: 0,
  daysSinceMfg: null,
};

describe("risk rules", () => {
  it("scores a normal scan as low with no reasons", () => {
    expect(ruleSignals(base)).toEqual([]);
    expect(combine([])).toBe(0);
  });

  it("explains impossible travel and treats it as high risk", () => {
    const s = ruleSignals({ ...base, kmFromPrevious: 1150, hoursSincePrevious: 0.5 }, { where: "Delhi, IN", previousWhere: "Pune, IN" });
    expect(s.map((x) => x.id)).toEqual(["impossible_travel"]);
    expect(s[0]!.reason).toBe(
      "Impossible travel: 1,150 km from the previous scan in Pune, IN, 30 minutes later. No one can move a pack that fast, so there are likely two copies.",
    );
    expect(levelFor(combine(s))).toBe("high");
    // A long train ride is only "fast", and a short hop isn't travel at all.
    expect(ruleSignals({ ...base, kmFromPrevious: 1150, hoursSincePrevious: 6 }).map((x) => x.id)).toEqual(["fast_travel"]);
    expect(ruleSignals({ ...base, kmFromPrevious: 40, hoursSincePrevious: 0.01 })).toEqual([]);
  });

  it("adds up independent signals without passing 100", () => {
    const s = ruleSignals({ ...base, claimedByOther: true, cities: 4, devices24h: 6, outsideMarket: true, ipForged24h: 5 });
    expect(s).toHaveLength(5);
    const score = combine(s);
    expect(score).toBeGreaterThan(90);
    expect(score).toBeLessThanOrEqual(100);
  });

  it("matches markets by country code, region or city", () => {
    expect(inMarket([], { country: "IN" })).toBeNull();
    expect(inMarket(["IN"], {})).toBeNull();
    expect(inMarket(["in"], { country: "IN", city: "Pune" })).toBe(true);
    expect(inMarket(["Maharashtra"], { country: "IN", region: "Maharashtra" })).toBe(true);
    expect(inMarket(["IN-MH"], { country: "IN", region: "MH" })).toBe(true);
    expect(inMarket(["IN"], { country: "AE", city: "Dubai" })).toBe(false);
    expect(Math.round(haversineKm({ lat: 18.52, lng: 73.86 }, { lat: 28.61, lng: 77.21 }))).toBeGreaterThan(1100);
  });
});

beforeAll(() => connectTestDb("risk_test"));
afterAll(() => closeTestDb());
beforeEach(() => resetDb());

async function setup(markets?: string[]) {
  const brand = (await api.post("/api/brands").set(as(ALICE)).send({ name: "Acme" }).expect(201)).body.brand;
  const product = (await api.post(`/api/brands/${brand.id}/products`).set(as(ALICE)).send({ name: "Whey", sku: "W1" }).expect(201)).body.product;
  const batch = (
    await api
      .post(`/api/brands/${brand.id}/batches`)
      .set(as(ALICE))
      .send({ productId: product.id, batchNumber: "B-1", quantity: 4, ...(markets ? { markets } : {}) })
      .expect(201)
  ).body.batch;
  const csv = (await api.get(`/api/brands/${brand.id}/batches/${batch.id}/codes.csv`).set(as(ALICE))).text;
  return { brand, batch, codes: parseCsv(csv).slice(1).map((r) => r[2]!) };
}
const scan = (code: string, device: string, headers: Record<string, string>) =>
  api.post("/api/public/scans").set(headers).send({ code, deviceId: device }).expect(200);

describe("risk on live scans", () => {
  it("flags impossible travel even below the city threshold, with reasons on the alert", async () => {
    const { brand, codes } = await setup();
    await api.patch(`/api/brands/${brand.id}`).set(as(ALICE)).send({ cityAlertThreshold: 5 }).expect(200);
    expect((await scan(codes[0]!, "deviceAAAAAAAAAAAAAA", PUNE)).body.status).toBe("first_scan");
    // The same code in Delhi seconds later: two physical copies.
    expect((await scan(codes[0]!, "deviceBBBBBBBBBBBBBB", DELHI)).body.status).toBe("suspicious");

    const alerts = (await api.get(`/api/brands/${brand.id}/alerts`).set(as(ALICE))).body.alerts;
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ type: "high_risk", resolution: null });
    expect(alerts[0].riskScore).toBeGreaterThanOrEqual(60);
    expect(alerts[0].message).toMatch(/Impossible travel: 1,1\d\d km from the previous scan in Pune, IN/);

    // Risk is never shown to shoppers.
    const pub = (await scan(codes[0]!, "deviceCCCCCCCCCCCCCC", DELHI)).body;
    expect(JSON.stringify(pub)).not.toMatch(/risk|Impossible/i);

    const batches = (await api.get(`/api/brands/${brand.id}/batches`).set(as(ALICE))).body.batches;
    expect(batches[0]).toMatchObject({ unitsHighRisk: 1 });
    expect(batches[0].maxRisk).toBeGreaterThanOrEqual(60);
  });

  it("scores scans outside the batch's markets, and markets can be edited", async () => {
    const { brand, batch, codes } = await setup(["IN"]);
    expect(batch.markets).toEqual(["IN"]);
    await scan(codes[0]!, "deviceAAAAAAAAAAAAAA", DUBAI);
    await scan(codes[1]!, "deviceBBBBBBBBBBBBBB", PUNE);
    const summary = (await api.get(`/api/brands/${brand.id}/risk/summary`).set(as(ALICE)).expect(200)).body;
    expect(summary.levels).toEqual({ low: 1, medium: 1, high: 0 });
    expect(summary.signals).toEqual([{ id: "outside_market", label: "Outside the batch's markets", scans: 1 }]);
    expect(summary.batches[0]).toMatchObject({ batchNumber: "B-1", medium: 1 });

    await api.put(`/api/brands/${brand.id}/batches/${batch.id}/markets`).set(as(ALICE)).send({ markets: ["IN", "AE"] }).expect(200);
    await api.put(`/api/brands/${brand.id}/batches/${batch.id}/markets`).set(as(ALICE)).send({ markets: ["<b>"] }).expect(400);
    await api.put(`/api/brands/${brand.id}/batches/${batch.id}/markets`).set(as(BOB)).send({ markets: ["IN"] }).expect(404);
  });

  it("records the brand's verdict and exports labelled training rows to owners only", async () => {
    const { brand, codes } = await setup();
    await scan(codes[0]!, "deviceAAAAAAAAAAAAAA", PUNE);
    await scan(codes[0]!, "deviceBBBBBBBBBBBBBB", DELHI);
    const alert = (await api.get(`/api/brands/${brand.id}/alerts`).set(as(ALICE))).body.alerts[0];
    const done = (await api.patch(`/api/brands/${brand.id}/alerts/${alert.id}`).set(as(ALICE)).send({ resolution: "confirmed_fake" }).expect(200)).body;
    expect(done).toEqual({ ok: true, status: "acknowledged", resolution: "confirmed_fake" });
    await api.patch(`/api/brands/${brand.id}/alerts/${alert.id}`).set(as(ALICE)).send({}).expect(400);

    const csv = parseCsv((await api.get(`/api/brands/${brand.id}/risk/training.csv`).set(as(ALICE)).expect(200)).text);
    const header = csv[0]!;
    expect(header).toContain("kmFromPrevious");
    expect(header.at(-1)).toBe("label");
    const rows = csv.slice(1);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.at(-1) === "1")).toBe(true);
    expect(rows[0]![header.indexOf("kmFromPrevious")]).toMatch(/^1\d{3}$/);
    // No device or network hashes, only counts.
    expect(csv.flat().join(" ")).not.toMatch(/[A-Za-z0-9_-]{40,}/);
  });
});
