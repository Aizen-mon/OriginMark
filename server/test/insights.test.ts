import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Types } from "mongoose";
import type { AiClient, AiMessage, AiRequest } from "../src/lib/ai.js";
import { Alert, Batch, Product, ScanEvent } from "../src/db/models.js";
import { runTool, toolDefinitions } from "../src/modules/insights/tools.js";
import { ALICE, BOB, closeTestDb, connectTestDb, makeApp, resetDb } from "./helpers.js";

const as = (user: string) => ({ "x-test-user": user });
const DAY = 24 * 60 * 60 * 1000;

type Block = AiMessage["content"][number];

/** A scripted stand-in for Claude: returns the queued replies in order and records every request. */
function scriptedAi(replies: { stop_reason: AiMessage["stop_reason"]; content: unknown[] }[]) {
  const requests: AiRequest[] = [];
  const client: AiClient = {
    model: "test-model",
    async createMessage(req) {
      // Copy, since the assistant keeps appending to the same array.
      requests.push(structuredClone(req));
      const next = replies.shift();
      if (!next) throw new Error("no scripted reply left");
      return { id: "msg", type: "message", role: "assistant", model: "test-model", stop_reason: next.stop_reason, content: next.content as Block[] } as AiMessage;
    },
  };
  return { client, requests };
}

const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });
const text = (t: string) => ({ type: "text", text: t, citations: null });

async function makeBrand(api: ReturnType<typeof makeApp>, user: string, name: string) {
  const brand = (await api.post("/api/brands").set(as(user)).send({ name }).expect(201)).body.brand;
  const product = (
    await api.post(`/api/brands/${brand.id}/products`).set(as(user)).send({ name: `${name} Whey`, sku: "WHEY-1KG" }).expect(201)
  ).body.product;
  const batch = (
    await api.post(`/api/brands/${brand.id}/batches`).set(as(user)).send({ productId: product.id, batchNumber: "B-001", quantity: 3 }).expect(201)
  ).body.batch;
  return { id: new Types.ObjectId(brand.id as string), brandId: brand.id as string, productId: product.id as string, batchId: batch.id as string };
}

async function addScans(b: { id: Types.ObjectId; productId: string; batchId: string }, city: string, result: string, n: number, daysAgo: number) {
  const at = new Date(Date.now() - daysAgo * DAY);
  await ScanEvent.insertMany(
    Array.from({ length: n }, () => ({ brandId: b.id, productId: b.productId, batchId: b.batchId, at, city, country: "IN", result })),
  );
}

beforeAll(() => connectTestDb("insights_test"));
afterAll(() => closeTestDb());
beforeEach(() => resetDb());

describe("insights assistant: setup", () => {
  it("explains that the API key is missing instead of failing", async () => {
    const api = makeApp();
    const b = await makeBrand(api, ALICE, "Acme");
    const status = await api.get(`/api/brands/${b.brandId}/insights/status`).set(as(ALICE)).expect(200);
    expect(status.body.enabled).toBe(false);
    expect(status.body.message).toMatch(/ANTHROPIC_API_KEY/);
    const res = await api
      .post(`/api/brands/${b.brandId}/insights/chat`)
      .set(as(ALICE))
      .send({ messages: [{ role: "user", content: "hi" }] })
      .expect(503);
    expect(res.body.error.code).toBe("ai_not_configured");
    expect(res.body.error.message).toMatch(/ANTHROPIC_API_KEY/);
  });

  it("is only open to members of the workspace", async () => {
    const { client } = scriptedAi([]);
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    await api.get(`/api/brands/${b.brandId}/insights/status`).set(as(BOB)).expect(404);
    await api.post(`/api/brands/${b.brandId}/insights/chat`).set(as(BOB)).send({ messages: [{ role: "user", content: "hi" }] }).expect(404);
  });

  it("validates the conversation", async () => {
    const { client } = scriptedAi([]);
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const url = `/api/brands/${b.brandId}/insights/chat`;
    await api.post(url).set(as(ALICE)).send({ messages: [] }).expect(400);
    await api.post(url).set(as(ALICE)).send({ messages: [{ role: "assistant", content: "x" }] }).expect(400);
    await api.post(url).set(as(ALICE)).send({ messages: [{ role: "system", content: "x" }] }).expect(400);
    await api.post(url).set(as(ALICE)).send({ messages: [{ role: "user", content: "x".repeat(4001) }] }).expect(400);
  });
});

describe("insights assistant: conversation", () => {
  it("runs tool calls against the signed-in brand only and returns the final answer", async () => {
    const { client, requests } = scriptedAi([
      {
        stop_reason: "tool_use",
        content: [
          text("Let me check."),
          // The model tries to point the query at another workspace; the extra key is ignored.
          toolUse("t1", "scans_by_location", { days: 30, brandId: "000000000000000000000000" }),
          toolUse("t2", "list_alerts", { status: "open" }),
        ],
      },
      { stop_reason: "end_turn", content: [text("Fakes are concentrated in Pune.")] },
    ]);
    const api = makeApp(undefined, { ai: client });
    const acme = await makeBrand(api, ALICE, "Acme");
    const rival = await makeBrand(api, BOB, "Rival");
    await addScans(acme, "Pune", "already_claimed", 4, 2);
    await addScans(acme, "Delhi", "first_scan", 2, 2);
    await addScans(rival, "Chennai", "suspicious", 9, 2);
    await Alert.create({ brandId: rival.id, type: "multi_city", message: "Rival secret alert", cities: ["Chennai"] });
    await Alert.create({ brandId: acme.id, type: "post_claim_scan", message: "Acme alert", cities: ["Pune"] });

    const res = await api
      .post(`/api/brands/${acme.brandId}/insights/chat`)
      .set(as(ALICE))
      .send({ messages: [{ role: "user", content: "Where are fakes showing up?" }] })
      .expect(200);

    expect(res.body.reply).toBe("Fakes are concentrated in Pune.");
    expect(res.body.toolCalls.map((t: { tool: string }) => t.tool).sort()).toEqual(["list_alerts", "scans_by_location"]);

    // Second request carries the tool results back, in one user message.
    expect(requests).toHaveLength(2);
    const second = requests[1]!;
    expect(second.system).toContain('"Acme"');
    expect(second.tools!.map((t) => (t as { name: string }).name)).toContain("warning_changes_by_location");
    const last = second.messages.at(-1)!;
    expect(last.role).toBe("user");
    const results = last.content as { type: string; content: string; tool_use_id: string }[];
    expect(results.map((r) => r.tool_use_id)).toEqual(["t1", "t2"]);
    const dump = results.map((r) => r.content).join(" ");
    expect(dump).toContain("Pune");
    expect(dump).toContain("Acme alert");
    expect(dump).not.toContain("Chennai");
    expect(dump).not.toContain("Rival");
  });

  it("returns tool errors to the model instead of failing the request", async () => {
    const { client, requests } = scriptedAi([
      { stop_reason: "tool_use", content: [toolUse("t1", "drop_database", {}), toolUse("t2", "scans_by_location", { days: 9999 })] },
      { stop_reason: "end_turn", content: [text("Sorry, I couldn't look that up.")] },
    ]);
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const res = await api.post(`/api/brands/${b.brandId}/insights/chat`).set(as(ALICE)).send({ messages: [{ role: "user", content: "x" }] }).expect(200);
    expect(res.body.toolCalls.every((t: { ok: boolean }) => !t.ok)).toBe(true);
    const results = requests[1]!.messages.at(-1)!.content as { is_error?: boolean; content: string }[];
    expect(results.every((r) => r.is_error)).toBe(true);
    expect(results[0]!.content).toMatch(/Unknown tool/);
  });

  it("passes earlier turns through and reports refusals", async () => {
    const { client, requests } = scriptedAi([{ stop_reason: "refusal", content: [] }]);
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const res = await api
      .post(`/api/brands/${b.brandId}/insights/chat`)
      .set(as(ALICE))
      .send({
        messages: [
          { role: "user", content: "First question" },
          { role: "assistant", content: "First answer" },
          { role: "user", content: "Second question" },
        ],
      })
      .expect(200);
    expect(res.body.stopped).toBe("refusal");
    expect(res.body.reply).toMatch(/can't help/);
    expect(requests[0]!.messages.map((m) => m.content)).toEqual(["First question", "First answer", "Second question"]);
  });

  it("stops after a bounded number of rounds", async () => {
    const loop = Array.from({ length: 20 }, (_, i) => ({ stop_reason: "tool_use" as const, content: [toolUse(`t${i}`, "get_overview", {})] }));
    const { client, requests } = scriptedAi(loop);
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const res = await api.post(`/api/brands/${b.brandId}/insights/chat`).set(as(ALICE)).send({ messages: [{ role: "user", content: "x" }] }).expect(200);
    expect(res.body.stopped).toBe("limit");
    expect(requests.length).toBe(8);
  });

  it("rate limits questions per user", async () => {
    const replies = Array.from({ length: 5 }, () => ({ stop_reason: "end_turn" as const, content: [text("ok")] }));
    const { client } = scriptedAi(replies);
    const api = makeApp({ publicPerMinute: 1000, apiPerMinute: 1000, insightsPerMinute: 2 }, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const ask = () => api.post(`/api/brands/${b.brandId}/insights/chat`).set(as(ALICE)).send({ messages: [{ role: "user", content: "x" }] });
    await ask().expect(200);
    await ask().expect(200);
    await ask().expect(429);
  });
});

describe("insights tools", () => {
  it("publishes a JSON schema per tool with no brand or id fields", () => {
    for (const t of toolDefinitions()) {
      expect(t.input_schema.type).toBe("object");
      const props = Object.keys((t.input_schema.properties as object) ?? {});
      expect(props.some((p) => /brand|user|_id$|^id$/i.test(p))).toBe(false);
    }
  });

  it("finds cities where warnings are rising", async () => {
    const api = makeApp();
    const b = await makeBrand(api, ALICE, "Acme");
    await addScans(b, "Pune", "already_claimed", 6, 3); // this month
    await addScans(b, "Pune", "already_claimed", 1, 40); // last month
    await addScans(b, "Delhi", "suspicious", 1, 5);
    await addScans(b, "Delhi", "suspicious", 5, 45);
    await addScans(b, "Mumbai", "first_scan", 10, 2); // genuine scans don't count
    const { result } = (await runTool({ brandId: b.id, now: new Date() }, "warning_changes_by_location", { days: 30 })) as {
      result: { rising: { city: string; change: number }[]; falling: { city: string; change: number }[]; totals: { current: number; previous: number } };
    };
    expect(result.rising).toEqual([{ city: "Pune", current: 6, previous: 1, change: 5 }]);
    expect(result.falling).toEqual([{ city: "Delhi", current: 1, previous: 5, change: -4 }]);
    expect(result.totals).toEqual({ current: 7, previous: 6 });
  });

  it("ranks batches by warnings and counts claimed units", async () => {
    const api = makeApp();
    const b = await makeBrand(api, ALICE, "Acme");
    const product = await Product.findById(b.productId).lean();
    const b2 = await Batch.create({ brandId: b.id, productId: product!._id, batchNumber: "B-002", quantity: 10, createdBy: ALICE });
    await addScans(b, "Pune", "first_scan", 3, 1);
    await addScans({ ...b, batchId: String(b2._id) }, "Pune", "invalid_signature", 4, 1);
    const { result } = (await runTool({ brandId: b.id, now: new Date() }, "batch_stats", { sortBy: "warnings" })) as {
      result: { rows: { batch: string; warnings: number; scans: number; unitsPrinted: number; product: string }[] };
    };
    expect(result.rows.map((r) => r.batch)).toEqual(["B-002", "B-001"]);
    expect(result.rows[0]).toMatchObject({ warnings: 4, scans: 4, unitsPrinted: 10, product: "Acme Whey" });
    expect(result.rows[1]).toMatchObject({ warnings: 0, scans: 3, unitsPrinted: 3 });
  });

  it("summarises the brand's overview", async () => {
    const api = makeApp();
    const b = await makeBrand(api, ALICE, "Acme");
    await addScans(b, "Pune", "first_scan", 3, 1);
    await addScans(b, "Pune", "suspicious", 1, 1);
    await addScans(b, "Pune", "suspicious", 1, 90); // outside the window
    const { result } = (await runTool({ brandId: b.id, now: new Date() }, "get_overview", {})) as {
      result: { scans: number; warningScans: number; warningRatePct: number; catalogue: { unitsPrinted: number } };
    };
    expect(result).toMatchObject({ scans: 4, warningScans: 1, warningRatePct: 25, catalogue: { unitsPrinted: 3 } });
  });

  it("handles an unknown SKU", async () => {
    const api = makeApp();
    const b = await makeBrand(api, ALICE, "Acme");
    const { result } = await runTool({ brandId: b.id, now: new Date() }, "scan_trend", { productSku: "NOPE" });
    expect(result).toEqual({ error: "No product with SKU NOPE" });
  });
});
