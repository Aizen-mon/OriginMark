import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Types } from "mongoose";
import { Alert, PurchaseReport, Seller, Unit } from "../src/db/models.js";
import { AiUnavailableError, type AiClient, type AiMessage, type AiReply } from "../src/lib/ai.js";
import { extractJson } from "../src/modules/sellers/triage.js";
import { ALICE, BOB, closeTestDb, connectTestDb, makeApp, resetDb } from "./helpers.js";

const as = (user: string) => ({ "x-test-user": user });

function scriptedAi(replies: (AiReply | Error)[]) {
  const requests: AiMessage[][] = [];
  const client: AiClient = {
    label: "test-model",
    async chat(req) {
      requests.push(structuredClone(req.messages));
      const next = replies.shift();
      if (!next) throw new Error("no scripted reply left");
      if (next instanceof Error) throw next;
      return next;
    },
    health: async () => ({ ok: true }),
  };
  return { client, requests };
}
const json = (o: unknown, wrap = (s: string) => s): AiReply => ({ text: wrap(JSON.stringify(o)), toolCalls: [], finish: "stop" });

async function makeBrand(api: ReturnType<typeof makeApp>, user: string, name: string) {
  const brand = (await api.post("/api/brands").set(as(user)).send({ name }).expect(201)).body.brand;
  const product = (await api.post(`/api/brands/${brand.id}/products`).set(as(user)).send({ name: `${name} Whey`, sku: "W1" }).expect(201)).body.product;
  const batch = (
    await api.post(`/api/brands/${brand.id}/batches`).set(as(user)).send({ productId: product.id, batchNumber: "B1", quantity: 20 }).expect(201)
  ).body.batch;
  const units = await Unit.find({ batchId: batch.id }).sort({ seq: 1 }).lean();
  return { brandId: brand.id as string, id: new Types.ObjectId(brand.id as string), productId: product.id as string, batchId: batch.id as string, units };
}

let unitCursor = 0;
/** A seller with n reports, `warn` of which already looked copied, at the given price. */
async function seller(
  b: Awaited<ReturnType<typeof makeBrand>>,
  s: { name: string; marketplace?: string; status?: string; n: number; warn?: number; price?: number; flag?: number },
) {
  const doc = await Seller.create({
    brandId: b.id,
    key: `${s.marketplace ?? "amazon"}:${s.name}`,
    marketplace: (s.marketplace ?? "amazon") as "amazon",
    name: s.name,
    status: (s.status ?? "unreviewed") as "unreviewed",
    reports: s.n,
    warningReports: s.warn ?? 0,
    cities: ["Pune"],
    lastReportAt: new Date(),
  });
  for (let i = 0; i < s.n; i++) {
    const unit = b.units[unitCursor++ % b.units.length]!;
    await PurchaseReport.create({
      brandId: b.id,
      sellerId: doc._id,
      unitId: unit._id,
      batchId: b.batchId,
      productId: b.productId,
      deviceHash: `d${unitCursor}`,
      scanStatus: i < (s.warn ?? 0) ? "already_claimed" : "genuine",
      warning: i < (s.warn ?? 0),
      price: s.price,
      city: "Pune",
    });
    if (i < (s.flag ?? 0)) await Alert.create({ brandId: b.id, unitId: unit._id, type: "post_claim_scan", message: "x" });
  }
  return String(doc._id);
}

beforeAll(() => connectTestDb("triage_test"));
afterAll(() => closeTestDb());
beforeEach(async () => {
  unitCursor = 0;
  await resetDb();
});

describe("seller triage", () => {
  it("groups and ranks sellers with the model, using only this brand's sellers", async () => {
    const { client, requests } = scriptedAi([
      json(
        {
          summary: "MuscleStore looks like the main source of copies.",
          groups: [
            { sellers: ["S1", "S2"], likelySameSeller: true, priority: "high", reason: "Same shop on two marketplaces; 5 of 6 packs looked copied.", suggestedAction: "request_takedown" },
            // A ref it was never given, and S1 again, are ignored.
            { sellers: ["S99", "S1"], likelySameSeller: false, priority: "low", reason: "x", suggestedAction: "watch" },
          ],
        },
        (s) => "Here you go:\n```json\n" + s + "\n```",
      ),
    ]);
    const api = makeApp(undefined, { ai: client });
    const acme = await makeBrand(api, ALICE, "Acme");
    const rival = await makeBrand(api, BOB, "Rival");
    const a = await seller(acme, { name: "MuscleStore India", n: 4, warn: 4, price: 1499, flag: 2 });
    const b = await seller(acme, { name: "Muscle Store Official", marketplace: "flipkart", n: 2, warn: 1, price: 1599 });
    const c = await seller(acme, { name: "PureForm", n: 3, price: 2499 });
    await seller(acme, { name: "Brand Outlet", n: 5, status: "authorized" }); // already cleared: not sent
    await seller(rival, { name: "Rival Secret Seller", n: 9, warn: 9 });

    const res = await api.post(`/api/brands/${acme.brandId}/sellers/triage`).set(as(ALICE)).expect(200);
    expect(res.body).toMatchObject({ source: "ai", model: "test-model", sellersConsidered: 3, summary: "MuscleStore looks like the main source of copies." });
    expect(res.body.groups).toHaveLength(2);
    expect(res.body.groups[0]).toMatchObject({ likelySameSeller: true, priority: "high", suggestedAction: "request_takedown" });
    expect(res.body.groups[0].sellers.map((s: { id: string }) => s.id).sort()).toEqual([a, b].sort());
    // PureForm was left out by the model, so it gets the rule-based view.
    expect(res.body.groups[1].sellers[0].id).toBe(c);
    expect(res.body.groups[1].suggestedAction).toBe("check_if_authorized");

    const sheet = requests[0]![1]!.content;
    expect(sheet).toContain("MuscleStore India");
    expect(sheet).not.toContain("Rival");
    expect(sheet).not.toContain("Brand Outlet");
    expect(sheet).not.toMatch(/[0-9a-f]{24}/); // no database ids
    expect(JSON.parse(sheet).sellers[0]).toMatchObject({ ref: "S1", warningReports: 4, flaggedUnits: 2, medianPrice: 1499 });
  });

  it("retries once on bad output, then falls back to the rules", async () => {
    const { client, requests } = scriptedAi([
      { text: "I think S1 is bad", toolCalls: [], finish: "stop" },
      json({ groups: "nope" }),
    ]);
    const api = makeApp(undefined, { ai: client });
    const acme = await makeBrand(api, ALICE, "Acme");
    await seller(acme, { name: "Fake Hub", n: 6, warn: 6, flag: 3 });
    await seller(acme, { name: "fake-hub", marketplace: "meesho", n: 1, warn: 1 });
    const res = await api.post(`/api/brands/${acme.brandId}/sellers/triage`).set(as(ALICE)).expect(200);
    expect(requests).toHaveLength(2);
    expect(res.body.source).toBe("rules");
    expect(res.body.note).toMatch(/built-in rules/);
    // The rules still merge exact name matches across marketplaces.
    expect(res.body.groups).toHaveLength(1);
    expect(res.body.groups[0]).toMatchObject({ likelySameSeller: true, priority: "high", suggestedAction: "request_takedown" });
  });

  it("uses the rules without retrying when the model server is down, or when AI is off", async () => {
    const { client, requests } = scriptedAi([new AiUnavailableError("Can't reach Ollama at http://localhost:11434.")]);
    const api = makeApp(undefined, { ai: client });
    const acme = await makeBrand(api, ALICE, "Acme");
    await seller(acme, { name: "Shop", n: 2 });
    const down = await api.post(`/api/brands/${acme.brandId}/sellers/triage`).set(as(ALICE)).expect(200);
    expect(requests).toHaveLength(1);
    expect(down.body).toMatchObject({ source: "rules", note: expect.stringMatching(/Can't reach Ollama/) });

    const off = await makeApp().post(`/api/brands/${acme.brandId}/sellers/triage`).set(as(ALICE)).expect(200);
    expect(off.body).toMatchObject({ source: "rules", model: null, note: expect.stringMatching(/turned off/) });
  });

  it("handles a brand with nothing to review, and hides other workspaces", async () => {
    const { client } = scriptedAi([]);
    const api = makeApp(undefined, { ai: client });
    const acme = await makeBrand(api, ALICE, "Acme");
    const res = await api.post(`/api/brands/${acme.brandId}/sellers/triage`).set(as(ALICE)).expect(200);
    expect(res.body).toMatchObject({ groups: [], sellersConsidered: 0 });
    await api.post(`/api/brands/${acme.brandId}/sellers/triage`).set(as(BOB)).expect(404);
  });

  it("pulls JSON out of chatty replies", () => {
    expect(extractJson('Sure!\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('blah {"a":{"b":2}} blah')).toEqual({ a: { b: 2 } });
    expect(() => extractJson("no json")).toThrow();
  });
});
