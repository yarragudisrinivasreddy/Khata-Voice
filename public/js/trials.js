// Measured accuracy for lips and gestures: prompt a known target, record what was detected.
export class Trials {
  constructor(storage = globalThis.localStorage, key = "kv-trials-v1") {
    this.storage = storage; this.key = key;
    try { this.rows = JSON.parse(storage?.getItem(key) || "[]"); } catch { this.rows = []; }
  }
  _save() { try { this.storage?.setItem(this.key, JSON.stringify(this.rows)); } catch { /* keep in memory */ } }
  /** got is the detected label, or null when nothing confident was detected. */
  add(channel, expected, got) { this.rows.push({ channel, expected, got }); this._save(); }
  clear() { this.rows = []; this._save(); }
  stats(channel) {
    const r = this.rows.filter((x) => x.channel === channel);
    const correct = r.filter((x) => x.got === x.expected).length;
    const rejected = r.filter((x) => x.got === null).length;
    return { total: r.length, correct, wrong: r.length - correct - rejected, rejected, accuracy: r.length ? Math.round((1000 * correct) / r.length) / 10 : null };
  }
  report() {
    return ["lips", "gestures"].map((c) => {
      const s = this.stats(c);
      return s.total ? `${c}: ${s.correct}/${s.total} correct (${s.accuracy}%), ${s.wrong} wrong, ${s.rejected} not detected` : `${c}: not tested`;
    }).join("\n");
  }
}

/** Pick the next target, favouring the ones tested least so far. */
export function nextTarget(targets, rows, channel, random = Math.random) {
  const count = (t) => rows.filter((r) => r.channel === channel && r.expected === t).length;
  const min = Math.min(...targets.map(count));
  const pool = targets.filter((t) => count(t) === min);
  return pool[Math.floor(random() * pool.length)];
}
