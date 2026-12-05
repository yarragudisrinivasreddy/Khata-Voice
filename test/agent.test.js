import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";
import { BaseLlm } from "@google/adk";
import { buildTools, agentEnabled, instruction, runAgent } from "../agent/agent.js";
import { MemoryStore, firestoreOptions } from "../agent/store.js";

const SHOP = "shop-12345678";

async function withServer(opts, fn, env = {}) {
  const server = createApp(env, opts);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body) => fetch(base + p, { method: "POST", body: JSON.stringify(body) });
  try { await fn(post); } finally { await new Promise((r) => server.close(r)); }
}

test("agent is off without credentials", async () => {
  assert.equal(agentEnabled({}), false);
  assert.equal(agentEnabled({ GOOGLE_GENAI_USE_ENTERPRISE: "true", GOOGLE_CLOUD_PROJECT: "p" }), true);
  assert.equal(agentEnabled({ GOOGLE_GENAI_USE_VERTEXAI: "true", GOOGLE_CLOUD_PROJECT: "p" }), true);
  await withServer({}, async (post) => assert.equal((await post("/api/agent", { shopId: SHOP, text: "hi" })).status, 501));
});

test("the agent has no tool that writes to the ledger", () => {
  const names = buildTools({}, () => {}).map((t) => t.name);
  assert.deepEqual(names, ["propose_entry", "propose_bill", "get_balance", "daily_summary", "draft_reorder", "ask_shopkeeper"]);
  assert.match(instruction(), /rice/);
});

test("a proposal is approved exactly once and only by its own shop", async () => {
  const store = new MemoryStore();
  const run = async () => ({ kind: "entry", customer: "Ramesh", type: "credit", amount: 250, lines: [], flags: [] });
  await withServer({ store, run }, async (post) => {
    const { proposalId } = await (await post("/api/agent", { shopId: SHOP, text: "Ramesh ki 250 baki" })).json();
    assert.equal(store.audit.length, 0);
    assert.equal((await post("/api/agent/approve", { shopId: "other-shop-1", proposalId })).status, 409);
    assert.equal((await post("/api/agent/approve", { shopId: SHOP, proposalId, final: { type: "payment", amount: 9 } })).status, 200);
    assert.equal((await post("/api/agent/approve", { shopId: SHOP, proposalId })).status, 409);
    assert.equal(store.audit[0].type, "payment");
    assert.equal(store.audit[0].amount, 250);
  });
});

test("input is validated, failures are hidden and requests are rate limited", async () => {
  const run = async () => { throw new Error("secret detail"); };
  await withServer({ run }, async (post) => {
    assert.equal((await post("/api/agent", { text: "x" })).status, 400);
    assert.equal((await post("/api/agent", { shopId: SHOP })).status, 400);
    assert.equal((await post("/api/agent", { shopId: SHOP, audio: "<script>" })).status, 400);
    const r = await post("/api/agent", { shopId: SHOP, text: "x" });
    assert.equal(r.status, 502);
    assert.doesNotMatch(await r.text(), /secret/);
    let last;
    for (let i = 0; i < 20; i++) last = await post("/api/agent", { shopId: SHOP, text: "x" });
    assert.equal(last.status, 429);
  });
});

/** Stands in for Gemini so the real ADK runner and tools are exercised without network access. */
class ScriptedLlm extends BaseLlm {
  constructor(call) { super({ model: "scripted" }); this.call = call; this.requests = []; }
  async *generateContentAsync(request) {
    this.requests.push(request);
    yield { content: { role: "model", parts: this.call ? [{ functionCall: { name: this.call[0], args: this.call[1] } }] : [{ text: "no tool" }] } };
  }
  async connect() { throw new Error("not used"); }
}

test("ADK runs a tool call through the deterministic core and stops after one model turn", async () => {
  const llm = new ScriptedLlm(["propose_bill", { customer: "Ramesh", lines: [{ itemId: "rice", qty: 2 }, { itemId: "oil", qty: 1 }] }]);
  const p = await runAgent({ audio: "UklGRg==", context: { customers: [{ name: "Ramesh", balance: 1900 }] } }, {}, llm);
  assert.equal(p.amount, 270);
  assert.equal(p.kind, "bill");
  assert.match(p.flags[0], /credit limit/);
  assert.equal(llm.requests.length, 1);
  assert.ok(JSON.stringify(llm.requests[0].contents).includes("audio/wav"));
});

test("a model reply without a tool call produces no proposal", async () => {
  await assert.rejects(runAgent({ text: "hello", context: {} }, {}, new ScriptedLlm(null)), /did not produce/);
});

test("a named Firestore database is used only when configured", () => {
  assert.deepEqual(firestoreOptions({ GOOGLE_CLOUD_PROJECT: "p" }), { projectId: "p" });
  assert.deepEqual(firestoreOptions({ GOOGLE_CLOUD_PROJECT: "p", FIRESTORE_DATABASE: "khata" }), { projectId: "p", databaseId: "khata" });
});
