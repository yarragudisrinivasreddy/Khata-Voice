// Proposals and the approved-transaction audit trail. Firestore in production, memory otherwise.
import { randomUUID } from "node:crypto";

const TTL_MS = 10 * 60 * 1000;

export class MemoryStore {
  constructor(now = () => Date.now()) { this.now = now; this.proposals = new Map(); this.audit = []; }
  async createProposal(shopId, proposal) {
    for (const [k, v] of this.proposals) if (this.now() - v.createdAt > TTL_MS) this.proposals.delete(k);
    if (this.proposals.size > 5000) this.proposals.delete(this.proposals.keys().next().value);
    const id = randomUUID();
    this.proposals.set(id, { shopId, proposal, createdAt: this.now() });
    return id;
  }
  /** Approve exactly once. Returns the proposal, or null if unknown, expired, used or from another shop. */
  async approve(shopId, id, final = {}) {
    const p = this.proposals.get(id);
    if (!p || p.shopId !== shopId || this.now() - p.createdAt > TTL_MS) return null;
    this.proposals.delete(id);
    const approved = { ...p.proposal, ...final };
    this.audit.push({ id, shopId, ...approved, approvedAt: this.now() });
    return approved;
  }
}

export class FirestoreStore {
  constructor(db, now = () => Date.now()) { this.db = db; this.now = now; }
  doc(shopId, coll, id) { return this.db.collection("shops").doc(shopId).collection(coll).doc(id); }
  async createProposal(shopId, proposal) {
    const id = randomUUID();
    await this.doc(shopId, "proposals", id).set({ proposal: JSON.stringify(proposal), createdAt: this.now() });
    return id;
  }
  async approve(shopId, id, final = {}) {
    const ref = this.doc(shopId, "proposals", id);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const { proposal, createdAt } = snap.data();
      if (this.now() - createdAt > TTL_MS) return null;
      tx.delete(ref);
      const approved = { ...JSON.parse(proposal), ...final };
      tx.set(this.doc(shopId, "audit", id), { proposal: JSON.stringify(approved), createdAt, approvedAt: this.now() });
      return approved;
    });
  }
}

/** Client settings. FIRESTORE_DATABASE picks a named Native database when the default one is not usable. */
export const firestoreOptions = (env) => ({
  projectId: env.GOOGLE_CLOUD_PROJECT,
  ...(env.FIRESTORE_DATABASE ? { databaseId: env.FIRESTORE_DATABASE } : {}),
});

export async function createStore(env) {
  if (env.USE_FIRESTORE !== "true") return new MemoryStore();
  const { Firestore } = await import("@google-cloud/firestore");
  return new FirestoreStore(new Firestore(firestoreOptions(env)));
}
