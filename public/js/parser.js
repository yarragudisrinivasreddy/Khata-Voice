// Rule-based parser for kirana ledger utterances in Telugu, Hindi and English.
// Works on text in Latin, Devanagari or Telugu script. Pure functions, no DOM.

const DIGIT_MAP = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
  "౦": "0", "౧": "1", "౨": "2", "౩": "3", "౪": "4", "౫": "5", "౬": "6", "౭": "7", "౮": "8", "౯": "9",
};

const set = (...words) => new Set(words);

const CREDIT = set(
  "udhaar", "udhar", "uddhar", "udhari", "baki", "baaki", "bakaya", "credit", "due", "owes", "borrowed", "add", "debit",
  "అప్పు", "బాకీ", "బాకి", "उधार", "उधारी", "बाकी", "बाकि", "बाक़ी",
);
const PAYMENT = set(
  "icchadu", "ichadu", "icchindi", "icchaaru", "ichharu", "icchanu", "diya", "diye", "diyaa", "paid", "pay", "payment",
  "received", "jama", "joma", "deposit", "returned", "settled",
  "ఇచ్చాడు", "ఇచ్చారు", "ఇచ్చింది", "జమ", "చెల్లించాడు", "दिया", "दिए", "दिये", "जमा", "चुकाया", "भुगतान",
);
const QUESTION = set(
  "entha", "enta", "kitna", "kitni", "kitne", "balance", "total", "pending", "outstanding", "owe", "how", "much",
  "ఎంత", "कितना", "कितनी", "कितने",
);
const TODAY = set("aaj", "today", "roju", "ee", "eeroju", "ఈ", "రోజు", "ఈరోజు", "आज", "summary");
const UNDO = set("undo", "radd", "teseyi", "తీసేయి", "हटाओ", "रद्द");
const YES = set(
  "yes", "yeah", "yep", "haan", "han", "ha", "haa", "ok", "okay", "sahi", "correct", "right", "thik", "theek",
  "avunu", "aunu", "avnu", "అవును", "హా", "हाँ", "हां", "सही", "ठीक",
);
const NO = set(
  "no", "nope", "nahi", "nahin", "cancel", "kaadu", "kadu", "vaddu", "వద్దు", "కాదు", "नहीं", "नही", "गलत", "galat",
);
// Words that are never part of a customer name.
const FILLER = set(
  "ki", "ke", "ka", "ko", "ne", "se", "gariki", "garu", "ku", "ni", "rupees", "rupee", "rupaye", "rupayalu", "rs", "inr",
  "for", "of", "to", "the", "is", "what", "s", "whats", "show", "me", "my", "has", "hai", "hain", "undi", "vundi", "ichanu", "ichaanu", "kya", "ra", "please",
  "kitna", "diya", "anta", "aur", "and", "he", "she", "his", "her",
  "కి", "కు", "గారికి", "గారు", "రూపాయలు", "ఉంది", "का", "की", "के", "को", "ने", "रुपये", "रूपये", "है", "हैं",
);

const UNITS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10,
  bees: 20, tees: 30, chalis: 40, pachaas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90,
  okati: 1, rendu: 2, moodu: 3, nalugu: 4, aidu: 5, aaru: 6, edu: 7, enimidi: 8, tommidi: 9, padi: 10,
  iravai: 20, muppai: 30, nalubhai: 40, yabhai: 50, aravai: 60, debbhai: 70, enabhai: 80, tombhai: 90,
};
const SCALE = {
  hundred: 100, sau: 100, vanda: 100, vandala: 100, vandalu: 100,
  thousand: 1000, hazaar: 1000, hazar: 1000, veyyi: 1000, veyyila: 1000, k: 1000,
};
const HALF = { dhai: 2.5, dedh: 1.5, adhai: 2.5 };

export function detectScript(text) {
  const s = String(text ?? "");
  if (/[ఀ-౿]/.test(s)) return "te";
  if (/[ऀ-ॿ]/.test(s)) return "hi";
  return "en";
}

export function normalize(text) {
  let t = String(text ?? "").toLowerCase();
  t = t.replace(/[०-९౦-౯]/g, (d) => DIGIT_MAP[d]);
  t = t.replace(/₹/g, " rupees ");
  while (/(\d),(\d)/.test(t)) t = t.replace(/(\d),(\d)/g, "$1$2");
  t = t.replace(/[^\p{L}\p{M}\p{N}.\s]/gu, " ");
  t = t.replace(/(?<!\d)\.|\.(?!\d)/g, " ");
  return t.replace(/\s+/g, " ").trim();
}

export function tokenize(text) {
  const n = normalize(text);
  return n ? n.split(" ") : [];
}

function readNumberWords(tokens, start) {
  let total = 0, current = 0, prev = null, seenHundred = false;
  const used = [];
  for (let j = start; j < tokens.length; j++) {
    const w = tokens[j];
    if (w in HALF) { current = HALF[w]; prev = null; used.push(j); continue; }
    if (w in SCALE) {
      const s = SCALE[w];
      if (s === 100) { current = (current || 1) * 100; seenHundred = true; }
      else { total += (current || 1) * s; current = 0; seenHundred = false; }
      prev = null; used.push(j); continue;
    }
    const v = UNITS[w];
    if (v === undefined) break;
    // Colloquial "two fifty" means 250.
    if (v >= 20 && v % 10 === 0 && prev !== null && prev >= 1 && prev <= 9 && !seenHundred && current === prev) current = prev * 100 + v;
    else current += v;
    prev = v; used.push(j);
  }
  return used.length ? { value: total + current, indexes: used } : null;
}

export function findAmount(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (/^\d+(\.\d+)?$/.test(tokens[i])) {
      let value = Number(tokens[i]);
      const indexes = [i];
      const next = tokens[i + 1];
      if (next !== undefined && next in SCALE && next !== "k") { value *= SCALE[next]; indexes.push(i + 1); }
      return { value, indexes };
    }
    if (/^\d+k$/.test(tokens[i])) return { value: parseInt(tokens[i], 10) * 1000, indexes: [i] };
  }
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i];
    if (w in UNITS || w in SCALE || w in HALF) {
      const r = readNumberWords(tokens, i);
      if (r && r.value > 0) return r;
    }
  }
  return null;
}

export function parseAmount(text) {
  const a = findAmount(tokenize(text));
  return a ? a.value : null;
}

const hasAny = (tokens, words) => tokens.some((t) => words.has(t));
const titleCase = (s) => s.replace(/(^|\s)(\p{L})/gu, (m, sp, ch) => sp + ch.toUpperCase());

/**
 * Turn a transcript into an intent.
 * intents: credit | payment | balance | summary | undo | unknown
 */
export function parseUtterance(text) {
  const tokens = tokenize(text);
  const lang = detectScript(text);
  const out = { intent: "unknown", name: null, amount: null, lang, raw: String(text ?? ""), tokens };
  if (!tokens.length) return out;

  if (hasAny(tokens, UNDO)) return { ...out, intent: "undo" };

  const amount = findAmount(tokens);
  const skip = new Set(amount ? amount.indexes : []);
  const nameTokens = tokens.filter((t, i) => {
    if (skip.has(i)) return false;
    if (/^\d+(\.\d+)?$/.test(t)) return false;
    return !(CREDIT.has(t) || PAYMENT.has(t) || QUESTION.has(t) || TODAY.has(t) || YES.has(t) || NO.has(t) || FILLER.has(t));
  });
  const name = nameTokens.length ? titleCase(nameTokens.join(" ")) : null;
  const isCredit = hasAny(tokens, CREDIT);
  const isPayment = hasAny(tokens, PAYMENT);
  const isQuestion = hasAny(tokens, QUESTION);
  const isToday = hasAny(tokens, TODAY);

  out.name = name;
  out.amount = amount ? amount.value : null;

  if (isToday && !amount && !name) return { ...out, intent: "summary" };
  if (amount && isPayment && !isQuestion) return { ...out, intent: "payment" };
  if (amount && (isCredit || !isQuestion)) return { ...out, intent: "credit" };
  if (!amount && name && (isQuestion || isCredit)) return { ...out, intent: "balance" };
  if (!amount && name && !isPayment) return { ...out, intent: "balance" };
  return out;
}

export function classifyReply(text) {
  const tokens = tokenize(text);
  const yes = hasAny(tokens, YES), no = hasAny(tokens, NO);
  if (yes && !no) return "yes";
  if (no && !yes) return "no";
  return null;
}

/** "one", "2", "rendu" -> 1..9, otherwise null. Used to choose between options. */
export function pickIndex(text) {
  const v = parseAmount(text);
  return Number.isInteger(v) && v >= 1 && v <= 9 ? v : null;
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

export function similarity(a, b) {
  const x = String(a).toLowerCase().replace(/\s+/g, "");
  const y = String(b).toLowerCase().replace(/\s+/g, "");
  if (!x && !y) return 1;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

/**
 * Match a spoken name to saved customers.
 * status: match (one confident customer) | ambiguous (several close) | new (nothing close) | none (no name heard)
 */
export function matchCustomer(candidate, customers) {
  if (!candidate) return { status: "none" };
  const scored = customers
    .map((c) => ({ name: c, score: similarity(candidate, c) }))
    .filter((x) => x.score >= 0.6)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return { status: "new", name: candidate };
  const [top, second] = scored;
  if (top.score >= 0.8 && (!second || top.score - second.score >= 0.1)) return { status: "match", name: top.name };
  return { status: "ambiguous", options: scored.slice(0, 3).map((x) => x.name), name: candidate };
}
