// HTTP handlers for the counter agent: validate input, rate limit, propose, approve once.
import { runAgent, agentEnabled } from "./agent.js";
import { CATALOG } from "../public/js/billing.js";

const SHOP_ID = /^[a-zA-Z0-9-]{8,64}$/;
const MAX_AUDIO = 4 * 1024 * 1024; // base64, roughly 90 s of 16 kHz mono

export class RateLimiter {
  constructor(limit = 20, windowMs = 60_000, now = () => Date.now()) { Object.assign(this, { limit, windowMs, now, hits: new Map() }); }
  allow(key) {
    const t = this.now();
    if (this.hits.size > 10_000) this.hits.clear();
    const recent = (this.hits.get(key) || []).filter((x) => t - x < this.windowMs);
    if (recent.length >= this.limit) return false;
    recent.push(t);
    this.hits.set(key, recent);
    return true;
  }
}

const str = (v, n) => String(v ?? "").slice(0, n);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Keep only known fields, with bounded sizes, from what the browser sends. */
export function cleanContext(c = {}) {
  const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  return {
    customers: list(c.customers, 100).map((x) => ({ name: str(x?.name, 40), balance: num(x?.balance) })).filter((x) => x.name),
    recent: list(c.recent, 20).map((e) => ({ name: str(e?.name, 40), type: e?.type === "payment" ? "payment" : "credit", amount: num(e?.amount), ts: num(e?.ts) })),
    stock: c.stock && typeof c.stock === "object" ? Object.fromEntries(CATALOG.map((i) => [i.id, num(c.stock[i.id] ?? i.stock)])) : null,
  };
}

export async function handleAgent(body, { env, store, run = runAgent, enabled = agentEnabled(env) }) {
  if (!enabled) return [501, { error: "agent not configured" }];
  if (!SHOP_ID.test(body.shopId || "")) return [400, { error: "shopId is required" }];
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 300) : "";
  const audio = typeof body.audio === "string" ? body.audio : "";
  if (!text && !audio) return [400, { error: "text or audio is required" }];
  if (audio && (audio.length > MAX_AUDIO || !/^[A-Za-z0-9+/=]+$/.test(audio))) return [400, { error: "audio must be base64 WAV under 3 MB" }];
  try {
    const proposal = await run({ text, audio, context: cleanContext(body.context) }, env);
    const writes = proposal.kind === "entry" || proposal.kind === "bill";
    const proposalId = writes ? await store.createProposal(body.shopId, proposal) : null;
    return [200, { proposal, proposalId }];
  } catch (e) {
    console.error("agent failed:", e.message);
    return [502, { error: "agent unavailable" }];
  }
}

export async function handleApprove(body, { store }) {
  if (!SHOP_ID.test(body.shopId || "") || typeof body.proposalId !== "string" || !/^[a-f0-9-]{36}$/.test(body.proposalId)) return [400, { error: "shopId and proposalId are required" }];
  try {
    const f = body.final || {};
    const final = { ...(f.customer ? { customer: str(f.customer, 40) } : {}), ...(f.type === "credit" || f.type === "payment" ? { type: f.type } : {}) };
    const p = await store.approve(body.shopId, body.proposalId, final);
    return p ? [200, { approved: true }] : [409, { error: "proposal expired or already used" }];
  } catch (e) {
    console.error("approve failed:", e.message);
    return [502, { error: "audit store unavailable" }];
  }
}
