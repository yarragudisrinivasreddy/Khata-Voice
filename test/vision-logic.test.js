import test from "node:test";
import assert from "node:assert/strict";
import { prepare, rank, decide, evaluate, frameFeatures, D, T } from "../public/js/lipmatch.js";
import { Composer } from "../public/js/composer.js";
import { GestureHold, countFingers, toSignal, HeadShake } from "../public/js/gestures.js";

// --- synthetic mouthing: each word is a distinct direction in lip space, shaped by a bump over time
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function makeWord(dirs, wi, r) {
  const pre = 4 + Math.floor(r() * 5), act = 14 + Math.floor(r() * 14), post = 3 + Math.floor(r() * 5);
  const frames = [];
  for (let t = 0; t < pre + act + post; t++) {
    const u = (t - pre) / act;
    const amp = u >= 0 && u <= 1 ? Math.sin(Math.PI * u) * (0.9 + r() * 0.2) : 0;
    const f = new Float32Array(D);
    for (let d = 0; d < D; d++) f[d] = dirs[wi][d] * amp + (r() - 0.5) * 0.01;
    frames.push(f);
  }
  return frames;
}

test("lip matcher separates distinct synthetic words despite timing differences", () => {
  const r = rng(7);
  const words = ["ramesh", "two", "five", "add", "yes", "no"];
  const dirs = words.map(() => Float32Array.from({ length: D }, () => r() - 0.5));
  const samples = [];
  for (let w = 0; w < words.length; w++) for (let k = 0; k < 5; k++) samples.push({ word: words[w], data: prepare(makeWord(dirs, w, r)) });
  assert.ok(samples.every((s) => s.data && s.data.length === T * D));
  const ev = evaluate(samples, words);
  assert.ok(ev.accuracy >= 0.95, `accuracy ${ev.accuracy}`);
  const q = prepare(makeWord(dirs, 3, r));
  const d = decide(rank(q, samples, words));
  assert.equal(d.word, "add");
  assert.equal(d.sure, true);
});

test("a still mouth is rejected and too-short clips are rejected", () => {
  assert.equal(prepare(Array.from({ length: 30 }, () => new Float32Array(D))), null);
  assert.equal(prepare(Array.from({ length: 3 }, () => new Float32Array(D))), null);
});

test("decide refuses a close call", () => {
  const d = decide([{ word: "a", d: 1.0 }, { word: "b", d: 1.05 }]);
  assert.equal(d.sure, false);
  assert.deepEqual(decide([]), { word: null, margin: 0, sure: false });
});

test("frameFeatures is invariant to head position and scale", () => {
  const base = Array.from({ length: 478 }, (_, i) => ({ x: 0.5 + 0.002 * (i % 9), y: 0.5 + 0.002 * (i % 7), z: 0 }));
  base[33] = { x: 0.4, y: 0.4, z: 0 };
  base[263] = { x: 0.6, y: 0.4, z: 0 };
  const moved = base.map((p) => ({ x: p.x * 0.5 + 0.2, y: p.y * 0.5 + 0.1, z: 0 })); // half size, shifted
  const a = frameFeatures(base, 640, 480), b = frameFeatures(moved, 640, 480);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-4, `index ${i}`);
});

test("composer builds an entry from mouthed words", () => {
  const c = new Composer(["Ramesh", "Rakesh"]);
  assert.equal(c.push("Ramesh").kind, "partial");
  assert.equal(c.push("2").kind, "partial");
  assert.equal(c.push("5").kind, "partial");
  assert.equal(c.push("0").kind, "partial");
  assert.equal(c.preview(), "Ramesh · ₹250…");
  assert.deepEqual(c.push("add"), { kind: "entry", name: "Ramesh", amount: 250, type: "credit" });
  assert.equal(c.name, null, "resets after an entry");
});

test("composer handles payments, balance and bad order", () => {
  const c = new Composer(["Ramesh"]);
  assert.equal(c.push("add").kind, "ignored");
  c.push("Ramesh"); c.push("1"); c.push("0"); c.push("0");
  assert.deepEqual(c.push("paid"), { kind: "entry", name: "Ramesh", amount: 100, type: "payment" });
  c.push("Ramesh");
  assert.deepEqual(c.push("total"), { kind: "balance", name: "Ramesh" });
  assert.equal(c.push("total").kind, "ignored");
  c.push("Ramesh"); c.push("9");
  c.backspace();
  assert.equal(c.digits, "");
  for (let i = 0; i < 7; i++) c.push("1");
  assert.equal(c.digits.length, 6);
});

// --- gestures
function hand({ index, middle, ring, pinky, thumb }) {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  lm[0] = { x: 0.5, y: 0.9 };
  lm[5] = { x: 0.45, y: 0.6 }; lm[17] = { x: 0.6, y: 0.65 };
  const set = (tip, pip, up) => { lm[pip] = { x: 0.5, y: 0.5 }; lm[tip] = { x: 0.5, y: up ? 0.3 : 0.6 }; };
  set(8, 6, index); set(12, 10, middle); set(16, 14, ring); set(20, 18, pinky);
  lm[3] = { x: 0.40, y: 0.62 };
  lm[4] = thumb ? { x: 0.28, y: 0.55 } : { x: 0.47, y: 0.63 };
  return lm;
}

test("finger counting", () => {
  assert.equal(countFingers(hand({ index: true, middle: false, ring: false, pinky: false, thumb: false })), 1);
  assert.equal(countFingers(hand({ index: true, middle: true, ring: false, pinky: false, thumb: false })), 2);
  assert.equal(countFingers(hand({ index: true, middle: true, ring: true, pinky: true, thumb: true })), 5);
  assert.equal(countFingers(null), 0);
});

test("signals from categories and finger counts", () => {
  const two = hand({ index: true, middle: true, ring: false, pinky: false, thumb: false });
  assert.equal(toSignal("Thumb_Up", two), "confirm");
  assert.equal(toSignal("Open_Palm", two), "cancel");
  assert.equal(toSignal("Thumb_Down", two), "cancel");
  assert.equal(toSignal("None", two), "two");
  assert.equal(toSignal("None", hand({ index: false, middle: false, ring: false, pinky: false, thumb: false })), null);
});

test("a gesture must be held before it fires, then cools down", () => {
  const g = new GestureHold({ holdMs: 700, cooldownMs: 1500 });
  assert.equal(g.feed("confirm", 0), null);
  assert.equal(g.feed("confirm", 400), null);
  assert.ok(g.progress(400) > 0.5);
  assert.equal(g.feed("confirm", 750), "confirm");
  assert.equal(g.feed("confirm", 1000), null, "cooldown");
  assert.equal(g.feed("confirm", 2400), null, "restarts the hold timer after cooldown");
  assert.equal(g.feed("confirm", 3200), "confirm");
  // flicker between gestures never fires
  const h = new GestureHold();
  assert.equal(h.feed("confirm", 0), null);
  assert.equal(h.feed("cancel", 500), null);
  assert.equal(h.feed("confirm", 900), null);
  assert.equal(h.feed(null, 1000), null);
});

// --- head shake (cancel only; reject Indian wobble)
function feedSine(detector, { yawAmp, yawHz, rollAmp, rollHz, phase = 0, seconds = 2.5, fps = 30 }) {
  let fired = 0;
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames; i++) {
    const t = i / fps;
    const ts = (i / fps) * 1000;
    const yaw = yawAmp * Math.sin(2 * Math.PI * yawHz * t);
    const roll = rollAmp * Math.sin(2 * Math.PI * rollHz * t + phase);
    if (detector.feed(yaw, roll, ts)) fired++;
  }
  return fired;
}

test("clear head shake fires", () => {
  const h = new HeadShake();
  assert.ok(feedSine(h, { yawAmp: 15, yawHz: 2.5, rollAmp: 2, rollHz: 2.5 }) >= 1);
});

test("wobble does not fire as a head shake", () => {
  assert.equal(feedSine(new HeadShake(), { yawAmp: 5, yawHz: 1.5, rollAmp: 12, rollHz: 1.5 }), 0);
  assert.equal(feedSine(new HeadShake(), { yawAmp: 9, yawHz: 1.5, rollAmp: 10, rollHz: 1.5, phase: 1.2 }), 0);
});

test("still head, single turn and slow shake do not fire", () => {
  assert.equal(feedSine(new HeadShake(), { yawAmp: 0, yawHz: 1, rollAmp: 0, rollHz: 1 }), 0);

  const single = new HeadShake();
  let fired = 0;
  for (let i = 0; i < 75; i++) {
    const yaw = i === 10 ? 18 : (i > 10 ? 18 : 0);
    if (single.feed(yaw, 0, (i / 30) * 1000)) fired++;
  }
  assert.equal(fired, 0);

  assert.equal(feedSine(new HeadShake(), { yawAmp: 15, yawHz: 0.6, rollAmp: 2, rollHz: 0.6 }), 0);
});

test("head shake cooldown fires exactly once", () => {
  const h = new HeadShake();
  assert.equal(feedSine(h, { yawAmp: 15, yawHz: 2.5, rollAmp: 2, rollHz: 2.5, seconds: 2 }), 1);
});
