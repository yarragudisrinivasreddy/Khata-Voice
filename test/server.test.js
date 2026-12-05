import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createApp, safeResolve } from "../server.js";

async function withServer(env, fn) {
  const server = createApp(env);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise((r) => server.close(r)); }
}

test("serves the main screen without any secret key", async () => {
  await withServer({}, async (base) => {
    const r = await fetch(base + "/");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /text\/html/);
    const html = await r.text();
    assert.match(html, /Khata Voice/);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  });
});

test("serves JS modules and the MediaPipe wasm with correct types", async () => {
  await withServer({}, async (base) => {
    const js = await fetch(base + "/js/parser.js");
    assert.equal(js.status, 200);
    assert.match(js.headers.get("content-type"), /text\/javascript/);
    const wasm = await fetch(base + "/vendor/mediapipe/wasm/vision_wasm_internal.wasm");
    assert.equal(wasm.status, 200);
    assert.equal(wasm.headers.get("content-type"), "application/wasm");
    const bundle = await fetch(base + "/vendor/mediapipe/vision_bundle.mjs");
    assert.equal(bundle.status, 200);
  });
});

test("health and config endpoints", async () => {
  await withServer({}, async (base) => {
    assert.deepEqual(await (await fetch(base + "/healthz")).json(), { ok: true });
    assert.deepEqual(await (await fetch(base + "/api/config")).json(), { wispr: false, agent: false });
  });
  await withServer({ WISPR_API_KEY: "x" }, async (base) => {
    assert.deepEqual(await (await fetch(base + "/api/config")).json(), { wispr: true, agent: false });
  });
});

test("transcribe says 'key not set' instead of failing when there is no key", async () => {
  await withServer({}, async (base) => {
    const r = await fetch(base + "/api/transcribe", { method: "POST", body: "{}" });
    assert.equal(r.status, 501);
    assert.equal((await r.json()).error, "key not set");
    const g = await fetch(base + "/api/transcribe");
    assert.equal(g.status, 405);
  });
});

test("transcribe validates its input when a key exists", async () => {
  await withServer({ WISPR_API_KEY: "test" }, async (base) => {
    const bad = await fetch(base + "/api/transcribe", { method: "POST", body: "not json" });
    assert.equal(bad.status, 400);
    const missing = await fetch(base + "/api/transcribe", { method: "POST", body: JSON.stringify({}) });
    assert.equal(missing.status, 400);
  });
});

test("path traversal is refused", async () => {
  assert.equal(safeResolve("/srv/public", "/../secret"), null);
  assert.equal(safeResolve("/srv/public", "/%2e%2e/secret"), null);
  assert.equal(safeResolve("/srv/public", "/a%00b"), null);
  assert.equal(safeResolve("/srv/public", "/js/app.js"), path.normalize(path.join("/srv/public", "js/app.js")));
  await withServer({}, async (base) => {
    const r = await fetch(base + "/%2e%2e/package.json");
    assert.ok([403, 404].includes(r.status));
    const r2 = await fetch(base + "/vendor/mediapipe/%2e%2e/%2e%2e/%2e%2e/package.json");
    assert.ok([403, 404].includes(r2.status));
  });
});

test("unknown path is 404 and POST elsewhere is 405", async () => {
  await withServer({}, async (base) => {
    assert.equal((await fetch(base + "/nope.txt")).status, 404);
    assert.equal((await fetch(base + "/", { method: "POST" })).status, 405);
  });
});
