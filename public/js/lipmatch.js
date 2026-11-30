// Silent-word matching from lip landmarks (MediaPipe Face Landmarker, 478 points).
// Speaker-dependent: the shopkeeper records a few samples of each word, then new mouthings are
// matched against them with Dynamic Time Warping. Pure functions, no DOM.

export const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 185, 40, 39, 37, 0, 267, 269, 270, 409,
  78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 191, 80, 81, 82, 13, 312, 311, 310, 415];
export const T = 24;                // frames after resampling
export const D = LIPS.length * 2;   // numbers per frame
export const MIN_MOTION = 0.15;     // below this peak movement the attempt is rejected as "no clear mouthing"
export const TRIM = 0.2;            // keep frames whose movement exceeds 20% of the peak
export const MARGIN = 0.12;         // best match must be this much closer than the runner-up
export const MIN_SAMPLES = 3;       // samples needed per word before it is recognised

/** Lip points of one video frame, normalised for head position, tilt and distance. */
export function frameFeatures(lm, W, H) {
  const P = (i) => [lm[i].x * W, lm[i].y * H];
  const [ax, ay] = P(33), [bx, by] = P(263);
  const cx = (ax + bx) / 2, cy = (ay + by) / 2;
  const iod = Math.hypot(bx - ax, by - ay) || 1;
  const ang = Math.atan2(by - ay, bx - ax);
  const cos = Math.cos(-ang), sin = Math.sin(-ang);
  const out = new Float32Array(D);
  for (let k = 0; k < LIPS.length; k++) {
    const [x, y] = P(LIPS[k]);
    const dx = (x - cx) / iod, dy = (y - cy) / iod;
    out[2 * k] = dx * cos - dy * sin;
    out[2 * k + 1] = dx * sin + dy * cos;
  }
  return out;
}

/** Frames of one mouthing -> flat Float32Array(T*D) relative to the resting mouth, or null. */
export function prepare(frames) {
  if (frames.length < 8) return null;
  const base = new Float32Array(D);
  const nb = Math.min(4, frames.length);
  for (let i = 0; i < nb; i++) for (let d = 0; d < D; d++) base[d] += frames[i][d] / nb;
  const rel = frames.map((f) => { const r = new Float32Array(D); for (let d = 0; d < D; d++) r[d] = f[d] - base[d]; return r; });
  const mot = rel.map((r) => { let s = 0; for (let d = 0; d < D; d++) s += r[d] * r[d]; return Math.sqrt(s); });
  const mx = Math.max(...mot);
  if (mx < MIN_MOTION) return null;
  let s = mot.findIndex((m) => m > TRIM * mx);
  let e = mot.length - 1 - [...mot].reverse().findIndex((m) => m > TRIM * mx);
  s = Math.max(0, s - 1); e = Math.min(rel.length - 1, e + 1);
  const seg = rel.slice(s, e + 1);
  if (seg.length < 5) return null;
  const out = new Float32Array(T * D);
  for (let t = 0; t < T; t++) {
    const pos = (t / (T - 1)) * (seg.length - 1);
    const i0 = Math.floor(pos), i1 = Math.min(seg.length - 1, i0 + 1), w = pos - i0;
    for (let d = 0; d < D; d++) out[t * D + d] = seg[i0][d] * (1 - w) + seg[i1][d] * w;
  }
  return out;
}

export function dtw(a, b, band = 5) {
  const W = T + 1, INF = 1e9;
  const M = new Float32Array(W * W).fill(INF);
  M[0] = 0;
  for (let i = 1; i <= T; i++) {
    const j0 = Math.max(1, i - band), j1 = Math.min(T, i + band);
    for (let j = j0; j <= j1; j++) {
      let s = 0;
      const ia = (i - 1) * D, ib = (j - 1) * D;
      for (let d = 0; d < D; d++) { const t = a[ia + d] - b[ib + d]; s += t * t; }
      M[i * W + j] = Math.sqrt(s) + Math.min(M[(i - 1) * W + j], M[i * W + j - 1], M[(i - 1) * W + j - 1]);
    }
  }
  return M[T * W + T] / (2 * T);
}

/** Closest sample per word, ascending. Only words in `words` are considered. */
export function rank(query, samples, words) {
  const allowed = new Set(words);
  const best = new Map();
  for (const s of samples) {
    if (!allowed.has(s.word)) continue;
    const d = dtw(query, s.data);
    if (!best.has(s.word) || d < best.get(s.word)) best.set(s.word, d);
  }
  return [...best].map(([word, d]) => ({ word, d })).sort((x, y) => x.d - y.d);
}

/** Pick the top word only if it is clearly ahead of the runner-up. */
export function decide(ranking) {
  if (!ranking.length) return { word: null, margin: 0, sure: false };
  const [top, second] = ranking;
  const margin = second ? (second.d - top.d) / second.d : 1;
  return { word: top.word, margin, sure: margin >= MARGIN };
}

/** Leave-one-out accuracy over recorded samples: how often is a sample matched to the right word? */
export function evaluate(samples, words) {
  const n = samples.length;
  const dm = Array.from({ length: n }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) dm[i][j] = dm[j][i] = dtw(samples[i].data, samples[j].data);
  const idx = new Map(words.map((w, i) => [w, i]));
  const conf = words.map(() => new Array(words.length).fill(0));
  let right = 0, total = 0;
  for (let i = 0; i < n; i++) {
    const truth = idx.get(samples[i].word);
    if (truth === undefined) continue;
    const best = new Array(words.length).fill(Infinity);
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const c = idx.get(samples[j].word);
      if (c === undefined) continue;
      if (dm[i][j] < best[c]) best[c] = dm[i][j];
    }
    let pred = 0;
    for (let c = 1; c < words.length; c++) if (best[c] < best[pred]) pred = c;
    conf[truth][pred]++; total++;
    if (pred === truth) right++;
  }
  return { conf, accuracy: total ? right / total : 0, total };
}

/** The shopkeeper's own lip samples. Stored on the device only. */
export class LipProfile {
  constructor(storageKey = "khata-voice-lips-v1") {
    this.key = storageKey;
    this.samples = [];
    this.load();
  }
  count(word) { return this.samples.filter((s) => s.word === word).length; }
  ready(minSamples = MIN_SAMPLES) {
    const words = new Set(this.samples.map((s) => s.word));
    return [...words].filter((w) => this.count(w) >= minSamples);
  }
  add(word, data) { this.samples.push({ word, data }); this.save(); }
  clear() { this.samples = []; this.save(); }
  save() {
    try {
      const ser = this.samples.map((s) => ({ word: s.word, data: Array.from(s.data, (v) => Math.round(v * 1000) / 1000) }));
      globalThis.localStorage.setItem(this.key, JSON.stringify(ser));
    } catch { /* storage full or unavailable */ }
  }
  load() {
    try {
      const raw = JSON.parse(globalThis.localStorage.getItem(this.key) || "[]");
      this.samples = raw.filter((s) => s.data && s.data.length === T * D).map((s) => ({ word: s.word, data: Float32Array.from(s.data) }));
    } catch { this.samples = []; }
  }
}
