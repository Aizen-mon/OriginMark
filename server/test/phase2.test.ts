import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ALICE, BOB, CAROL, closeTestDb, connectTestDb, makeApp, outbox, resetDb, testEmails } from "./helpers.js";
import { parseCsv } from "../src/lib/csv.js";
import { OtpChallenge } from "../src/db/models.js";

const api = makeApp(undefined, { otp: true });
const as = (user: string) => ({ "x-test-user": user });
const DEVICE_A = "deviceAAAAAAAAAAAAAA";
const DEVICE_B = "deviceBBBBBBBBBBBBBB";
const PHONE = "+91 98765 43210";
const REWARD = { warrantyMonths: 12, loyaltyPoints: 50, certificateUrl: "", certificateLabel: "" };

async function setup(quantity = 4) {
  const brand = (await api.post("/api/brands").set(as(ALICE)).send({ name: "Acme Nutrition" }).expect(201)).body.brand;
  const product = (
    await api.post(`/api/brands/${brand.id}/products`).set(as(ALICE)).send({ name: "Whey 1kg", sku: "WHEY-1KG", reward: REWARD }).expect(201)
  ).body.product;
  const batch = (
    await api.post(`/api/brands/${brand.id}/batches`).set(as(ALICE)).send({ productId: product.id, batchNumber: "B-1", quantity }).expect(201)
  ).body.batch;
  return { brand, product, batch, codes: await codesOf(brand.id, batch.id) };
}

async function codesOf(brandId: string, batchId: string) {
  const csv = (await api.get(`/api/brands/${brandId}/batches/${batchId}/codes.csv`).set(as(ALICE))).text;
  return parseCsv(csv).slice(1).map((r) => r[2]!);
}

const claim = (body: Record<string, unknown>) => api.post("/api/public/claims").send(body);
const verify = (body: Record<string, unknown>) => api.post("/api/public/claims/verify").send(body);
const lastCode = () => outbox.sms.at(-1)!.code;

beforeAll(() => connectTestDb("phase2_test"));
afterAll(() => closeTestDb());
beforeEach(async () => {
  await resetDb();
  outbox.clear();
  testEmails.clear();
});

describe("phone verification before rewards", () => {
  it("claims the pack at once but grants rewards only after the texted code", async () => {
    const { brand, codes } = await setup();
    const res = (await claim({ code: codes[0], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(201)).body.claim;
    expect(res.rewards).toMatchObject({ registered: false, points: 0, warrantyUntil: null });
    expect(res.verification).toMatchObject({ phoneLast4: "3210", resendAfterSeconds: 30 });
    expect(res.verification.devCode).toBeUndefined();
    expect(outbox.sms).toEqual([{ to: "+919876543210", code: expect.stringMatching(/^\d{6}$/) }]);

    // Nothing stored in the clear.
    const stored = await OtpChallenge.findOne().lean();
    expect(JSON.stringify(stored)).not.toContain(lastCode());
    expect(JSON.stringify(stored)).not.toContain("9876543210");

    // Someone else, or the wrong code, gets nothing.
    await verify({ code: codes[0], deviceId: DEVICE_B, challengeId: res.verification.challengeId, otp: lastCode() }).expect(403);
    const wrong = lastCode() === "000000" ? "111111" : "000000";
    const bad = await verify({ code: codes[0], deviceId: DEVICE_A, challengeId: res.verification.challengeId, otp: wrong }).expect(400);
    expect(bad.body.error.message).toMatch(/4 tries left/);

    const ok = (await verify({ code: codes[0], deviceId: DEVICE_A, challengeId: res.verification.challengeId, otp: lastCode() }).expect(200)).body;
    expect(ok.rewards).toMatchObject({ registered: true, points: 50, totalPoints: 50, phoneLast4: "3210" });
    expect(ok.rewards.warrantyUntil).toBeTruthy();

    // Single use.
    await verify({ code: codes[0], deviceId: DEVICE_A, challengeId: res.verification.challengeId, otp: lastCode() }).expect(400);
    const customers = (await api.get(`/api/brands/${brand.id}/customers`).set(as(ALICE))).body;
    expect(customers.summary).toMatchObject({ members: 1, pointsIssued: 50 });
  });

  it("verifies a phone added after claiming, with resend limits", async () => {
    const { codes } = await setup();
    await claim({ code: codes[0], deviceId: DEVICE_A }).expect(201);
    const reg = (await api.post("/api/public/claims/register").send({ code: codes[0], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(200)).body;
    expect(reg.verification.challengeId).toBeTruthy();
    expect(reg.rewards).toBeUndefined();

    const again = await api.post("/api/public/claims/register").send({ code: codes[0], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(429);
    expect(again.body.error.message).toMatch(/wait \d+ seconds/);

    // Pretend 31 seconds passed; a resend replaces the old code.
    await OtpChallenge.updateMany({}, { $set: { lastSentAt: new Date(Date.now() - 31_000) } });
    const second = (await api.post("/api/public/claims/register").send({ code: codes[0], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(200)).body;
    await verify({ code: codes[0], deviceId: DEVICE_A, challengeId: reg.verification.challengeId, otp: outbox.sms[0]!.code }).expect(400);
    await verify({ code: codes[0], deviceId: DEVICE_A, challengeId: second.verification.challengeId, otp: lastCode() }).expect(200);
    await api.post("/api/public/claims/register").send({ code: codes[0], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(409);
  });

  it("locks a code after five wrong tries and expires it after ten minutes", async () => {
    const { codes } = await setup();
    const v = (await claim({ code: codes[0], deviceId: DEVICE_A, phone: PHONE, consent: true })).body.claim.verification;
    const wrong = lastCode() === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await verify({ code: codes[0], deviceId: DEVICE_A, challengeId: v.challengeId, otp: wrong }).expect(400);
    await verify({ code: codes[0], deviceId: DEVICE_A, challengeId: v.challengeId, otp: lastCode() }).expect(429);

    const v2 = (await claim({ code: codes[1], deviceId: DEVICE_A, phone: PHONE, consent: true })).body.claim.verification;
    await OtpChallenge.updateOne({ _id: v2.challengeId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await verify({ code: codes[1], deviceId: DEVICE_A, challengeId: v2.challengeId, otp: lastCode() }).expect(400);
    expect(expired.body.error.message).toMatch(/expired/);
  });

  it("caps texts per phone number per hour", async () => {
    const { codes } = await setup(7);
    for (let i = 0; i < 5; i++) {
      const c = (await claim({ code: codes[i], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(201)).body.claim;
      expect(c.verification.challengeId).toBeTruthy();
    }
    // The 6th pack is still claimed; only the text is refused, with a reason.
    const sixth = (await claim({ code: codes[5], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(201)).body.claim;
    expect(sixth.verification.error).toMatch(/Too many codes/);
    expect(outbox.sms).toHaveLength(5);
  });

  it("keeps the claim and reports a clear error when the SMS provider fails", async () => {
    const { codes } = await setup();
    outbox.failSms = true;
    const c = (await claim({ code: codes[0], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(201)).body.claim;
    expect(c.verification.error).toMatch(/couldn't send a text/);
    expect(await OtpChallenge.countDocuments()).toBe(0);
    outbox.failSms = false;
    const reg = await api.post("/api/public/claims/register").send({ code: codes[0], deviceId: DEVICE_A, phone: PHONE, consent: true }).expect(200);
    expect(reg.body.verification.challengeId).toBeTruthy();
  });
});

describe("teammate invites", () => {
  it("emails a link that only the invited address can accept, once", async () => {
    const { brand } = await setup();
    const created = (await api.post(`/api/brands/${brand.id}/invites`).set(as(ALICE)).send({ email: "Bob@Example.com", role: "admin" }).expect(201)).body;
    expect(created.invite).toMatchObject({ email: "bob@example.com", role: "admin", emailed: true });
    expect(outbox.email).toHaveLength(1);
    expect(outbox.email[0]!.to).toBe("bob@example.com");
    expect(outbox.email[0]!.text).toContain(created.link);
    const token = created.link.split("/").pop();

    // Non-owners can't invite or list.
    await api.post(`/api/brands/${brand.id}/invites`).set(as(BOB)).send({ email: "x@example.com", role: "viewer" }).expect(404);

    const preview = (await api.get(`/api/invites/${token}`).set(as(CAROL)).expect(200)).body.invite;
    expect(preview).toMatchObject({ brandName: "Acme Nutrition", role: "admin", email: "bo•@example.com", expired: false });

    testEmails.set(CAROL, ["carol@example.com"]);
    const wrongUser = await api.post(`/api/invites/${token}/accept`).set(as(CAROL)).expect(403);
    expect(wrongUser.body.error.message).toMatch(/bo•@example.com/);

    testEmails.set(BOB, ["bob@example.com"]);
    const ok = (await api.post(`/api/invites/${token}/accept`).set(as(BOB)).expect(201)).body;
    expect(ok.brand.id).toBe(brand.id);
    const members = (await api.get(`/api/brands/${brand.id}/members`).set(as(BOB)).expect(200)).body.members;
    expect(members.map((m: { userId: string; role: string }) => [m.userId, m.role])).toContainEqual([BOB, "admin"]);

    testEmails.set(CAROL, ["bob@example.com"]);
    await api.post(`/api/invites/${token}/accept`).set(as(CAROL)).expect(409);
    expect((await api.get(`/api/brands/${brand.id}/invites`).set(as(ALICE))).body.invites).toHaveLength(0);
  });

  it("can be revoked, replaced and expires", async () => {
    const { brand } = await setup();
    testEmails.set(BOB, ["bob@example.com"]);
    const first = (await api.post(`/api/brands/${brand.id}/invites`).set(as(ALICE)).send({ email: "bob@example.com", role: "viewer" })).body;
    const second = (await api.post(`/api/brands/${brand.id}/invites`).set(as(ALICE)).send({ email: "bob@example.com", role: "viewer" })).body;
    await api.post(`/api/invites/${first.link.split("/").pop()}/accept`).set(as(BOB)).expect(404);

    await api.delete(`/api/brands/${brand.id}/invites/${second.invite.id}`).set(as(ALICE)).expect(200);
    await api.post(`/api/invites/${second.link.split("/").pop()}/accept`).set(as(BOB)).expect(404);
    await api.get(`/api/invites/not-a-token`).set(as(BOB)).expect(404);
  });
});

describe("signing key rotation", () => {
  it("signs new batches with the new key while old codes keep working, and revoking kills old codes", async () => {
    const { brand, product, codes: oldCodes } = await setup();
    const before = (await api.get(`/api/brands/${brand.id}/keys`).set(as(ALICE))).body.keys;
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ status: "active", unitsSigned: 4 });

    await api.post(`/api/brands/${brand.id}/keys/rotate`).set(as(BOB)).expect(404);
    const rotated = (await api.post(`/api/brands/${brand.id}/keys/rotate`).set(as(ALICE)).expect(201)).body.key;
    expect(rotated.kid).not.toBe(before[0].kid);

    const batch2 = (
      await api.post(`/api/brands/${brand.id}/batches`).set(as(ALICE)).send({ productId: product.id, batchNumber: "B-2", quantity: 2 }).expect(201)
    ).body.batch;
    const newCodes = await codesOf(brand.id, batch2.id);
    expect(newCodes[0]!.startsWith(`${rotated.kid}.`)).toBe(true);

    const scan = (code: string) => api.post("/api/public/scans").send({ code, deviceId: DEVICE_A }).expect(200);
    expect((await scan(oldCodes[0]!)).body.status).toBe("first_scan");
    expect((await scan(newCodes[0]!)).body.status).toBe("first_scan");

    const keys = (await api.get(`/api/brands/${brand.id}/keys`).set(as(ALICE))).body.keys;
    expect(keys.map((k: { status: string }) => k.status).sort()).toEqual(["active", "retired"]);

    await api.post(`/api/brands/${brand.id}/keys/${rotated.kid}/revoke`).set(as(ALICE)).send({ confirm: rotated.kid }).expect(400);
    await api.post(`/api/brands/${brand.id}/keys/${before[0].kid}/revoke`).set(as(ALICE)).send({ confirm: "nope" }).expect(400);
    await api.post(`/api/brands/${brand.id}/keys/${before[0].kid}/revoke`).set(as(ALICE)).send({ confirm: before[0].kid }).expect(200);

    const dead = (await scan(oldCodes[1]!)).body;
    expect(dead).toEqual({ status: "invalid", reason: "revoked_key" });
    expect((await scan(newCodes[1]!)).body.status).toBe("first_scan");
  });
});
