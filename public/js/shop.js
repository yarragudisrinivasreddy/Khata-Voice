// Browser side of the shop: stock, bills, receipts, supplier drafts and the agent calls.
import { CATALOG, freshStock, applyStock, reorderDrafts, receiptText, whatsappLink } from "./billing.js";
import { formatINR } from "./ledger.js";

const KEY = "kv-shop-v1";

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || "null");
    if (d && d.stock && d.bills && d.shopId) return d;
  } catch { /* start fresh */ }
  return { shopId: crypto.randomUUID(), stock: freshStock(), bills: {} };
}

export class Shop {
  constructor(root) { this.root = root; this.data = load(); this.receipt = null; this.save(); }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* keep in memory */ } }

  context(ledger) {
    return {
      customers: ledger.list(),
      recent: ledger.recent(20).map(({ name, type, amount, ts }) => ({ name, type, amount, ts })),
      stock: this.data.stock,
    };
  }

  /** Call after the ledger saved an approved entry. */
  recorded(entry, lines, balance) {
    if (lines?.length) {
      this.data.stock = applyStock(this.data.stock, lines);
      this.data.bills[entry.id] = lines;
      this.save();
    }
    this.receipt = receiptText({ customer: entry.name, type: entry.type, amount: entry.amount, lines, balance });
    this.render();
  }

  undone(entry) {
    const lines = this.data.bills[entry.id];
    if (lines) {
      this.data.stock = applyStock(this.data.stock, lines, 1);
      delete this.data.bills[entry.id];
      this.save();
    }
    this.receipt = null;
    this.render();
  }

  reset() { this.data = { ...this.data, stock: freshStock(), bills: {} }; this.receipt = null; this.save(); this.render(); }

  render() {
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const link = (text, href) => { const a = el("a", "wa", text); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
    const box = this.root;
    box.textContent = "";
    if (this.receipt) {
      const r = el("div", "shop-card");
      r.append(el("p", "eyebrow", "Receipt ready"), el("pre", "receipt", this.receipt), link("Send on WhatsApp", whatsappLink(this.receipt)));
      box.append(r);
    }
    for (const order of reorderDrafts(this.data.stock)) {
      const c = el("div", "shop-card reorder");
      c.append(el("p", "eyebrow", `Reorder draft · ${order.supplier}`), el("pre", "receipt", order.text));
      const row = el("div", "row");
      row.append(link("Approve & open WhatsApp", whatsappLink(order.text)));
      const got = el("button", "ghost", "Stock received");
      got.type = "button";
      got.onclick = () => {
        for (const i of order.items) this.data.stock[i.itemId] = (this.data.stock[i.itemId] || 0) + i.order;
        this.save(); this.render();
      };
      row.append(got);
      c.append(row);
      box.append(c);
    }
    const s = el("div", "shop-card");
    s.append(el("p", "eyebrow", "Stock and prices"));
    const ul = el("ul", "stock");
    for (const i of CATALOG) {
      const have = this.data.stock[i.id] ?? 0;
      const li = el("li", have <= i.reorderAt ? "low" : "");
      li.append(el("span", "", `${i.name} · ${formatINR(i.price)}/${i.unit}`), el("b", "", `${have} ${i.unit}`));
      ul.append(li);
    }
    s.append(ul);
    box.append(s);
  }
}

async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

export const askAgent = (body) => post("/api/agent", body);
export const approveProposal = (body) => post("/api/agent/approve", body);
