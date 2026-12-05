// Khata Voice: wires speech, silent lip mouthing and customer gestures into one ledger flow.
import { parseUtterance, matchCustomer, classifyReply, pickIndex } from "./parser.js";
import { Ledger, LocalStorageAdapter, formatINR, LARGE_AMOUNT } from "./ledger.js";
import { say, langCode } from "./i18n.js";
import { Recognizer, speak, NoiseMeter, WisprRecorder, speechSupported } from "./speech.js";
import { Vision } from "./vision.js";
import { LipProfile, prepare, rank, decide, MIN_SAMPLES } from "./lipmatch.js";
import { Composer, DIGITS, COMMANDS } from "./composer.js";
import { parseBill, propose, checkRules } from "./billing.js";
import { Shop, askAgent, approveProposal } from "./shop.js";
import { Trials, nextTarget } from "./trials.js";

const $ = (s) => document.querySelector(s);
const TAGS = { te: "te-IN", hi: "hi-IN", en: "en-IN" };
const NOISY = 0.55;
const DEMOS = [
  ["Ramesh ki 250 baki", "Add credit"],
  ["Ramesh 100 icchadu", "Payment"],
  ["Ramesh ki entha baki undi?", "Balance"],
  ["Aaj entha udhaar ichanu?", "Today"],
  ["Rajesh ki 300 baki", "Misheard name"],
  ["Venkat ki 6000 baki", "Large, new customer"],
  ["Ramesh khata 2 kilo rice, 1 oil packet", "Itemised bill"],
  ["Suresh khata 5 packet oil", "Triggers reorder"],
  ["reorder low stock", "Reorder"],
];

const ledger = new Ledger(new LocalStorageAdapter());
ledger.seedDemo();
const lips = new LipProfile();
const composer = new Composer([]);
const recognizer = new Recognizer();
const noise = new NoiseMeter();
const wispr = new WisprRecorder();

const shop = new Shop(document.querySelector("#shop"));
const trials = new Trials();

const S = {
  agent: false,
  busy: false,
  trial: null,
  lang: safeGet("kv-lang") || "te-IN",
  engine: "browser",
  wisprAvailable: false,
  pending: null,
  listening: false,
  wisprRecording: false,
  cam: null,
  silent: false,
  calibrate: true,
  token: null,
  rl: "en",
  peakNoise: 0,
};

function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
const code = () => langCode(S.lang);

// ---------- small UI helpers ----------
let toastTimer = 0;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3500);
}

function showHeard(text, dim = false) {
  const h = $("#heard");
  h.textContent = text;
  h.classList.toggle("dim", dim);
}

function reply(key, ...args) {
  const text = say(S.rl, key, ...args);
  const h = $("#heard");
  h.querySelectorAll(".replyline").forEach((n) => n.remove());
  const d = document.createElement("div");
  d.className = "replyline";
  d.textContent = text;
  h.append(d);
  speak(text, TAGS[S.rl] || "en-IN"); // spoken in the background; the screen never waits for it
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const typeLabel = (t) => (t === "credit" ? "udhaar (credit)" : "payment received");

function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function avatarTone(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `tone-${h % 5}`;
}

// ---------- ledger rendering ----------
function renderLedger() {
  const list = $("#ledgerList");
  list.textContent = "";
  const rows = ledger.list();
  const countEl = $("#ledgerCount");
  if (countEl) countEl.textContent = rows.length ? `${rows.length}` : "";

  if (!rows.length) {
    const empty = el("li", "bal-empty");
    empty.append(
      el("span", "bal-empty-title", "No customers yet"),
      el("span", "bal-empty-sub", "Say an entry or load sample customers.")
    );
    list.append(empty);
  }
  for (const r of rows) {
    const li = el("li", "bal-row");
    const avatar = el("span", `bal-avatar ${avatarTone(r.name)}`, initials(r.name));
    const meta = el("div", "bal-meta");
    const status =
      r.balance > 0 ? "Owes" : r.balance < 0 ? "Advance" : "Settled";
    meta.append(el("span", "bal-name", r.name), el("span", "bal-state", status));
    let amountText = "clear";
    let amountClass = "clear";
    if (r.balance > 0) {
      amountText = formatINR(r.balance);
      amountClass = "owes";
    } else if (r.balance < 0) {
      amountText = formatINR(-r.balance);
      amountClass = "advance";
    }
    const amount = el("b", `bal-amt ${amountClass}`, amountText);
    li.append(avatar, meta, amount);
    list.append(li);
  }

  const s = ledger.summary();
  const box = $("#todayBox");
  box.textContent = "";
  for (const [label, val] of [["Credit today", formatINR(s.credit)], ["Received", formatINR(s.payment)], ["Entries", String(s.count)]]) {
    const d = el("div");
    d.append(el("b", "", val), el("span", "", label));
    box.append(d);
  }

  const hist = $("#historyList");
  hist.textContent = "";
  const recent = ledger.recent(6);
  if (!recent.length) {
    hist.append(el("li", "hist-empty", "No activity yet"));
  }
  for (const e of recent) {
    const time = new Date(e.ts).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    const isCredit = e.type === "credit";
    const li = el("li", `hist-row ${isCredit ? "is-credit" : "is-payment"}`);
    const left = el("div", "hist-left");
    const meta = el("div", "hist-meta");
    meta.append(
      el("span", "hist-title", e.name),
      el("span", "hist-sub", `${isCredit ? "Credit" : "Payment"} · ${time}`)
    );
    left.append(
      el("span", `hist-dot ${isCredit ? "dot-credit" : "dot-payment"}`),
      meta
    );
    const amt = el("b", `hist-amt ${isCredit ? "owes" : "clear"}`, `${isCredit ? "+" : "−"}${formatINR(e.amount)}`);
    li.append(left, amt);
    hist.append(li);
  }
  composer.setNames(lipNames());
}

const lipNames = () => ledger.names().slice(0, 4);
const vocabTokens = () => [...lipNames(), ...DIGITS, ...COMMANDS];

function renderVocab() {
  const box = $("#vocab");
  box.textContent = "";
  for (const tok of vocabTokens()) {
    const n = lips.count(tok);
    const b = el("button", "chip" + (n >= MIN_SAMPLES ? " done" : ""));
    b.type = "button";
    b.setAttribute("aria-pressed", String(S.calibrate && S.token === tok));
    b.append(tok);
    const sm = el("small", "", `${n}/${MIN_SAMPLES}`);
    b.append(sm);
    b.onclick = () => { if (S.calibrate) { S.token = tok; renderVocab(); renderLipHelp(); } };
    box.append(b);
  }
  $("#mouth").disabled = !S.cam;
}

function renderLipHelp() {
  const help = $("#lipHelp");
  if (S.calibrate) {
    help.textContent = S.token
      ? `Hold the button and silently mouth "${S.token}" in your own language. Do it ${MIN_SAMPLES} times, then pick the next word.`
      : "Pick a word below, then hold the button and silently mouth it. Do it 3 times per word. Teach at least the customer names, the digits you need, add and yes.";
  } else {
    help.textContent = "Mouth the customer, then the digits, then add or paid. Example: Ramesh, 2, 5, 0, add. Mouth yes or no to confirm.";
  }
  $("#composer").hidden = S.calibrate;
}

// ---------- pending confirmation ----------
function renderPending() {
  const p = S.pending;
  const card = $("#confirmCard");
  const nameEl = $("#confirmName");
  card.hidden = !p;
  document.body.classList.toggle("is-confirming", Boolean(p));
  if (!p) {
    if (nameEl) nameEl.hidden = true;
    return;
  }
  card.classList.toggle("warn", p.kind === "entry" && (p.level === 2 || p.flags?.length > 0));
  const opts = $("#options");
  opts.textContent = "";
  $("#swap").hidden = p.kind !== "entry";
  $("#yes").hidden = p.kind !== "entry";
  if (p.kind === "entry") {
    $("#confirmEyebrow").textContent = p.level === 2 ? "Check the warning — confirm again" : p.isNew ? "New customer" : p.lines?.length ? "Confirm bill" : "Confirm";
    $("#swap").hidden = Boolean(p.lines?.length);
    if (nameEl) {
      nameEl.hidden = false;
      nameEl.textContent = p.name;
    }
    $("#confirmText").textContent = formatINR(p.amount);
    const before = ledger.balance(p.name);
    const after = before + (p.type === "credit" ? p.amount : -p.amount);
    $("#confirmSub").textContent = `${typeLabel(p.type)} · ${formatINR(before)} → ${formatINR(after)}`;
    for (const l of p.lines || []) opts.append(el("div", "bill-line", `${l.name} × ${l.qty} ${l.unit} = ${formatINR(l.total)}`));
    for (const f of p.flags || []) opts.append(el("div", "bill-flag", `⚠ ${f}`));
  } else if (p.kind === "pick") {
    $("#confirmEyebrow").textContent = "Which customer?";
    if (nameEl) nameEl.hidden = true;
    $("#confirmText").textContent = `“${p.candidate}”`;
    $("#confirmSub").textContent = "Tap one, say 1 or 2, or hold up fingers.";
    p.options.forEach((name, i) => {
      const b = el("button", "", `${i + 1} · ${name}`);
      b.type = "button";
      b.onclick = () => choose(i);
      opts.append(b);
    });
    const nb = el("button", "", `${p.options.length + 1} · New: ${p.candidate}`);
    nb.type = "button";
    nb.onclick = () => choose(p.options.length);
    opts.append(nb);
  } else if (p.kind === "amount") {
    $("#confirmEyebrow").textContent = "Amount needed";
    if (nameEl) {
      nameEl.hidden = false;
      nameEl.textContent = p.name;
    }
    $("#confirmText").textContent = "₹ ?";
    $("#confirmSub").textContent = "Say or type the amount, e.g. 250.";
  }
  requestAnimationFrame(() => {
    const focusBtn = $("#yes").hidden ? opts.querySelector("button") || $("#no") : $("#yes");
    if (focusBtn) focusBtn.focus({ preventScroll: true });
  });
}

function setPending(p) { S.pending = p; renderPending(); }

function cancel(silentMsg = false) {
  setPending(null);
  if (!silentMsg) reply("cancelled");
}

function choose(idx) {
  const p = S.pending;
  if (!p || p.kind !== "pick") return;
  const choice = idx >= p.options.length ? null : p.options[idx];
  setPending(null);
  p.then(choice);
}

function rulesFor(p) {
  return checkRules({
    type: p.type, amount: p.amount, name: p.name, balance: ledger.balance(p.name), recent: ledger.recent(20),
    lines: p.lines || [], stock: p.lines?.length ? shop.data.stock : null,
  });
}

function stageEntry({ name, type, amount, isNew, lines = [], proposalId = null }) {
  if (!amount) {
    setPending({ kind: "amount", name, type, isNew });
    reply("needAmount", name);
    return;
  }
  const p = { kind: "entry", name, type, amount, isNew, lines, proposalId, level: 1 };
  try { p.flags = rulesFor(p); } catch (e) { toast(e.message); return; }
  setPending(p);
  reply(isNew ? "confirmNew" : "confirm", name, formatINR(amount), type);
}

function confirmYes() {
  const p = S.pending;
  if (!p || p.kind !== "entry") return;
  if (p.flags?.length && p.level === 1) {
    p.level = 2;
    renderPending();
    reply("large", p.name, formatINR(p.amount));
    return;
  }
  try {
    const rec = ledger.record(p.name, p.type, p.amount);
    setPending(null);
    const bal = ledger.balance(rec.name);
    shop.recorded(rec, p.lines, bal);
    if (p.proposalId) {
      approveProposal({ shopId: shop.data.shopId, proposalId: p.proposalId, final: { customer: rec.name, type: rec.type } })
        .catch(() => toast("Saved on this phone. The cloud audit copy failed."));
    }
    renderLedger();
    renderVocab();
    if (bal > 0) reply("saved", rec.name, formatINR(bal), p.type);
    else if (bal === 0) reply("clear", rec.name);
    else reply("advance", rec.name, formatINR(-bal));
  } catch (e) {
    setPending(null);
    toast(e.message);
  }
}

// ---------- commands ----------
function startEntry(name, type, amount, extra = {}) {
  const m = matchCustomer(name, ledger.names());
  if (m.status === "none") { reply("needName"); return; }
  if (m.status === "match") return stageEntry({ ...extra, name: m.name, type, amount, isNew: false });
  if (m.status === "ambiguous") {
    setPending({
      kind: "pick", candidate: name, options: m.options,
      then: (choice) => stageEntry({ ...extra, name: choice || name, type, amount, isNew: choice === null }),
    });
    reply("pick", [...m.options, name].join(", "));
    return;
  }
  return stageEntry({ ...extra, name, type, amount, isNew: true });
}

function sayBalance(name) {
  const bal = ledger.balance(name);
  const canon = ledger.canonical(name) || name;
  if (bal > 0) reply("balance", canon, formatINR(bal));
  else reply("balanceZero", canon);
}

function doBalance(name) {
  const m = matchCustomer(name, ledger.names());
  if (m.status === "match") return sayBalance(m.name);
  if (m.status === "ambiguous") {
    setPending({ kind: "pick", candidate: name, options: m.options, then: (choice) => (choice ? sayBalance(choice) : reply("unknownCustomer", name)) });
    reply("pick", m.options.join(", "));
    return;
  }
  reply("unknownCustomer", name || "");
}

function doUndo() {
  const u = ledger.undoLast();
  if (u) shop.undone(u);
  renderLedger();
  if (!u) reply("nothingToUndo");
  else reply("undone", u.name, formatINR(u.amount));
}

function doSummary() {
  const s = ledger.summary();
  reply("summary", formatINR(s.credit), formatINR(s.payment), s.count);
}

async function handleText(raw) {
  const text = String(raw || "").trim();
  if (!text) return;
  showHeard(`“${text}”`);
  const p = parseUtterance(text);
  S.rl = p.lang !== "en" ? p.lang : code();
  const pend = S.pending;
  if (pend) {
    if (pend.kind === "pick") {
      const idx = pickIndex(text);
      if (idx && idx <= pend.options.length + 1) return choose(idx - 1);
      const m = matchCustomer(p.name, pend.options);
      if (m.status === "match") return choose(pend.options.indexOf(m.name));
      if (classifyReply(text) === "no") return cancel();
    } else if (pend.kind === "amount") {
      if (p.amount) return stageEntry({ ...pend, amount: p.amount });
      if (classifyReply(text) === "no") return cancel();
    } else {
      const r = classifyReply(text);
      if (r === "yes") return confirmYes();
      if (r === "no") return cancel();
    }
    setPending(null); // anything else is a fresh command
  }
  if (p.intent === "undo") return doUndo();
  if (S.agent && navigator.onLine) {
    const done = await viaAgent({ text });
    if (done) return;
  }
  return offline(text, p);
}

function offline(text, p) {
  if (/\b(reorder|re-order|low stock)\b/i.test(text)) return applyProposal({ kind: "reorder" });
  const bill = parseBill(text);
  if (bill) {
    try { return applyProposal(propose({ action: "bill", ...bill }, shop.context(ledger))); }
    catch (e) { toast(e.message); return; }
  }
  switch (p.intent) {
    case "summary": return doSummary();
    case "balance": return doBalance(p.name);
    case "credit":
    case "payment": return startEntry(p.name, p.intent, p.amount);
    default: return reply("notUnderstood");
  }
}

function applyProposal(r, proposalId = null) {
  if (r.kind === "entry" || r.kind === "bill") return startEntry(r.customer, r.type, r.amount, { lines: r.lines, proposalId });
  if (r.kind === "balance") return doBalance(r.customer);
  if (r.kind === "summary") return doSummary();
  if (r.kind === "reorder") {
    shop.render();
    $("#shop").scrollIntoView({ behavior: "smooth", block: "nearest" });
    toast($("#shop .reorder") ? "Reorder draft is ready for your approval." : "Nothing is low in stock.");
    return;
  }
  if (r.kind === "clarify") { showHeard(r.question); speak(r.question, TAGS[S.rl] || "en-IN"); }
}

/** Ask the Gemini agent. Returns false when it fails, so the caller can fall back to the offline parser. */
async function viaAgent(input) {
  if (S.busy) return true;
  S.busy = true;
  toast("Gemini agent is working…");
  try {
    const r = await askAgent({ ...input, shopId: shop.data.shopId, context: shop.context(ledger) });
    applyProposal(r.proposal, r.proposalId);
    return true;
  } catch (e) {
    toast(`Agent unavailable (${e.message}). Using the offline parser.`);
    return false;
  } finally {
    S.busy = false;
  }
}

async function onGeminiVoice() {
  const mic = $("#mic");
  if (!S.wisprRecording) {
    try {
      await wispr.start();
      S.wisprRecording = true;
      mic.classList.add("live");
      setMicLabel("Tap to send");
      showHeard("Listening (Gemini)…", true);
    } catch { toast("Microphone is not available."); }
    return;
  }
  S.wisprRecording = false;
  mic.classList.remove("live");
  setMicLabel("Speak");
  showHeard("Gemini is listening to your recording…", true);
  try {
    const audio = await wispr.stopToWav();
    S.rl = code();
    setPending(null);
    if (!(await viaAgent({ audio }))) showHeard("Type the entry, or switch the engine to Browser.", true);
  } catch { toast("Could not process the recording."); }
}

// ---------- speech ----------
function showNoise() { $("#noise").hidden = false; }

function setMicLabel(text) {
  const label = $("#micLabel");
  if (label) label.textContent = text;
  else {
    const mic = $("#mic");
    if (mic) mic.textContent = text;
  }
}

async function onMic() {
  if (S.engine === "gemini" && S.agent && !S.pending) return onGeminiVoice();
  if (S.engine === "wispr" && S.wisprAvailable) return onWispr();
  if (!speechSupported) { toast("This browser has no speech recognition. Use Chrome, or type, or try a sample."); return; }
  const mic = $("#mic");
  if (S.listening) { recognizer.stop(); return; }
  await noise.start();
  S.peakNoise = 0;
  S.listening = true;
  mic.classList.add("live");
  setMicLabel("Listening…");
  showHeard("Listening…", true);
  try {
    const r = await recognizer.listen(S.lang, (t) => showHeard(`“${t}”`, true));
    const unclear = r.confidence > 0 && r.confidence < 0.6;
    await handleText(r.text);
    if (S.peakNoise > NOISY || unclear) showNoise();
  } catch (e) {
    const why = e && e.reason;
    if (why === "not-allowed" || why === "service-not-allowed") toast("Microphone permission was blocked.");
    else if (why === "network") toast("Browser speech needs internet. Type, use a sample, or use silent mode.");
    else toast("I did not hear anything.");
    showHeard("“Ramesh ki 250 baki”", true);
    if (S.peakNoise > NOISY || why === "no-speech") showNoise();
  } finally {
    S.listening = false;
    mic.classList.remove("live");
    setMicLabel("Speak");
    noise.stop();
    $("#level").style.width = "0";
  }
}

async function onWispr() {
  const mic = $("#mic");
  if (!S.wisprRecording) {
    try {
      await wispr.start();
      S.wisprRecording = true;
      mic.classList.add("live");
      setMicLabel("Recording…");
      showHeard("Listening (Wispr Flow)…", true);
    } catch { toast("Microphone is not available."); }
    return;
  }
  S.wisprRecording = false;
  mic.classList.remove("live");
  setMicLabel("Speak");
  showHeard("Transcribing…", true);
  try {
    const r = await wispr.stopAndTranscribe({ language: S.lang.slice(0, 2), dictionary: ledger.names() });
    await handleText(r.text);
  } catch (e) {
    toast(e.message || "Wispr Flow request failed.");
    showHeard("“Ramesh ki 250 baki”", true);
  }
}

function meterLoop() {
  if (noise.stream) {
    const v = noise.value;
    S.peakNoise = Math.max(S.peakNoise, v);
    const bar = $("#level");
    bar.style.width = `${Math.round(v * 100)}%`;
    bar.classList.toggle("hot", v > NOISY);
  }
  requestAnimationFrame(meterLoop);
}

// ---------- camera, gestures, silent mode ----------
const GESTURE_LABEL = { confirm: "thumbs up (yes)", cancel: "open palm (no)", one: "1 finger", two: "2 fingers", three: "3 fingers" };

function handleSignal(sig) {
  if (S.trial?.channel === "gestures") return scoreTrial(sig);
  const p = S.pending;
  if (!p) { toast(`Gesture seen: ${GESTURE_LABEL[sig]}. Nothing to confirm right now.`); return; }
  toast(`Gesture: ${GESTURE_LABEL[sig]}`);
  if (sig === "cancel") return cancel();
  if (p.kind === "entry" && sig === "confirm") return confirmYes();
  if (p.kind === "pick") {
    const n = { one: 1, two: 2, three: 3 }[sig];
    if (n && n <= p.options.length + 1) return choose(n - 1);
  }
}

function setStageLive(on) {
  const stage = $("#stage");
  const live = $("#liveDot");
  const status = $("#camStatus");
  const btn = $("#camToggle");
  const ph = $("#stagePlaceholder");
  if (stage) stage.classList.toggle("is-live", on);
  if (live) live.hidden = !on;
  if (status) {
    status.textContent = on ? "Camera on" : "Camera off";
    status.classList.toggle("on", on);
  }
  if (btn) btn.setAttribute("aria-pressed", String(on));
  if (ph) {
    if (on) ph.hidden = true;
    else {
      ph.hidden = false;
      ph.querySelector("p").textContent = "Camera is off";
      ph.querySelector("span").textContent = "Tap the camera control to turn live video back on.";
    }
  }
}

function setVideoBlur(on) {
  const stage = $("#stage");
  const btn = $("#blurToggle");
  if (stage) stage.classList.toggle("is-blurred", on);
  if (btn) btn.setAttribute("aria-pressed", String(on));
  safeSet("kv-blur", on ? "on" : "off");
}

async function toggleCamera() {
  const btn = $("#camToggle"), status = $("#camStatus");
  if (S.cam) { stopCamera(); return; }
  if (btn) btn.disabled = true;
  if (status) { status.textContent = "Starting…"; status.classList.remove("on"); }
  const ph = $("#stagePlaceholder");
  if (ph) {
    ph.hidden = false;
    ph.querySelector("p").textContent = "Starting camera…";
    ph.querySelector("span").textContent = "Needed for lips, gestures and head shake. Allow permission when asked.";
  }
  const v = new Vision();
  try {
    await v.start($("#video"), $("#overlay"));
  } catch (e) {
    v.stop();
    setStageLive(false);
    if (status) status.textContent = "Camera unavailable";
    if (ph) {
      ph.querySelector("p").textContent = "Camera unavailable";
      ph.querySelector("span").textContent = "Needs permission, localhost or HTTPS, and MediaPipe models. Voice still works.";
    }
    toast("Camera or model could not start. It needs camera permission, localhost or HTTPS, and the MediaPipe model files. Voice still works.");
    console.warn("camera start failed", e);
    if (btn) btn.disabled = false;
    return;
  }
  S.cam = v;
  v.addEventListener("gesture", (e) => handleSignal(e.detail.signal));
  v.addEventListener("gesture-live", (e) => {
    const { signal, progress } = e.detail;
    $("#gestureText").textContent = signal ? `Gesture: ${GESTURE_LABEL[signal]}…` : "Gesture: none";
    $("#gestureBar").style.width = `${Math.round(progress * 100)}%`;
  });
  v.addEventListener("capturefull", () => endMouth());
  v.addEventListener("head-live", (e) => {
    const { yaw, roll, reversals, yawRange, rollRange } = e.detail;
    $("#headDebug").textContent =
      `yaw ${Math.round(yaw)}°, tilt ${Math.round(roll)}° · last 1.3 s: turns ${reversals}, yaw range ${Math.round(yawRange)}°, tilt range ${Math.round(rollRange)}°`;
  });
  v.addEventListener("headshake", () => {
    if (!S.pending) return;
    toast("Head shake seen: no");
    cancel();
  });
  setStageLive(true);
  if (btn) btn.disabled = false;
  $("#gestureChip").hidden = false;
  $("#headBox").hidden = false;
  $("#headToggle").checked = false;
  v.headEnabled = false;
  $("#headDebug").hidden = true;
  $("#silentBox").hidden = false;
  setVideoBlur(safeGet("kv-blur") === "on");
  renderVocab();
}

function stopCamera() {
  if (!S.cam) return;
  S.cam.stop();
  S.cam = null;
  setStageLive(false);
  $("#gestureChip").hidden = true;
  $("#headBox").hidden = true;
  $("#silentBox").hidden = true;
  setSilent(false);
  renderVocab();
}

function setSilent(on) {
  S.silent = on;
  $("#silentToggle").checked = on;
  $("#silentPanel").hidden = !on;
  if (on) { renderVocab(); renderLipHelp(); $("#composer").textContent = composer.preview(); }
}

async function enableSilent() {
  if (!S.cam) await toggleCamera();
  if (S.cam) {
    setSilent(true);
    setMode(lips.ready().length >= 2 ? "use" : "cal");
    $("#noise").hidden = true;
  }
}

function setMode(m) {
  S.calibrate = m === "cal";
  $("#modeCal").setAttribute("aria-pressed", String(S.calibrate));
  $("#modeUse").setAttribute("aria-pressed", String(!S.calibrate));
  if (S.calibrate && !S.token) S.token = vocabTokens().find((t) => lips.count(t) < MIN_SAMPLES) || null;
  renderVocab();
  renderLipHelp();
}

let mouthing = false;
function startMouth() {
  if (!S.cam || !S.silent || mouthing) return;
  if (S.calibrate && !S.token) { toast("Pick a word to teach first."); return; }
  mouthing = true;
  S.cam.beginCapture();
  $("#mouth").classList.add("active");
  $("#stage").classList.add("recording");
}

function endMouth() {
  if (!mouthing) return;
  mouthing = false;
  $("#mouth").classList.remove("active");
  $("#stage").classList.remove("recording");
  const data = prepare(S.cam.endCapture());
  if (!data) { toast("I did not see a clear mouth movement. Mouth a little bigger and hold the button for the whole word."); return; }
  if (S.calibrate) {
    lips.add(S.token, data);
    if (lips.count(S.token) >= MIN_SAMPLES) {
      const next = vocabTokens().find((t) => lips.count(t) < MIN_SAMPLES);
      S.token = next || S.token;
      if (!next) toast("All words taught. Switch to step 2 and try it.");
    }
    renderVocab();
    renderLipHelp();
    return;
  }
  const words = lips.ready();
  if (words.length < 2) { toast("Teach at least 2 words first (step 1)."); return; }
  const ranking = rank(data, lips.samples, words);
  const d = decide(ranking);
  if (S.trial?.channel === "lips") return scoreTrial(d.sure ? d.word : null);
  const res = $("#lipResult");
  if (!d.sure) {
    res.textContent = `Not sure (could be ${ranking.slice(0, 2).map((r) => r.word).join(" or ")}). Please mouth it again.`;
    return;
  }
  res.textContent = `Heard “${d.word}” (${Math.round(d.margin * 100)}% ahead of the next best).`;
  onSilentWord(d.word);
}

function onSilentWord(w) {
  S.rl = code();
  showHeard(`Mouthed: ${w}`);
  const p = S.pending;
  if (p && w === "yes") return p.kind === "entry" ? confirmYes() : undefined;
  if (p && w === "no") return cancel();
  if (p && p.kind === "pick" && DIGITS.includes(w)) { const n = Number(w); if (n >= 1 && n <= p.options.length + 1) return choose(n - 1); }
  if (w === "yes" || w === "no") { toast("Nothing to confirm right now."); return; }
  const r = composer.push(w);
  $("#composer").textContent = composer.preview();
  if (r.kind === "ignored") { toast(`Ignored: ${r.reason}.`); return; }
  if (r.kind === "entry") { $("#composer").textContent = composer.preview(); return startEntry(r.name, r.type, r.amount); }
  if (r.kind === "balance") { $("#composer").textContent = composer.preview(); return sayBalance(r.name); }
}

// ---------- accuracy trials ----------
function trialTargets(channel) {
  return channel === "gestures" ? Object.keys(GESTURE_LABEL) : lips.ready();
}

function showTrial(note = "") {
  const t = S.trial;
  const label = t ? (t.channel === "gestures" ? GESTURE_LABEL[t.target] : t.target) : null;
  $("#trialPrompt").textContent = t ? `${t.channel === "gestures" ? "Show" : "Mouth"}: ${label} ${note}` : "Not testing.";
  $("#trialStats").textContent = trials.report();
  $("#trialMiss").hidden = !t;
  $("#trialStop").hidden = !t;
}

function startTrial(channel) {
  const targets = trialTargets(channel);
  if (channel === "gestures" && !S.cam) return toast("Turn the camera on first.");
  if (channel === "lips" && (!S.cam || targets.length < 2)) return toast("Turn on silent mode and teach at least 2 words first.");
  if (channel === "lips") { setSilent(true); setMode("use"); }
  setPending(null);
  S.trial = { channel, target: nextTarget(targets, trials.rows, channel) };
  showTrial();
}

function scoreTrial(got) {
  const { channel, target } = S.trial;
  trials.add(channel, target, got);
  S.trial.target = nextTarget(trialTargets(channel), trials.rows, channel);
  showTrial(got === target ? "(last: correct)" : got ? "(last: wrong)" : "(last: not detected)");
}

// ---------- top bar ----------
function setAppBarVisible(on) {
  const bar = $("#appBar");
  const show = $("#showAppBar");
  if (!bar || !show) return;
  bar.dataset.visible = on ? "true" : "false";
  show.hidden = on;
  safeSet("kv-appbar", on ? "on" : "off");
}

// ---------- wiring ----------
function init() {
  $("#lang").value = S.lang;
  S.rl = code();
  setAppBarVisible(safeGet("kv-appbar") !== "off");
  const hideBar = $("#hideAppBar");
  const showBar = $("#showAppBar");
  if (hideBar) hideBar.addEventListener("click", () => setAppBarVisible(false));
  if (showBar) showBar.addEventListener("click", () => setAppBarVisible(true));
  $("#lang").addEventListener("change", (e) => { S.lang = e.target.value; safeSet("kv-lang", S.lang); S.rl = code(); });
  $("#mic").addEventListener("click", onMic);
  $("#typed").addEventListener("submit", (e) => { e.preventDefault(); const i = $("#typedInput"); const v = i.value; i.value = ""; handleText(v); });
  $("#yes").addEventListener("click", confirmYes);
  $("#no").addEventListener("click", () => cancel());
  $("#swap").addEventListener("click", () => {
    const p = S.pending;
    if (p && p.kind === "entry") { p.type = p.type === "credit" ? "payment" : "credit"; p.level = 1; renderPending(); }
  });
  $("#noiseBtn").addEventListener("click", enableSilent);
  $("#camToggle").addEventListener("click", toggleCamera);
  const blurBtn = $("#blurToggle");
  if (blurBtn) {
    blurBtn.addEventListener("click", () => {
      const stage = $("#stage");
      const on = !(stage && stage.classList.contains("is-blurred"));
      setVideoBlur(on);
      toast(on ? "Video blurred on this device." : "Video blur off.");
    });
  }
  $("#silentToggle").addEventListener("change", (e) => (e.target.checked ? enableSilent() : setSilent(false)));
  $("#headToggle").addEventListener("change", (e) => {
    if (S.cam) S.cam.headEnabled = e.target.checked;
    $("#headDebug").hidden = !e.target.checked;
  });
  $("#modeCal").addEventListener("click", () => setMode("cal"));
  $("#modeUse").addEventListener("click", () => setMode("use"));
  $("#backspace").addEventListener("click", () => { composer.backspace(); $("#composer").textContent = composer.preview(); });
  $("#lipClear").addEventListener("click", () => { lips.clear(); S.token = vocabTokens()[0]; renderVocab(); toast("Lip samples deleted."); });
  $("#undoBtn").addEventListener("click", () => { S.rl = code(); doUndo(); });
  $("#demoLoad").addEventListener("click", () => { ledger.seedDemo(true); shop.reset(); renderLedger(); renderVocab(); toast("Sample customers loaded."); });
  let armed = 0;
  $("#resetBtn").addEventListener("click", (e) => {
    if (!armed) { armed = 1; e.target.textContent = "Click again to clear"; setTimeout(() => { armed = 0; e.target.textContent = "Clear all data"; }, 3000); return; }
    armed = 0; e.target.textContent = "Clear all data";
    ledger.reset(); shop.reset(); setPending(null); renderLedger(); renderVocab(); toast("All data cleared.");
  });

  $("#trialGestures").addEventListener("click", () => startTrial("gestures"));
  $("#trialLips").addEventListener("click", () => startTrial("lips"));
  $("#trialMiss").addEventListener("click", () => S.trial && scoreTrial(null));
  $("#trialStop").addEventListener("click", () => { S.trial = null; showTrial(); });
  $("#trialCopy").addEventListener("click", () => navigator.clipboard.writeText(trials.report()).then(() => toast("Results copied.")).catch(() => toast("Copy failed. Select the text instead.")));
  $("#trialClear").addEventListener("click", () => { trials.clear(); S.trial = null; showTrial(); });
  showTrial();
  shop.render();

  const mouth = $("#mouth");
  mouth.addEventListener("pointerdown", (e) => { e.preventDefault(); mouth.setPointerCapture(e.pointerId); startMouth(); });
  mouth.addEventListener("pointerup", endMouth);
  mouth.addEventListener("pointercancel", endMouth);
  addEventListener("keydown", (e) => {
    if (e.code === "Space" && !e.repeat && S.silent && !/INPUT|TEXTAREA|BUTTON|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); startMouth(); }
  });
  addEventListener("keyup", (e) => { if (e.code === "Space") endMouth(); });

  const demos = $("#demos");
  for (const [text, label] of DEMOS) {
    const b = el("button", "chip", label);
    b.type = "button";
    b.title = text;
    b.addEventListener("click", () => { S.rl = code(); handleText(text); });
    demos.append(b);
  }
  const loud = el("button", "chip", "Loud shop");
  loud.type = "button";
  loud.addEventListener("click", () => { showNoise(); toast("Pretending the shop is loud. Switch to silent mode."); });
  demos.append(loud);

  fetch("/api/config").then((r) => r.json()).then((c) => {
    S.wisprAvailable = Boolean(c.wispr);
    S.agent = Boolean(c.agent);
    $("#engineWrap").hidden = !S.wisprAvailable && !S.agent;
    for (const o of $("#engine").options) o.hidden = (o.value === "wispr" && !S.wisprAvailable) || (o.value === "gemini" && !S.agent);
    if (S.agent) { S.engine = "gemini"; $("#engine").value = "gemini"; }
    $("#agentChip").textContent = S.agent ? "Gemini agent · lips on device" : "On device";
  }).catch(() => {});
  $("#engine").addEventListener("change", (e) => { S.engine = e.target.value; });

  S.token = vocabTokens()[0];
  renderLedger();
  renderVocab();
  renderLipHelp();
  renderPending();
  meterLoop();
  if (!speechSupported) showHeard("This browser has no speech recognition. Type below or tap a sample.", true);
  // Selling point: live video on by default (permission prompt may appear).
  toggleCamera();
}

init();

// Small hooks so the flow can be exercised in automated browser tests.
globalThis.__khata = { handleText, ledger, shop, trials, S, confirmYes, cancel, handleSignal, onSilentWord };
