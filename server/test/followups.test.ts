import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { ALICE, BOB, closeTestDb, connectTestDb, makeApp, outbox, resetDb, testEnv, testMessenger } from "./helpers.js";
import { parseCsv } from "../src/lib/csv.js";
import { loadEnv } from "../src/config/env.js";
import { makeMessenger } from "../src/lib/messaging.js";
import { Claim, Customer, FollowUpSend } from "../src/db/models.js";
import { optOutToken, readOptOutToken, renderMessage, runFollowUps, withinSendingHours } from "../src/modules/followups/service.js";

const api = makeApp();
const as = (user: string) => ({ "x-test-user": user });
const DAY = 86_400_000;
// 12:30 in India: inside sending hours.
const NOON_IST = new Date("2026-12-16T07:00:00Z");
const run = (now = NOON_IST) =>
  runFollowUps({
    messenger: testMessenger,
    pepper: testEnv.HASH_PEPPER,
    masterKey: testEnv.MASTER_ENCRYPTION_KEY,
    scanBaseUrl: testEnv.PUBLIC_SCAN_BASE_URL,
    timeZone: "Asia/Kolkata",
    now,
  });

const RULE = {
  name: "Reorder reminder",
  enabled: true,
  trigger: "after_claim",
  days: 25,
  channel: "sms",
  message: "Running low on {product}? You have {points} {brand} points. Reorder: {link}",
  linkUrl: "https://pureform.example/reorder",
};

async function setup() {
  const brand = (await api.post("/api/brands").set(as(ALICE)).send({ name: "Acme Nutrition" }).expect(201)).body.brand;
  const product = (
    await api.post(`/api/brands/${brand.id}/products`).set(as(ALICE)).send({ name: "Whey 1kg", sku: "WHEY-1KG", reward: { loyaltyPoints: 50 } }).expect(201)
  ).body.product;
  const batch = (
    await api.post(`/api/brands/${brand.id}/batches`).set(as(ALICE)).send({ productId: product.id, batchNumber: "B-1", quantity: 5 }).expect(201)
  ).body.batch;
  const csv = (await api.get(`/api/brands/${brand.id}/batches/${batch.id}/codes.csv`).set(as(ALICE))).text;
  return { brand, product, codes: parseCsv(csv).slice(1).map((r) => r[2]!) };
}

/** Claims a pack with a phone and moves the claim back in time. */
async function claimWithPhone(code: string, phone: string, daysAgo: number, device: string) {
  await api.post("/api/public/claims").send({ code, deviceId: device, phone, consent: true }).expect(201);
  const at = new Date(NOON_IST.getTime() - daysAgo * DAY);
  const claim = await Claim.findOne().sort({ _id: -1 });
  await Claim.collection.updateOne({ _id: claim!._id }, { $set: { createdAt: at } });
}

beforeAll(() => connectTestDb("followups_test"));
afterAll(() => closeTestDb());
beforeEach(async () => {
  outbox.clear();
  await resetDb();
});

describe("follow-up helpers", () => {
  it("fills placeholders and leaves unknown ones", () => {
    expect(renderMessage("Hi {product} {x}", { product: "Whey", brand: "", points: "", link: "", warranty_until: "" })).toBe("Hi Whey {x}");
  });
  it("only sends between 9 am and 8 pm local time", () => {
    expect(withinSendingHours(NOON_IST, "Asia/Kolkata")).toBe(true);
    expect(withinSendingHours(new Date("2026-12-16T17:00:00Z"), "Asia/Kolkata")).toBe(false); // 22:30 IST
  });
  it("signs stop links", () => {
    const id = new mongoose.Types.ObjectId().toHexString();
    const token = optOutToken(id, testEnv.HASH_PEPPER);
    expect(readOptOutToken(token, testEnv.HASH_PEPPER)).toBe(id);
    expect(readOptOutToken(`${id}.AAAAAAAAAAAAAAAAAAAAAA`, testEnv.HASH_PEPPER)).toBeNull();
  });
});

describe("follow-ups", () => {
  it("sends a due follow-up once, with a stop link that works", async () => {
    const { brand, codes } = await setup();
    await api.post(`/api/brands/${brand.id}/followups/rules`).set(as(ALICE)).send(RULE).expect(201);
    await claimWithPhone(codes[0]!, "+919876543210", 26, "deviceAAAAAAAAAAAAAA"); // due
    await claimWithPhone(codes[1]!, "+919812345678", 3, "deviceBBBBBBBBBBBBBB"); // not yet
    await api.post("/api/public/claims").send({ code: codes[2], deviceId: "deviceCCCCCCCCCCCCCC" }).expect(201); // no phone

    expect(await run()).toMatchObject({ sent: 1, failed: 0 });
    expect(outbox.messages).toHaveLength(1);
    const msg = outbox.messages[0]!;
    expect(msg.to).toBe("+919876543210");
    expect(msg.text).toMatch(/^Running low on Whey 1kg\? You have 50 Acme Nutrition points\. Reorder: https:\/\/pureform\.example\/reorder/);
    expect(msg.text).toMatch(/Stop messages: https:\/\/verify\.example\.com\/stop\//);

    expect(await run()).toMatchObject({ sent: 0 }); // never twice
    const view = (await api.get(`/api/brands/${brand.id}/followups`).set(as(ALICE)).expect(200)).body;
    expect(view.rules[0]).toMatchObject({ sent: 1, failed: 0 });
    expect(view.recent[0]).toMatchObject({ ruleName: "Reorder reminder", status: "sent", phone: "•••• 3210" });
    expect(JSON.stringify(view)).not.toContain("9876543210");

    const token = msg.text.split("/stop/")[1]!;
    await api.post("/api/public/optout").send({ token }).expect(200);
    expect((await api.post("/api/public/optout").send({ token })).body.alreadyStopped).toBe(true);
    await api.post("/api/public/optout").send({ token: token.slice(0, -2) + "xx" }).expect(400);
    expect(await Customer.countDocuments({ optedOutAt: { $ne: null } })).toBe(1);

    // Opted out: a second rule doesn't reach them.
    await api.post(`/api/brands/${brand.id}/followups/rules`).set(as(ALICE)).send({ ...RULE, name: "Thanks", days: 0, message: "Thanks!" }).expect(201);
    await claimWithPhone(codes[3]!, "+919876543210", 0, "deviceDDDDDDDDDDDDDD");
    outbox.messages.length = 0;
    await run();
    expect(outbox.messages.map((m) => m.to)).toEqual(["+919812345678"]); // only the 3-day-old claim, not the opted-out phone
  });

  it("waits outside sending hours and spaces messages to the same person", async () => {
    const { brand, codes } = await setup();
    await api.post(`/api/brands/${brand.id}/followups/rules`).set(as(ALICE)).send({ ...RULE, days: 0, name: "Thanks", message: "Thanks for buying {product}" }).expect(201);
    await api.post(`/api/brands/${brand.id}/followups/rules`).set(as(ALICE)).send(RULE).expect(201);
    await claimWithPhone(codes[0]!, "+919876543210", 26, "deviceAAAAAAAAAAAAAA");
    await claimWithPhone(codes[1]!, "+919876543210", 0, "deviceBBBBBBBBBBBBBB");

    expect(await run(new Date("2026-12-16T18:00:00Z"))).toMatchObject({ sent: 0, skippedReason: "outside_sending_hours" });
    const first = await run();
    expect(first.sent).toBe(1);
    expect(first.waiting).toBe(1);
    expect(await run(new Date(NOON_IST.getTime() + 2 * DAY + 60_000))).toMatchObject({ sent: 1 });
  });

  it("records provider failures without retrying them forever", async () => {
    const { brand, codes } = await setup();
    await api.post(`/api/brands/${brand.id}/followups/rules`).set(as(ALICE)).send(RULE).expect(201);
    await claimWithPhone(codes[0]!, "+919876543210", 26, "deviceAAAAAAAAAAAAAA");
    outbox.failMessages = true;
    expect(await run()).toMatchObject({ sent: 0, failed: 1 });
    expect((await FollowUpSend.findOne().lean())?.error).toMatch(/provider down/);
  });

  it("validates rules and refuses what the server can't send", async () => {
    const { brand } = await setup();
    const url = `/api/brands/${brand.id}/followups/rules`;
    const bad = await api.post(url).set(as(ALICE)).send({ ...RULE, message: "Hi {name}" }).expect(400);
    expect(bad.body.error.message).toMatch(/placeholders/);
    await api.post(url).set(as(ALICE)).send({ ...RULE, linkUrl: "http://x.example" }).expect(400);
    const wa = await api.post(url).set(as(ALICE)).send({ ...RULE, channel: "whatsapp" }).expect(400);
    expect(wa.body.error.message).toMatch(/can't send WhatsApp/);
    await api.post(url).set(as(ALICE)).send({ ...RULE, channel: "whatsapp", enabled: false }).expect(201);
  });

  it("is admin-only to change and scoped to the workspace; test sends go to the given number", async () => {
    const { brand } = await setup();
    const rule = (await api.post(`/api/brands/${brand.id}/followups/rules`).set(as(ALICE)).send(RULE).expect(201)).body.rule;
    await api.get(`/api/brands/${brand.id}/followups`).set(as(BOB)).expect(404);
    await api.put(`/api/brands/${brand.id}/followups/rules/${rule.id}`).set(as(BOB)).send(RULE).expect(404);
    const upd = await api.put(`/api/brands/${brand.id}/followups/rules/${rule.id}`).set(as(ALICE)).send({ ...RULE, enabled: false }).expect(200);
    expect(upd.body.rule.enabled).toBe(false);

    await api.post(`/api/brands/${brand.id}/followups/rules/${rule.id}/test`).set(as(ALICE)).send({ phone: "+91 98765 43210" }).expect(200);
    expect(outbox.messages[0]).toMatchObject({ to: "+919876543210" });
    expect(outbox.messages[0]!.text).toMatch(/^\[Test\] Running low on Whey 1kg/);

    await api.delete(`/api/brands/${brand.id}/followups/rules/${rule.id}`).set(as(ALICE)).expect(200);
    expect((await api.get(`/api/brands/${brand.id}/followups`).set(as(ALICE))).body.rules).toHaveLength(0);
  });
});

describe("messaging providers", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ sid: "SM1", messages: [{ id: "wamid.1" }] }), { status: 200 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const env = (extra: Record<string, string>) => loadEnv({ ...process.env, MONGODB_URI: "x", CORS_ORIGINS: "http://a", PUBLIC_SCAN_BASE_URL: "https://v.example", MASTER_ENCRYPTION_KEY: testEnv.MASTER_ENCRYPTION_KEY, HASH_PEPPER: testEnv.HASH_PEPPER, NODE_ENV: "test", ...extra });
  const template = { name: "reorder_v1", contentSid: "HX" + "a".repeat(32), language: "en", variables: ["Whey", "Acme", "50", "https://l", "https://s"] };

  it("sends WhatsApp templates through Twilio with numbered variables", async () => {
    const m = makeMessenger(env({ MESSAGING_PROVIDER: "twilio", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_WHATSAPP_FROM: "+14155238886" }))!;
    expect(m.channels).toEqual(["whatsapp"]);
    expect(await m.send({ to: "+919876543210", channel: "whatsapp", text: "hi", template })).toEqual({ id: "SM1" });
    const form = new URLSearchParams(String(calls[0]!.init.body));
    expect(form.get("To")).toBe("whatsapp:+919876543210");
    expect(form.get("From")).toBe("whatsapp:+14155238886");
    expect(JSON.parse(form.get("ContentVariables")!)).toEqual({ 1: "Whey", 2: "Acme", 3: "50", 4: "https://l", 5: "https://s" });
    await expect(m.send({ to: "+91", channel: "sms", text: "x" })).rejects.toThrow(/TWILIO_FROM/);
  });

  it("sends WhatsApp templates through the Meta Cloud API", async () => {
    const m = makeMessenger(env({ MESSAGING_PROVIDER: "meta", WHATSAPP_TOKEN: "tok", WHATSAPP_PHONE_NUMBER_ID: "123" }))!;
    expect(await m.send({ to: "+919876543210", channel: "whatsapp", text: "hi", template })).toEqual({ id: "wamid.1" });
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v23.0/123/messages");
    const sent = JSON.parse(String(calls[0]!.init.body));
    expect(sent).toMatchObject({ messaging_product: "whatsapp", to: "919876543210", type: "template", template: { name: "reorder_v1", language: { code: "en" } } });
    expect(sent.template.components[0].parameters).toHaveLength(5);
    await expect(m.send({ to: "+91", channel: "whatsapp", text: "x" })).rejects.toThrow(/template/);
  });
});
