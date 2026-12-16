import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ALICE, BOB, closeTestDb, connectTestDb, makeApp, resetDb } from "./helpers.js";
import { parseCsv } from "../src/lib/csv.js";
import { addMonths, effectiveReward } from "../src/modules/rewards/rewards.js";

const api = makeApp();
const as = (user: string) => ({ "x-test-user": user });
const DEVICE_A = "deviceAAAAAAAAAAAAAA";
const DEVICE_B = "deviceBBBBBBBBBBBBBB";
const REWARD = {
  warrantyMonths: 12,
  loyaltyPoints: 50,
  certificateUrl: "https://lab.example.com/reports/wpi-2612.pdf",
  certificateLabel: "Heavy-metal lab report",
};

async function setup(reward: Record<string, unknown> = REWARD, user = ALICE) {
  const brand = (await api.post("/api/brands").set(as(user)).send({ name: "Acme Nutrition" }).expect(201)).body.brand;
  const product = (
    await api.post(`/api/brands/${brand.id}/products`).set(as(user)).send({ name: "Whey 1kg", sku: "WHEY-1KG", reward }).expect(201)
  ).body.product;
  const batch = (
    await api.post(`/api/brands/${brand.id}/batches`).set(as(user)).send({ productId: product.id, batchNumber: "B-1", quantity: 4 }).expect(201)
  ).body.batch;
  const csv = (await api.get(`/api/brands/${brand.id}/batches/${batch.id}/codes.csv`).set(as(user))).text;
  const codes = parseCsv(csv).slice(1).map((r) => r[2]!);
  return { brand, product, batch, codes };
}

const scan = (code: string, deviceId: string) => api.post("/api/public/scans").send({ code, deviceId });
const claim = (body: Record<string, unknown>) => api.post("/api/public/claims").send(body);

beforeAll(() => connectTestDb("rewards_test"));
afterAll(() => closeTestDb());
beforeEach(() => resetDb());

describe("reward helpers", () => {
  it("adds months without overflowing short months", () => {
    expect(addMonths(new Date("2026-01-31T10:00:00Z"), 1).toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(addMonths(new Date("2026-12-16T00:00:00Z"), 12).toISOString()).toBe("2027-12-16T00:00:00.000Z");
  });
  it("lets a batch override replace the product reward", () => {
    expect(effectiveReward({ reward: { loyaltyPoints: 10 } }, { rewardOverride: null }).loyaltyPoints).toBe(10);
    expect(effectiveReward({ reward: { loyaltyPoints: 10 } }, { rewardOverride: { warrantyMonths: 6 } })).toEqual({
      warrantyMonths: 6,
      loyaltyPoints: 0,
      certificateUrl: "",
      certificateLabel: "",
    });
  });
});

describe("reward configuration", () => {
  it("stores the reward on the product and validates it", async () => {
    const { brand, product } = await setup();
    expect(product.reward).toEqual(REWARD);
    await api
      .put(`/api/brands/${brand.id}/products/${product.id}`)
      .set(as(ALICE))
      .send({ name: "Whey 1kg", sku: "WHEY-1KG", reward: { ...REWARD, certificateUrl: "http://insecure.example.com" } })
      .expect(400);
    await api
      .put(`/api/brands/${brand.id}/products/${product.id}`)
      .set(as(ALICE))
      .send({ name: "Whey 1kg", sku: "WHEY-1KG", reward: { ...REWARD, warrantyMonths: 500 } })
      .expect(400);
  });

  it("sets and clears a batch override, scoped to the brand", async () => {
    const { brand, batch } = await setup();
    const res = await api
      .put(`/api/brands/${brand.id}/batches/${batch.id}/reward`)
      .set(as(ALICE))
      .send({ rewardOverride: { warrantyMonths: 24, loyaltyPoints: 0, certificateUrl: "", certificateLabel: "" } })
      .expect(200);
    expect(res.body.batch.rewardOverride.warrantyMonths).toBe(24);
    await api.put(`/api/brands/${brand.id}/batches/${batch.id}/reward`).set(as(BOB)).send({ rewardOverride: null }).expect(404);
    const cleared = await api.put(`/api/brands/${brand.id}/batches/${batch.id}/reward`).set(as(ALICE)).send({ rewardOverride: null }).expect(200);
    expect(cleared.body.batch.rewardOverride).toBeNull();
  });
});

describe("claiming rewards", () => {
  it("shows the offer before claim without revealing the certificate link", async () => {
    const { codes } = await setup();
    const res = (await scan(codes[0]!, DEVICE_A)).body;
    expect(res.rewards.offer).toEqual({ warrantyMonths: 12, loyaltyPoints: 50, certificate: { label: "Heavy-metal lab report" } });
    expect(res.rewards.mine).toBeNull();
    expect(res.brand.phoneCapture).toBe(true); // warranty/points need a phone even if phone capture is off
    expect(JSON.stringify(res)).not.toContain("lab.example.com");
  });

  it("grants warranty, points and certificate when claiming with a phone", async () => {
    const { codes } = await setup();
    const res = (await claim({ code: codes[0], deviceId: DEVICE_A, phone: "+91 98765 43210", consent: true }).expect(201)).body.claim;
    expect(res.rewards.registered).toBe(true);
    expect(res.rewards.points).toBe(50);
    expect(res.rewards.totalPoints).toBe(50);
    expect(res.rewards.certificate).toEqual({ url: REWARD.certificateUrl, label: REWARD.certificateLabel });
    const until = new Date(res.rewards.warrantyUntil).getTime();
    const expected = addMonths(new Date(res.claimedAt), 12).getTime();
    expect(until).toBe(expected);

    // The claimer sees their perks when they scan again; nobody else does.
    const mine = (await scan(codes[0]!, DEVICE_A)).body;
    expect(mine.rewards.mine.certificate.url).toBe(REWARD.certificateUrl);
    const other = (await scan(codes[0]!, DEVICE_B)).body;
    expect(other.rewards.mine).toBeNull();
    expect(JSON.stringify(other)).not.toContain("lab.example.com");
  });

  it("adds up loyalty points for the same phone across claims", async () => {
    const { brand, codes } = await setup();
    await claim({ code: codes[0], deviceId: DEVICE_A, phone: "+919876543210", consent: true }).expect(201);
    const second = (await claim({ code: codes[1], deviceId: DEVICE_B, phone: "+91 98765-43210", consent: true }).expect(201)).body.claim;
    expect(second.rewards.totalPoints).toBe(100);

    const data = (await api.get(`/api/brands/${brand.id}/customers`).set(as(ALICE)).expect(200)).body;
    expect(data.members).toHaveLength(1);
    expect(data.members[0]).toMatchObject({ phone: "•••• 3210", points: 100, claims: 2 });
    expect(data.summary).toMatchObject({ claims: 2, registered: 2, members: 1, pointsIssued: 100, warranties: 2, certificates: 2 });
    expect(JSON.stringify(data)).not.toContain("9876543210");
  });

  it("gives the certificate but not warranty or points without a phone, and lets the claimer register later", async () => {
    const { codes } = await setup();
    const anon = (await claim({ code: codes[0], deviceId: DEVICE_A }).expect(201)).body.claim;
    expect(anon.rewards).toMatchObject({ registered: false, points: 0, warrantyUntil: null });
    expect(anon.rewards.certificate.url).toBe(REWARD.certificateUrl);

    const register = (body: Record<string, unknown>) => api.post("/api/public/claims/register").send({ code: codes[0], ...body });
    await register({ deviceId: DEVICE_B, phone: "+919876543210", consent: true }).expect(403);
    await register({ deviceId: DEVICE_A, phone: "+919876543210" }).expect(400);
    const reg = (await register({ deviceId: DEVICE_A, phone: "+919876543210", consent: true }).expect(200)).body.rewards;
    expect(reg).toMatchObject({ registered: true, points: 50, totalPoints: 50, phoneLast4: "3210" });
    expect(reg.warrantyUntil).toBeTruthy();
    await register({ deviceId: DEVICE_A, phone: "+919876543210", consent: true }).expect(409);
  });

  it("uses the batch override instead of the product reward", async () => {
    const { brand, batch, codes } = await setup();
    await api
      .put(`/api/brands/${brand.id}/batches/${batch.id}/reward`)
      .set(as(ALICE))
      .send({ rewardOverride: { warrantyMonths: 0, loyaltyPoints: 200, certificateUrl: "", certificateLabel: "" } })
      .expect(200);
    const res = (await claim({ code: codes[0], deviceId: DEVICE_A, phone: "+919876543210", consent: true }).expect(201)).body.claim;
    expect(res.rewards).toMatchObject({ points: 200, warrantyUntil: null, certificate: null });
  });

  it("keeps phone collection off when there are no person-bound perks and capture is disabled", async () => {
    const { codes } = await setup({ certificateUrl: "https://lab.example.com/r.pdf" });
    const res = (await scan(codes[0]!, DEVICE_A)).body;
    expect(res.brand.phoneCapture).toBe(false);
    await claim({ code: codes[0], deviceId: DEVICE_A, phone: "+919876543210", consent: true }).expect(400);
  });

  it("exports registered customers with their rewards for owners only", async () => {
    const { brand, codes } = await setup();
    await claim({ code: codes[0], deviceId: DEVICE_A, phone: "+919876543210", consent: true }).expect(201);
    const rows = parseCsv((await api.get(`/api/brands/${brand.id}/customers/export.csv`).set(as(ALICE)).expect(200)).text);
    expect(rows[0]).toEqual(["phone", "total_points", "product", "city", "claimed_at", "warranty_until", "points_for_claim", "consent_at"]);
    expect(rows[1]![0]).toBe("'+919876543210");
    expect(rows[1]![1]).toBe("50");
    expect(rows[1]![5]).not.toBe("");
  });
});
