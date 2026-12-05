// Browser speech: recognition, spoken replies, a noise meter, and an optional Wispr Flow recorder.

const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;

export const speechSupported = Boolean(SR);

/** One-shot recognition in a fixed language. Resolves {text, confidence} or rejects with {reason}. */
export class Recognizer {
  constructor() { this.rec = null; }

  listen(lang, onInterim = () => {}) {
    return new Promise((resolve, reject) => {
      if (!SR) return reject({ reason: "unsupported" });
      this.stop();
      const rec = new SR();
      this.rec = rec;
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      let finished = false;
      rec.onresult = (e) => {
        const r = e.results[e.results.length - 1];
        const alt = r[0];
        if (!r.isFinal) { onInterim(alt.transcript); return; }
        finished = true;
        resolve({ text: alt.transcript, confidence: alt.confidence || 0 });
      };
      rec.onerror = (e) => { if (!finished) { finished = true; reject({ reason: e.error || "error" }); } };
      rec.onend = () => { if (!finished) { finished = true; reject({ reason: "no-speech" }); } };
      try { rec.start(); } catch { reject({ reason: "start-failed" }); }
    });
  }

  stop() {
    try { this.rec && this.rec.abort(); } catch { /* already stopped */ }
    this.rec = null;
  }
}

/** Speak text with a voice for the language when the device has one. Always resolves. */
export function speak(text, lang) {
  return new Promise((resolve) => {
    const synth = globalThis.speechSynthesis;
    if (!synth || !text) return resolve();
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      const voice = synth.getVoices().find((v) => v.lang === lang) || synth.getVoices().find((v) => v.lang.startsWith(lang.slice(0, 2)));
      if (voice) u.voice = voice;
      u.rate = 0.95;
      const done = () => resolve();
      u.onend = done; u.onerror = done;
      setTimeout(done, 8000);
      synth.speak(u);
    } catch { resolve(); }
  });
}

/** Microphone loudness, 0..1, smoothed. Used to notice a loud shop. */
export class NoiseMeter {
  constructor() { this.ctx = null; this.analyser = null; this.stream = null; this.data = null; this.value = 0; this.raf = 0; }

  async start() {
    if (this.stream) return true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
      this.ctx = new (globalThis.AudioContext || globalThis.webkitAudioContext)();
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      src.connect(this.analyser);
      this.data = new Float32Array(this.analyser.fftSize);
      const tick = () => {
        this.analyser.getFloatTimeDomainData(this.data);
        let s = 0;
        for (const v of this.data) s += v * v;
        const rms = Math.sqrt(s / this.data.length);
        const level = Math.min(1, rms * 6);
        this.value = this.value * 0.8 + level * 0.2;
        this.raf = requestAnimationFrame(tick);
      };
      tick();
      return true;
    } catch {
      return false;
    }
  }

  stop() {
    cancelAnimationFrame(this.raf);
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.ctx) this.ctx.close().catch(() => {});
    this.stream = null; this.ctx = null;
  }
}

function writeWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVE"); str(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Uint8Array(buf);
}

function toBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Records the microphone and sends 16 kHz WAV to the server's Wispr Flow proxy. Needs WISPR_API_KEY on the server. */
export class WisprRecorder {
  constructor() { this.media = null; this.chunks = []; this.stream = null; }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];
    this.media = new MediaRecorder(this.stream);
    this.media.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.media.start();
  }

  /** Stop recording and return base64 16 kHz mono WAV. */
  async stopToWav() {
    const blob = await new Promise((resolve) => {
      this.media.onstop = () => resolve(new Blob(this.chunks, { type: this.media.mimeType }));
      this.media.stop();
    });
    this.stream.getTracks().forEach((t) => t.stop());
    const decoded = await new AudioContext().decodeAudioData(await blob.arrayBuffer());
    const frames = Math.ceil(decoded.duration * 16000);
    const off = new OfflineAudioContext(1, frames, 16000);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    const rendered = await off.startRendering();
    return toBase64(writeWav(rendered.getChannelData(0), 16000));
  }

  async stopAndTranscribe({ language, dictionary }) {
    const audio = await this.stopToWav();
    const r = await fetch("/api/transcribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audio, language: [language], dictionary }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || j.error || `Wispr request failed (${r.status})`);
    return { text: j.text || "", confidence: 1 };
  }
}
