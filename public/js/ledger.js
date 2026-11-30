// Customer credit ledger. Pure logic with a pluggable storage adapter so it is testable in Node.

export const MAX_AMOUNT = 10_000_000;
export const LARGE_AMOUNT = 5000;

export function formatINR(n) {
  const v = Math.round(Number(n) * 100) / 100;
  return "₹" + new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(v);
}

export class MemoryStorage {
  constructor(initial = null) { this.data = initial; }
  load() { return this.data; }
  save(data) { this.data = JSON.parse(JSON.stringify(data)); }
}

export class LocalStorageAdapter {
  constructor(key = "khata-voice-ledger-v1") { this.key = key; }
  load() {
    try { return JSON.parse(globalThis.localStorage.getItem(this.key) || "null"); } catch { return null; }
  }
  save(data) {
    try { globalThis.localStorage.setItem(this.key, JSON.stringify(data)); } catch { /* storage full or blocked: keep working in memory */ }
  }
}

export class Ledger {
  constructor(storage = new MemoryStorage(), now = () => Date.now()) {
    this.storage = storage;
    this.now = now;
    const d = storage.load();
    this.customers = d && Array.isArray(d.customers) ? d.customers : [];
    this.seq = d && Number.isInteger(d.seq) ? d.seq : 0;
    this.demoSeeded = !!(d && d.demoSeeded);
  }

  _save() { this.storage.save({ customers: this.customers, seq: this.seq, demoSeeded: this.demoSeeded }); }

  names() { return this.customers.map((c) => c.name); }

  canonical(name) {
    const n = String(name ?? "").trim().toLowerCase();
    const c = this.customers.find((x) => x.name.toLowerCase() === n);
    return c ? c.name : null;
  }

  addCustomer(name) {
    const clean = String(name ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (!clean) throw new Error("Customer name is empty");
    const existing = this.canonical(clean);
    if (existing) return existing;
    this.customers.push({ name: clean, entries: [] });
    this._save();
    return clean;
  }

  record(name, type, amount) {
    if (type !== "credit" && type !== "payment") throw new Error("Type must be credit or payment");
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > MAX_AMOUNT) throw new Error("Amount must be between 1 and 1,00,00,000");
    const canon = this.addCustomer(name);
    const c = this.customers.find((x) => x.name === canon);
    const entry = { id: ++this.seq, type, amount: amt, ts: this.now() };
    c.entries.push(entry);
    this._save();
    return { ...entry, name: canon };
  }

  balance(name) {
    const canon = this.canonical(name);
    if (!canon) return 0;
    const c = this.customers.find((x) => x.name === canon);
    return c.entries.reduce((s, e) => s + (e.type === "credit" ? e.amount : -e.amount), 0);
  }

  list() {
    return this.customers
      .map((c) => ({ name: c.name, balance: this.balance(c.name) }))
      .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance) || a.name.localeCompare(b.name));
  }

  all() {
    return this.customers
      .flatMap((c) => c.entries.map((e) => ({ ...e, name: c.name })))
      .sort((a, b) => b.id - a.id);
  }

  recent(n = 8) { return this.all().slice(0, n); }

  undoLast() {
    const last = this.all()[0];
    if (!last) return null;
    const c = this.customers.find((x) => x.name === last.name);
    c.entries = c.entries.filter((e) => e.id !== last.id);
    this._save();
    return last;
  }

  summary(at = this.now()) {
    const d = new Date(at);
    d.setHours(0, 0, 0, 0);
    const start = d.getTime();
    const end = start + 86_400_000;
    let credit = 0, payment = 0, count = 0;
    for (const e of this.all()) {
      if (e.ts < start || e.ts >= end) continue;
      count++;
      if (e.type === "credit") credit += e.amount; else payment += e.amount;
    }
    return { credit, payment, count };
  }

  seedDemo(force = false) {
    if (force) { this.customers = []; this.seq = 0; }
    else if (this.customers.length || this.demoSeeded) return false;
    const t = this.now();
    const day = 86_400_000;
    const add = (n, type, amt, ago) => {
      const c = this.customers.find((x) => x.name === n) || (this.customers.push({ name: n, entries: [] }), this.customers.at(-1));
      c.entries.push({ id: ++this.seq, type, amount: amt, ts: t - ago * day });
    };
    add("Ramesh", "credit", 450, 6); add("Ramesh", "payment", 100, 2);
    add("Rakesh", "credit", 1200, 4);
    add("Lakshmi", "credit", 300, 5); add("Lakshmi", "payment", 300, 1);
    add("Suresh", "credit", 80, 3);
    this.demoSeeded = true;
    this._save();
    return true;
  }

  reset() {
    this.customers = [];
    this.seq = 0;
    this.demoSeeded = true; // an empty ledger after reset must not be re-seeded on reload
    this._save();
  }
}
