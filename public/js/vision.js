// Camera, MediaPipe Face Landmarker (lips) and Gesture Recognizer (customer gestures). All on-device.
// Models load from /models when present (downloaded at Docker build time), otherwise from Google's CDN.
import { frameFeatures, LIPS } from "./lipmatch.js";
import { GestureHold, toSignal, HeadShake, headPose } from "./gestures.js";

const CDN = "https://storage.googleapis.com/mediapipe-models";
const MODELS = {
  face: { local: "/models/face_landmarker.task", cdn: `${CDN}/face_landmarker/face_landmarker/float16/1/face_landmarker.task` },
  gesture: { local: "/models/gesture_recognizer.task", cdn: `${CDN}/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task` },
};

async function modelUrl(m) {
  try {
    const r = await fetch(m.local, { method: "HEAD" });
    if (r.ok && Number(r.headers.get("content-length") || 1) > 1000) return m.local;
  } catch { /* fall through to CDN */ }
  return m.cdn;
}

export class Vision extends EventTarget {
  constructor() {
    super();
    this.video = null;
    this.canvas = null;
    this.face = null;
    this.gesture = null;
    this.stream = null;
    this.running = false;
    this.ring = [];
    this.capturing = false;
    this.captured = [];
    this.hold = new GestureHold();
    this.headShake = new HeadShake();
    this.headEnabled = false;
    this.frameNo = 0;
  }

  async start(video, canvas) {
    this.video = video;
    this.canvas = canvas;
    const vision = await import("/vendor/mediapipe/vision_bundle.mjs");
    const fileset = await vision.FilesetResolver.forVisionTasks("/vendor/mediapipe/wasm");
    const make = async (Cls, url) => {
      const create = (delegate) => Cls.createFromOptions(fileset, { baseOptions: { modelAssetPath: url, delegate }, runningMode: "VIDEO", numFaces: 1, numHands: 1 });
      try { return await create("GPU"); } catch { return await create("CPU"); }
    };
    const [faceUrl, gestureUrl] = await Promise.all([modelUrl(MODELS.face), modelUrl(MODELS.gesture)]);
    this.face = await make(vision.FaceLandmarker, faceUrl);
    this.gesture = await make(vision.GestureRecognizer, gestureUrl);
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 640, height: 480 }, audio: false });
    video.srcObject = this.stream;
    await video.play();
    this.running = true;
    this._loop();
  }

  stop() {
    this.running = false;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    if (this.canvas) this.canvas.getContext("2d").clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  beginCapture() { this.capturing = true; this.captured = this.ring.slice(); }

  endCapture() { this.capturing = false; const f = this.captured; this.captured = []; return f; }

  _loop() {
    let last = -1;
    const step = () => {
      if (!this.running) return;
      const v = this.video;
      if (v.readyState >= 2 && v.currentTime !== last) {
        last = v.currentTime;
        const now = performance.now();
        this.frameNo++;
        const fr = this.face.detectForVideo(v, now);
        const lm = fr.faceLandmarks && fr.faceLandmarks[0];
        if (lm) {
          const f = frameFeatures(lm, v.videoWidth, v.videoHeight);
          this.ring.push(f);
          if (this.ring.length > 10) this.ring.shift();
          if (this.capturing) { this.captured.push(f); if (this.captured.length > 100) this.dispatchEvent(new CustomEvent("capturefull")); }
          if (this.headEnabled) {
            const { yaw, roll } = headPose(lm, v.videoWidth, v.videoHeight);
            const fired = this.headShake.feed(yaw, roll, now);
            const { reversals, yawRange, rollRange } = this.headShake.last;
            this.dispatchEvent(new CustomEvent("head-live", { detail: { yaw, roll, reversals, yawRange, rollRange } }));
            if (fired) this.dispatchEvent(new CustomEvent("headshake"));
          }
          this._draw(lm);
        } else {
          this._draw(null);
        }
        this.dispatchEvent(new CustomEvent("face", { detail: { found: Boolean(lm) } }));
        if (this.frameNo % 3 === 0) this._gestures(v, now);
      }
      requestAnimationFrame(step);
    };
    step();
  }

  _gestures(v, now) {
    let signal = null;
    try {
      const r = this.gesture.recognizeForVideo(v, now);
      const cat = r.gestures && r.gestures[0] && r.gestures[0][0];
      const lms = r.landmarks && r.landmarks[0];
      if (lms) signal = toSignal(cat ? cat.categoryName : "None", lms);
    } catch { /* a bad frame is not worth stopping for */ }
    const fired = this.hold.feed(signal, now);
    this.dispatchEvent(new CustomEvent("gesture-live", { detail: { signal, progress: this.hold.progress(now) } }));
    if (fired) this.dispatchEvent(new CustomEvent("gesture", { detail: { signal: fired } }));
  }

  _draw(lm) {
    const c = this.canvas, ctx = c.getContext("2d");
    c.width = this.video.videoWidth; c.height = this.video.videoHeight;
    ctx.clearRect(0, 0, c.width, c.height);
    if (!lm) return;
    ctx.fillStyle = "#3dffa8";
    for (const i of LIPS) { const p = lm[i]; ctx.beginPath(); ctx.arc(p.x * c.width, p.y * c.height, 2.4, 0, 6.3); ctx.fill(); }
  }
}
