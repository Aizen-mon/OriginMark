import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Types } from "mongoose";
import { openAiCompatibleClient, stripThinking, type AiClient, type AiHealth, type AiMessage, type AiReply } from "../src/lib/ai.js";
import { Alert, Batch, Claim, Product, ScanEvent } from "../src/db/models.js";
import { runTool, toolDefinitions } from "../src/modules/insights/tools.js";
import { ALICE, BOB, closeTestDb, connectTestDb, makeApp, resetDb } from "./helpers.js";

const as = (user: string) => ({ "x-test-user": user });
const DAY = 24 * 60 * 60 * 1000;

/** A scripted stand-in for the model: returns the queued replies in order and records every request. */
function scriptedAi(replies: AiReply[], health: AiHealth = { ok: true }) {
  const requests: AiMessage[][] = [];
  const client: AiClient = {
    label: "test-model",
    async chat(req) {
      // Copy, since the assistant keeps appending to the same array.
      requests.push(structuredClone(req.messages));
      const next = replies.shift();
      if (!next) throw new Error("no scripted reply left");
      return next;
    },
    health: async () => health,
  };
  return { client, requests };
}

const calls = (...c: [string, string, unknown][]): AiReply => ({ text: "", finish: "tool_calls", toolCalls: c.map(([id, name, input]) => ({ id, name, input })) });
const answer = (text: string): AiReply => ({ text, toolCalls: [], finish: "stop" });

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
  it("explains when the assistant is off", async () => {
    const api = makeApp();
    const b = await makeBrand(api, ALICE, "Acme");
    const status = await api.get(`/api/brands/${b.brandId}/insights/status`).set(as(ALICE)).expect(200);
    expect(status.body).toMatchObject({ enabled: false, message: expect.stringMatching(/AI_PROVIDER=off/) });
    const res = await api
      .post(`/api/brands/${b.brandId}/insights/chat`)
      .set(as(ALICE))
      .send({ messages: [{ role: "user", content: "hi" }] })
      .expect(503);
    expect(res.body.error.code).toBe("ai_off");
  });

  it("reports when the model server isn't ready", async () => {
    const { client } = scriptedAi([], { ok: false, message: 'The model "qwen3:8b" isn\'t installed yet.' });
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const status = await api.get(`/api/brands/${b.brandId}/insights/status`).set(as(ALICE)).expect(200);
    expect(status.body).toMatchObject({ enabled: false, model: "test-model", message: expect.stringMatching(/isn't installed/) });
  });

  it("turns model server failures into a readable 503", async () => {
    const client: AiClient = {
      label: "x",
      chat: async () => {
        throw new (await import("../src/lib/ai.js")).AiUnavailableError("Can't reach Ollama at http://localhost:11434.");
      },
      health: async () => ({ ok: true }),
    };
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const res = await api.post(`/api/brands/${b.brandId}/insights/chat`).set(as(ALICE)).send({ messages: [{ role: "user", content: "hi" }] }).expect(503);
    expect(res.body.error).toEqual({ code: "ai_unavailable", message: "Can't reach Ollama at http://localhost:11434." });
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
      // The model tries to point the query at another workspace; the extra key is ignored.
      calls(["t1", "scans_by_location", { days: 30, brandId: "000000000000000000000000" }], ["t2", "list_alerts", { status: "open" }]),
      answer("Fakes are concentrated in Pune."),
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

    expect(requests).toHaveLength(2);
    const second = requests[1]!;
    expect(second[0]).toMatchObject({ role: "system", content: expect.stringContaining('"Acme"') });
    const results = second.filter((m): m is Extract<AiMessage, { role: "tool" }> => m.role === "tool");
    expect(results.map((r) => r.toolCallId)).toEqual(["t1", "t2"]);
    const dump = results.map((r) => r.content).join(" ");
    expect(dump).toContain("Pune");
    expect(dump).toContain("Acme alert");
    expect(dump).not.toContain("Chennai");
    expect(dump).not.toContain("Rival");
  });

  it("returns tool errors to the model instead of failing the request", async () => {
    const { client, requests } = scriptedAi([
      calls(["t1", "drop_database", {}], ["t2", "scans_by_location", { days: 9999 }], ["t3", "get_overview", "{not json"]),
      answer("Sorry, I couldn't look that up."),
    ]);
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const res = await api.post(`/api/brands/${b.brandId}/insights/chat`).set(as(ALICE)).send({ messages: [{ role: "user", content: "x" }] }).expect(200);
    expect(res.body.toolCalls.every((t: { ok: boolean }) => !t.ok)).toBe(true);
    const results = requests[1]!.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
    expect(results.every((r) => r.isError)).toBe(true);
    expect(results[0].error).toMatch(/Unknown tool/);
  });

  it("passes earlier turns through", async () => {
    const { client, requests } = scriptedAi([answer("Second answer")]);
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
    expect(res.body.reply).toBe("Second answer");
    expect(requests[0]!.slice(1).map((m) => m.content)).toEqual(["First question", "First answer", "Second question"]);
  });

  it("stops after a bounded number of rounds", async () => {
    const loop = Array.from({ length: 20 }, (_, i) => calls([`t${i}`, "get_overview", {}]));
    const { client, requests } = scriptedAi(loop);
    const api = makeApp(undefined, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const res = await api.post(`/api/brands/${b.brandId}/insights/chat`).set(as(ALICE)).send({ messages: [{ role: "user", content: "x" }] }).expect(200);
    expect(res.body.stopped).toBe("limit");
    expect(requests.length).toBe(6);
  });

  it("rate limits questions per user", async () => {
    const { client } = scriptedAi(Array.from({ length: 5 }, () => answer("ok")));
    const api = makeApp({ publicPerMinute: 1000, apiPerMinute: 1000, insightsPerMinute: 2 }, { ai: client });
    const b = await makeBrand(api, ALICE, "Acme");
    const ask = () => api.post(`/api/brands/${b.brandId}/insights/chat`).set(as(ALICE)).send({ messages: [{ role: "user", content: "x" }] });
    await ask().expect(200);
    await ask().expect(200);
    await ask().expect(429);
  });
});

describe("OpenAI-compatible client (Ollama)", () => {
  function fakeServer(handler: (url: string, body: any) => { status?: number; json?: unknown; text?: string }) {
    const seen: { url: string; body: any; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      seen.push({ url, body, headers: init.headers as Record<string, string> });
      const r = handler(url, body);
      return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
    }) as typeof fetch;
    return { fetchImpl, seen };
  }
  const opts = { baseUrl: "http://ollama:11434/", model: "qwen3:8b", timeoutMs: 5000, isOllama: true };

  it("sends tools and messages in the OpenAI format and parses tool calls", async () => {
    const { fetchImpl, seen } = fakeServer(() => ({
      json: {
        choices: [
          {
            finish_reason: "tool_calls",
            message: { content: "<think>hmm</think>", tool_calls: [{ id: "c1", type: "function", function: { name: "get_overview", arguments: '{"days":7}' } }] },
          },
        ],
      },
    }));
    const ai = openAiCompatibleClient({ ...opts, fetchImpl });
    const reply = await ai.chat({
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "q" },
        { role: "assistant", content: "", toolCalls: [{ id: "c0", name: "list_alerts", input: { limit: 5 } }] },
        { role: "tool", toolCallId: "c0", content: "{}" },
      ],
      tools: toolDefinitions(),
    });
    expect(reply).toEqual({ text: "", finish: "tool_calls", toolCalls: [{ id: "c1", name: "get_overview", input: { days: 7 } }] });
    const req = seen[0]!;
    expect(req.url).toBe("http://ollama:11434/v1/chat/completions");
    expect(req.headers.Authorization).toBeUndefined();
    expect(req.body.model).toBe("qwen3:8b");
    expect(req.body.tools[0]).toMatchObject({ type: "function", function: { name: "get_overview", parameters: { type: "object" } } });
    expect(req.body.messages[2].tool_calls[0]).toEqual({ id: "c0", type: "function", function: { name: "list_alerts", arguments: '{"limit":5}' } });
    expect(req.body.messages[3]).toEqual({ role: "tool", tool_call_id: "c0", content: "{}" });
  });

  it("explains a missing model and an unreachable server", async () => {
    const missing = fakeServer(() => ({ status: 404, text: '{"error":"model \\"qwen3:8b\\" not found, try pulling it first"}' }));
    await expect(openAiCompatibleClient({ ...opts, fetchImpl: missing.fetchImpl }).chat({ messages: [], tools: [] })).rejects.toThrow(/ollama pull qwen3:8b/);
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    await expect(openAiCompatibleClient({ ...opts, fetchImpl: down }).chat({ messages: [], tools: [] })).rejects.toThrow(/Can't reach Ollama/);
    expect(await openAiCompatibleClient({ ...opts, fetchImpl: down }).health()).toMatchObject({ ok: false, message: expect.stringMatching(/Can't reach/) });
  });

  it("checks that the model is installed", async () => {
    const list = (ids: string[]) => fakeServer(() => ({ json: { data: ids.map((id) => ({ id })) } })).fetchImpl;
    expect(await openAiCompatibleClient({ ...opts, fetchImpl: list(["qwen3:8b", "llama3.2:latest"]) }).health()).toEqual({ ok: true });
    expect(await openAiCompatibleClient({ ...opts, model: "llama3.2", fetchImpl: list(["llama3.2:latest"]) }).health()).toEqual({ ok: true });
    const none = await openAiCompatibleClient({ ...opts, fetchImpl: list(["llama3.2:latest"]) }).health();
    expect(none).toMatchObject({ ok: false, message: expect.stringMatching(/ollama pull qwen3:8b/) });
  });

  it("drops reasoning tags from answers", () => {
    expect(stripThinking("<think>let me see</think>\nPune is rising.")).toBe("Pune is rising.");
    expect(stripThinking("<think>never closed")).toBe("");
  });
});

describe("insights tools", () => {
  it("publishes a JSON schema per tool with no brand or id fields", () => {
    for (const t of toolDefinitions()) {
      expect(t.parameters.type).toBe("object");
      const props = Object.keys((t.parameters.properties as object) ?? {});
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

  it("totals claims across all rows and counts each loyalty member once", async () => {
    const api = makeApp();
    const b = await makeBrand(api, ALICE, "Acme");
    const member = new Types.ObjectId();
    const other = new Types.ObjectId();
    const claim = (city: string, customerId?: Types.ObjectId, points = 0) => ({
      brandId: b.id, unitId: new Types.ObjectId(), productId: b.productId, city, ...(customerId ? { customerId } : {}), rewards: { points },
    });
    await Claim.insertMany([
      claim("Pune", member, 100), claim("Pune", member, 100), claim("Delhi", other, 50), claim("Delhi"), claim("Goa"),
    ]);
    const { result } = (await runTool({ brandId: b.id, now: new Date() }, "claims_summary", { limit: 1 })) as {
      result: { totals: Record<string, number>; rows: unknown[] };
    };
    expect(result.rows).toHaveLength(1);
    expect(result.totals).toEqual({ claims: 5, registeredWithPhone: 3, loyaltyMembers: 2, loyaltyPointsGranted: 250 });
  });

  it("handles an unknown SKU", async () => {
    const api = makeApp();
    const b = await makeBrand(api, ALICE, "Acme");
    const { result } = await runTool({ brandId: b.id, now: new Date() }, "scan_trend", { productSku: "NOPE" });
    expect(result).toEqual({ error: "No product with SKU NOPE" });
  });
});
