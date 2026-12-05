// Khata Voice server: static files, the Gemini counter agent (ADK) and an optional Wispr Flow transcription proxy.
// The app starts and works offline-first without any key; cloud credentials only enable the agent.
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentEnabled } from "./agent/agent.js";
import { handleAgent, handleApprove, RateLimiter } from "./agent/routes.js";
import { createStore, MemoryStore } from "./agent/store.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const MEDIAPIPE = path.join(ROOT, "node_modules", "@mediapipe", "tasks-vision");
const WISPR_URL = "https://platform-api.wisprflow.ai/api/v1/dash/api";
const MAX_BODY = 12 * 1024 * 1024; // base64 WAV of up to ~60 s

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".task": "application/octet-stream",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()",
  "X-Frame-Options": "DENY",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
}

/** Resolve a URL path inside a base directory, refusing anything that escapes it. */
export function safeResolve(base, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes("\0")) return null;
  const full = path.normalize(path.join(base, decoded));
  const rel = path.relative(base, full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return full;
}

async function serveFile(res, file, req) {
  try {
    const st = await fs.stat(file);
    if (!st.isFile()) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
    const ext = path.extname(file).toLowerCase();
    const headers = {
      "Content-Type": TYPES[ext] || "application/octet-stream",
      "Content-Length": st.size,
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
    };
    res.writeHead(200, { ...SECURITY_HEADERS, ...headers });
    if (req.method === "HEAD") return res.end();
    const data = await fs.readFile(file);
    res.end(data);
  } catch {
    send(res, 404, "Not found", { "Content-Type": "text/plain" });
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error("Body too large"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function transcribe(req, res, env) {
  const key = env.WISPR_API_KEY;
  if (!key) return sendJson(res, 501, { error: "key not set", message: "WISPR_API_KEY is not set on the server. Use the browser speech engine." });
  let payload;
  try { payload = JSON.parse(await readBody(req, MAX_BODY)); }
  catch (e) { return sendJson(res, e.status || 400, { error: e.status === 413 ? "Audio too large" : "Invalid JSON" }); }
  if (typeof payload.audio !== "string" || !payload.audio) return sendJson(res, 400, { error: "audio (base64 WAV, 16 kHz) is required" });
  const language = Array.isArray(payload.language) ? payload.language.filter((l) => /^[a-z]{2}$/.test(l)).slice(0, 3) : [];
  const dictionary = Array.isArray(payload.dictionary) ? payload.dictionary.filter((w) => typeof w === "string").map((w) => w.slice(0, 40)).slice(0, 100) : [];
  const body = { audio: payload.audio, context: { app: { type: "other" }, dictionary_context: dictionary } };
  if (language.length) body.language = language;
  try {
    const r = await fetch(WISPR_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await r.text();
    let json;
    try { json = JSON.parse(text); } catch { json = null; }
    if (!r.ok) return sendJson(res, 502, { error: "Wispr request failed", status: r.status });
    return sendJson(res, 200, { text: json?.text ?? "", detected_language: json?.detected_language ?? null });
  } catch {
    return sendJson(res, 502, { error: "Could not reach Wispr Flow" });
  }
}

async function agentRoute(req, res, handler, deps) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "POST only" });
  // Cloud Run appends the caller address last, so earlier (spoofable) values are ignored.
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",").at(-1).trim();
  if (!deps.limiter.allow(ip)) return sendJson(res, 429, { error: "Too many requests. Wait a minute." });
  let body;
  try { body = JSON.parse(await readBody(req, MAX_BODY)); }
  catch (e) { return sendJson(res, e.status || 400, { error: "Invalid request body" }); }
  const [status, out] = await handler(body || {}, deps);
  return sendJson(res, status, out);
}

export function createApp(env = process.env, { store = new MemoryStore(), run } = {}) {
  const deps = { env, store, limiter: new RateLimiter() };
  if (run) Object.assign(deps, { run, enabled: true });
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const p = url.pathname;
    try {
      if (p === "/healthz") return sendJson(res, 200, { ok: true });
      if (p === "/api/config") return sendJson(res, 200, { wispr: Boolean(env.WISPR_API_KEY), agent: Boolean(run) || agentEnabled(env) });
      if (p === "/api/agent") return await agentRoute(req, res, handleAgent, deps);
      if (p === "/api/agent/approve") return await agentRoute(req, res, handleApprove, deps);
      if (p === "/api/transcribe") {
        if (req.method !== "POST") return sendJson(res, 405, { error: "POST only" });
        return await transcribe(req, res, env);
      }
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", { Allow: "GET, HEAD" });
      if (p.startsWith("/vendor/mediapipe/")) {
        const file = safeResolve(MEDIAPIPE, p.slice("/vendor/mediapipe/".length));
        return file ? await serveFile(res, file, req) : send(res, 403, "Forbidden", { "Content-Type": "text/plain" });
      }
      const file = safeResolve(PUBLIC, p === "/" ? "/index.html" : p);
      if (!file) return send(res, 403, "Forbidden", { "Content-Type": "text/plain" });
      return await serveFile(res, file, req);
    } catch {
      sendJson(res, 500, { error: "Server error" });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const store = await createStore(process.env);
  createApp(process.env, { store }).listen(port, "0.0.0.0", () => {
    console.log(`Khata Voice running on http://localhost:${port}`);
    console.log(agentEnabled(process.env) ? "Gemini counter agent: enabled" : "Gemini counter agent: off, offline parser is used");
    console.log(process.env.WISPR_API_KEY ? "Wispr Flow engine: enabled" : "Wispr Flow engine: off (WISPR_API_KEY not set), browser speech is used");
  });
}
