// Deterministic shop core: catalogue, multi-item billing, rules, stock, reorders and receipts.
// Pure functions shared by the browser (offline) and the server (agent tools). No model output is trusted here.
import { tokenize, findAmount, matchCustomer } from "./parser.js";
import { formatINR, LARGE_AMOUNT, MAX_AMOUNT } from "./ledger.js";

export const CREDIT_LIMIT = 2000;
export const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
export const MAX_QTY = 1000;

export const CATALOG = Object.freeze([
  { id: "rice", name: "Rice", unit: "kg", price: 60, stock: 40, reorderAt: 10, reorderQty: 50, supplier: "Sri Balaji Traders", aliases: ["rice", "chawal", "biyyam", "చావల్", "బియ్యం", "चावल"] },
  { id: "sugar", name: "Sugar", unit: "kg", price: 45, stock: 20, reorderAt: 5, reorderQty: 25, supplier: "Sri Balaji Traders", aliases: ["sugar", "cheeni", "chini", "panchadara", "chakkera", "పంచదార", "చక్కెర", "चीनी", "शक्कर"] },
  { id: "dal", name: "Toor dal", unit: "kg", price: 140, stock: 15, reorderAt: 5, reorderQty: 20, supplier: "Sri Balaji Traders", aliases: ["toor dal", "dal", "daal", "pappu", "kandipappu", "కందిపప్పు", "పప్పు", "दाल"] },
  { id: "oil", name: "Oil packet", unit: "packet", price: 150, stock: 12, reorderAt: 8, reorderQty: 24, supplier: "Lakshmi Distributors", aliases: ["oil", "tel", "nune", "నూనె", "तेल"] },
  { id: "milk", name: "Milk packet", unit: "packet", price: 32, stock: 30, reorderAt: 10, reorderQty: 40, supplier: "Lakshmi Distributors", aliases: ["milk", "doodh", "paalu", "palu", "పాలు", "दूध"] },
  { id: "soap", name: "Soap", unit: "piece", price: 35, stock: 25, reorderAt: 6, reorderQty: 30, supplier: "Lakshmi Distributors", aliases: ["soap", "sabun", "sabbu", "సబ్బు", "साबुन"] },
]);

const UNIT_WORDS = new Set(["kg", "kgs", "kilo", "kilos", "kilogram", "packet", "packets", "pkt", "piece", "pieces", "pc", "litre", "liter", "కిలో", "కిలోలు", "ప్యాకెట్", "किलो", "पैकेट"]);
const BILL_FILLER = new Set(["khata", "khate", "mein", "me", "lo", "par", "pe", "aur", "and", "plus", "add", "bill", "likho", "rayi", "rasuko", "ki", "ke", "ka", "ko", "gariki", "garu", "ku", "baki", "baaki", "udhaar", "udhar", "credit", "please", "to", "for", "of", "account", "ఖాతా", "ఖాతాలో", "బాకీ", "खाता", "खाते", "में", "उधार", "बाकी", "और", "को", "के"]);
const HALF_WORDS = new Set(["half", "aadha", "adha", "ara", "అర", "आधा"]);

export const freshStock = () => Object.fromEntries(CATALOG.map((i) => [i.id, i.stock]));
export const findItem = (id) => CATALOG.find((i) => i.id === id) || null;

/** Resolve a free-text item name (any supported language) to a catalogue item. */
export function matchItem(text) {
  const t = tokenize(text).join(" ");
  if (!t) return null;
  return CATALOG.find((i) => i.id === t || i.name.toLowerCase() === t || i.aliases.includes(t))
    || CATALOG.find((i) => i.aliases.some((a) => ` ${t} `.includes(` ${a} `)))
    || null;
}

/** Offline parser for itemised credit: "Ramesh khata 2 kilo rice, 1 oil packet". Returns null when no item is heard. */
export function parseBill(text) {
  const tokens = tokenize(text);
  const used = new Set();
  const hits = [];
  for (let i = 0; i < tokens.length; i++) {
    for (const len of [2, 1]) {
      const phrase = tokens.slice(i, i + len).join(" ");
      const item = CATALOG.find((c) => c.aliases.includes(phrase));
      if (item && !used.has(i)) {
        for (let k = 0; k < len; k++) used.add(i + k);
        hits.push({ item, at: i });
        break;
      }
    }
  }
  if (!hits.length) return null;
  const lines = [];
  for (const { item, at } of hits) {
    let j = at - 1;
    while (j >= 0 && UNIT_WORDS.has(tokens[j])) used.add(j--);
    let qty = 1;
    if (j >= 0 && !used.has(j)) {
      if (HALF_WORDS.has(tokens[j])) { qty = 0.5; used.add(j); }
      else {
        const a = findAmount([tokens[j]]);
        if (a) { qty = a.value; used.add(j); }
      }
    }
    lines.push({ itemId: item.id, qty });
  }
  const name = tokens
    .filter((t, i) => !used.has(i) && !UNIT_WORDS.has(t) && !BILL_FILLER.has(t) && !findAmount([t]))
    .join(" ")
    .replace(/(^|\s)(\p{L})/gu, (m, s, c) => s + c.toUpperCase());
  return { customer: name || null, lines };
}

/** Price lines from the catalogue. Prices never come from the caller. */
export function priceLines(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 20) throw new Error("A bill needs 1 to 20 lines");
  const merged = new Map();
  for (const l of lines) {
    const item = findItem(l.itemId) || matchItem(l.item ?? "");
    if (!item) throw new Error(`Item not in catalogue: ${String(l.item ?? l.itemId).slice(0, 40)}`);
    const qty = Number(l.qty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > MAX_QTY) throw new Error(`Quantity for ${item.name} must be between 0 and ${MAX_QTY}`);
    merged.set(item.id, (merged.get(item.id) || 0) + qty);
  }
  const priced = [...merged].map(([id, qty]) => {
    const i = findItem(id);
    return { itemId: id, name: i.name, unit: i.unit, qty, price: i.price, total: Math.round(i.price * qty * 100) / 100 };
  });
  return { lines: priced, total: Math.round(priced.reduce((s, l) => s + l.total, 0) * 100) / 100 };
}

/** Shop rules. Any flag means the shopkeeper must confirm twice. */
export function checkRules({ type, amount, balance = 0, name, recent = [], lines = [], stock = null }, now = Date.now()) {
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) throw new Error("Amount must be between 1 and 1,00,00,000");
  const flags = [];
  if (amount > LARGE_AMOUNT) flags.push(`Large amount (above ${formatINR(LARGE_AMOUNT)})`);
  if (type === "credit" && balance + amount > CREDIT_LIMIT) flags.push(`Over credit limit of ${formatINR(CREDIT_LIMIT)}`);
  const dup = recent.some((e) => e.type === type && e.amount === amount && String(e.name).toLowerCase() === String(name).toLowerCase() && now - e.ts < DUPLICATE_WINDOW_MS);
  if (dup) flags.push("Looks like a repeat of a recent entry");
  if (stock) for (const l of lines) if (l.qty > (stock[l.itemId] ?? 0)) flags.push(`Only ${stock[l.itemId] ?? 0} ${l.unit} of ${l.name} in stock`);
  return flags;
}

/**
 * Build a proposal from interpreted intent plus shop context. Nothing is written here.
 * intent: {action: entry|bill|balance|summary|reorder|clarify, customer, type, amount, lines, question}
 */
export function propose(intent, context = {}, now = Date.now()) {
  const customers = Array.isArray(context.customers) ? context.customers : [];
  const names = customers.map((c) => c.name);
  const stock = context.stock || freshStock();
  if (intent.action === "clarify") return { kind: "clarify", question: String(intent.question || "Please say that again.").slice(0, 200) };
  if (intent.action === "summary") return { kind: "summary" };
  if (intent.action === "reorder") return { kind: "reorder", orders: reorderDrafts(stock) };
  const m = matchCustomer(intent.customer, names);
  if (m.status === "none") return { kind: "clarify", question: "Which customer?" };
  if (intent.action === "balance") return { kind: "balance", customer: m.name || intent.customer, match: m };
  let lines = [], amount = Number(intent.amount), type = intent.type === "payment" ? "payment" : "credit";
  if (intent.action === "bill") {
    ({ lines, total: amount } = priceLines(intent.lines));
    type = "credit";
  } else if (intent.action !== "entry") {
    return { kind: "clarify", question: "Please say that again." };
  }
  if (!Number.isFinite(amount) || amount <= 0) return { kind: "clarify", question: `How much for ${m.name || intent.customer}?` };
  const name = m.status === "match" ? m.name : String(intent.customer).trim().slice(0, 40);
  const balance = Number(customers.find((c) => c.name === name)?.balance) || 0;
  const flags = checkRules({ type, amount, balance, name, recent: context.recent || [], lines, stock: lines.length ? stock : null }, now);
  return { kind: lines.length ? "bill" : "entry", customer: name, match: m, type, amount, lines, flags };
}

export function applyStock(stock, lines, direction = -1) {
  const next = { ...stock };
  for (const l of lines) next[l.itemId] = Math.max(0, (next[l.itemId] ?? 0) + direction * l.qty);
  return next;
}

/** One draft order per supplier for items at or below their reorder level. */
export function reorderDrafts(stock) {
  const bySupplier = new Map();
  for (const i of CATALOG) {
    const have = stock[i.id] ?? i.stock;
    if (have > i.reorderAt) continue;
    if (!bySupplier.has(i.supplier)) bySupplier.set(i.supplier, []);
    bySupplier.get(i.supplier).push({ itemId: i.id, name: i.name, unit: i.unit, have, order: i.reorderQty });
  }
  return [...bySupplier].map(([supplier, items]) => ({
    supplier, items,
    text: `Namaste ${supplier}, please send:\n${items.map((x) => `- ${x.name}: ${x.order} ${x.unit}`).join("\n")}\nThank you.`,
  }));
}

export function receiptText({ customer, type, amount, lines = [], balance }, now = Date.now()) {
  const date = new Date(now).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const rows = lines.map((l) => `- ${l.name} x ${l.qty} ${l.unit} = ${formatINR(l.total)}`);
  const head = type === "payment" ? `Payment received: ${formatINR(amount)}` : `Added to khata: ${formatINR(amount)}`;
  const due = balance > 0 ? `Balance due: ${formatINR(balance)}` : balance < 0 ? `Advance with shop: ${formatINR(-balance)}` : "Nothing pending";
  return [`Khata receipt, ${date}`, `Customer: ${customer}`, ...rows, head, due].join("\n");
}

/** Opens WhatsApp with the text filled in. The shopkeeper picks the contact and presses send. */
export const whatsappLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
