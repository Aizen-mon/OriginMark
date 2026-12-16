import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ALICE, BOB, closeTestDb, connectTestDb, makeApp, resetDb } from "./helpers.js";
import { parseCsv } from "../src/lib/csv.js";
import { linkKey, parseReceipt, sellerKey, suspicionScore } from "../src/modules/sellers/service.js";

const api = makeApp();
const as = (user: string) => ({ "x-test-user": user });
const DEV = (c: string) => `device${c.repeat(14)}`;
// Smallest valid PNG header plus filler: enough for the magic-byte check.
const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]).toString("base64")}`;

async function setup() {
  const brand = (await api.post("/api/brands").set(as(ALICE)).send({ name: "Acme Nutrition" }).expect(201)).body.brand;
  const product = (
    await api.post(`/api/brands/${brand.id}/products`).set(as(ALICE)).send({ name: "Whey 1kg", sku: "WHEY-1KG" }).expect(201)
  ).body.product;
  const batch = (
    await api.post(`/api/brands/${brand.id}/batches`).set(as(ALICE)).send({ productId: product.id, batchNumber: "B-1", quantity: 6 }).expect(201)
  ).body.batch;
  const csv = (await api.get(`/api/brands/${brand.id}/batches/${batch.id}/codes.csv`).set(as(ALICE))).text;
  return { brand, codes: parseCsv(csv).slice(1).map((r) => r[2]!) };
}

const scan = (code: string, deviceId: string, city: string) =>
  api.post("/api/public/scans").set({ "x-test-city": city }).send({ code, deviceId });
const report = (body: Record<string, unknown>, city = "Pune") =>
  api.post("/api/public/reports").set({ "x-test-city": city }).send(body);

beforeAll(() => connectTestDb("sellers_test"));
afterAll(() => closeTestDb());
beforeEach(() => resetDb());

describe("seller helpers", () => {
  it("groups spelling variants and seller links", () => {
    expect(sellerKey({ marketplace: "amazon", name: "Muscle-Store  India!" })).toBe(sellerKey({ marketplace: "amazon", name: "muscle store india" }));
    expect(linkKey("https://www.amazon.in/sp?ie=UTF8&seller=A1B2C3")).toBe("amazon.in/seller/a1b2c3");
    expect(sellerKey({ marketplace: "gym_or_local_store", name: "Iron Gym", city: "Pune" })).not.toBe(
      sellerKey({ marketplace: "gym_or_local_store", name: "Iron Gym", city: "Delhi" }),
    );
  });
  it("scores warnings above plain reports and damps tiny samples", () => {
    expect(suspicionScore(0, 0, 0)).toBe(0);
    expect(suspicionScore(10, 0, 0)).toBe(0);
    expect(suspicionScore(10, 8, 3)).toBeGreaterThan(50);
    expect(suspicionScore(1, 1, 1)).toBeLessThan(suspicionScore(10, 10, 10));
  });
  it("rejects files that are not the image type they claim", () => {
    expect(parseReceipt(PNG).contentType).toBe("image/png");
    expect(() => parseReceipt(`data:image/jpeg;base64,${Buffer.from("not an image").toString("base64")}`)).toThrow(/valid image/);
    expect(() => parseReceipt("data:text/html;base64,PGgxPg==")).toThrow(/JPEG, PNG or WebP/);
  });
});

describe("purchase reports", () => {
  it("records where packs were bought and ranks the seller of copies first", async () => {
    const { brand, codes } = await setup();
    // Honest store: two genuine packs.
    await scan(codes[0]!, DEV("a"), "Pune").expect(200);
    await report({ code: codes[0], deviceId: DEV("a"), marketplace: "flipkart", sellerName: "PureForm Official", price: 2499 }).expect(201);
    await scan(codes[1]!, DEV("b"), "Pune").expect(200);
    await report({ code: codes[1], deviceId: DEV("b"), marketplace: "flipkart", sellerName: "pureform official" }).expect(201);

    // Copied label: the same code scanned in two cities, bought from a shady seller.
    await scan(codes[2]!, DEV("c"), "Delhi").expect(200);
    await scan(codes[2]!, DEV("d"), "Mumbai").expect(200);
    await report(
      { code: codes[2], deviceId: DEV("d"), marketplace: "amazon", sellerName: "Muscle Deals", listingUrl: "https://www.amazon.in/sp?seller=XYZ", receipt: PNG },
      "Mumbai",
    ).expect(201);

    const list = (await api.get(`/api/brands/${brand.id}/sellers`).set(as(ALICE)).expect(200)).body;
    expect(list.summary).toMatchObject({ sellers: 2, reports: 3 });
    expect(list.sellers[0]).toMatchObject({ name: "Muscle Deals", reports: 1, warningReports: 1, flaggedUnits: 1, cities: ["Mumbai"] });
    expect(list.sellers[1]).toMatchObject({ name: "PureForm Official", reports: 2, warningReports: 0, score: 0 });
    expect(list.sellers[0].score).toBeGreaterThan(list.sellers[1].score);

    const detail = (await api.get(`/api/brands/${brand.id}/sellers/${list.sellers[0].id}`).set(as(ALICE)).expect(200)).body;
    expect(detail.reports[0]).toMatchObject({ productName: "Whey 1kg", batchNumber: "B-1", warning: true, packFlagged: true, city: "Mumbai" });
    const img = await api.get(`/api/brands/${brand.id}/sellers/receipts/${detail.reports[0].receiptId}`).set(as(ALICE)).expect(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(Buffer.from(img.body).subarray(0, 4).toString("latin1")).toBe("\x89PNG");

    const csv = parseCsv((await api.get(`/api/brands/${brand.id}/sellers/export.csv`).set(as(ALICE)).expect(200)).text);
    expect(csv[0]![0]).toBe("marketplace");
    expect(csv[1]).toContain("Muscle Deals");
  });

  it("updates a shopper's answer instead of counting it twice", async () => {
    const { brand, codes } = await setup();
    await report({ code: codes[0], deviceId: DEV("a"), marketplace: "amazon", sellerName: "Shop One" }).expect(201);
    const again = await report({ code: codes[0], deviceId: DEV("a"), marketplace: "amazon", sellerName: "Shop Two" }).expect(201);
    expect(again.body.updated).toBe(true);
    const { sellers } = (await api.get(`/api/brands/${brand.id}/sellers`).set(as(ALICE))).body;
    const byName = Object.fromEntries(sellers.map((s: { name: string; reports: number }) => [s.name, s.reports]));
    expect(byName).toEqual({ "Shop One": 0, "Shop Two": 1 });
  });

  it("validates input and refuses forged codes", async () => {
    const { codes } = await setup();
    await report({ code: codes[0], deviceId: DEV("a"), marketplace: "ebay" }).expect(400);
    const bad = await report({ code: codes[0], deviceId: DEV("a"), marketplace: "amazon", listingUrl: "http://amazon.in/x" }).expect(400);
    expect(bad.body.error.message).toMatch(/https/);
    await report({ code: "k1.AAAA.BBBB", deviceId: DEV("a"), marketplace: "amazon" }).expect(400);
  });

  it("keeps sellers and receipts private to the brand, and lets admins set status", async () => {
    const { brand, codes } = await setup();
    await report({ code: codes[0], deviceId: DEV("a"), marketplace: "meesho", sellerName: "Cheap Supps", receipt: PNG }).expect(201);
    const { sellers } = (await api.get(`/api/brands/${brand.id}/sellers`).set(as(ALICE))).body;
    const id = sellers[0].id;
    await api.get(`/api/brands/${brand.id}/sellers`).set(as(BOB)).expect(404);
    await api.patch(`/api/brands/${brand.id}/sellers/${id}`).set(as(BOB)).send({ status: "blocked" }).expect(404);
    const other = (await api.post("/api/brands").set(as(BOB)).send({ name: "Other" }).expect(201)).body.brand;
    await api.get(`/api/brands/${other.id}/sellers/${id}`).set(as(BOB)).expect(404);

    const upd = await api.patch(`/api/brands/${brand.id}/sellers/${id}`).set(as(ALICE)).send({ status: "blocked", note: "Takedown filed" }).expect(200);
    expect(upd.body.seller).toMatchObject({ status: "blocked", note: "Takedown filed" });
    const blocked = (await api.get(`/api/brands/${brand.id}/sellers?status=blocked`).set(as(ALICE))).body;
    expect(blocked.sellers).toHaveLength(1);
    expect(blocked.summary.blocked).toBe(1);
  });
});
