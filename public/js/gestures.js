// Customer gestures from MediaPipe Gesture Recognizer results. Pure logic, no DOM.
//   thumbs up            -> "confirm"
//   open palm / thumbs down -> "cancel"
//   1, 2 or 3 raised fingers -> "one" | "two" | "three"   (used to pick between options)
// Head shake is experimental and opt-in: cancel only (never yes). Distinguishes a clear
// left-right yaw shake from the Indian head wobble (mostly roll), which often means "okay".

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const toDeg = (rad) => rad * (180 / Math.PI);

/** Estimate head yaw and roll in degrees from Face Landmarker landmarks (normalized 0..1). */
export function headPose(landmarks, videoWidth, videoHeight) {
  const px = (i) => ({ x: landmarks[i].x * videoWidth, y: landmarks[i].y * videoHeight });
  const nose = px(1), left = px(234), right = px(454), le = px(33), re = px(263);
  const faceWidth = Math.hypot(right.x - left.x, right.y - left.y) || 1;
  const midX = (left.x + right.x) / 2;
  const ratio = (nose.x - midX) / faceWidth;
  const clamped = Math.max(-1, Math.min(1, ratio / 0.32));
  const yaw = toDeg(Math.asin(clamped));
  const roll = toDeg(Math.atan2(re.y - le.y, re.x - le.x));
  return { yaw, roll };
}

/**
 * Detect a clear left-right head shake (cancel). Ignores soft wobbles with high roll.
 * feed() returns true when a shake is recognised. last holds debug stats for the UI.
 */
export class HeadShake {
  constructor({
    windowMs = 1300,
    swingDeg = 8,
    minReversals = 3,
    minYawRange = 24,
    rollRatio = 0.6,
    cooldownMs = 1800,
  } = {}) {
    this.windowMs = windowMs;
    this.swingDeg = swingDeg;
    this.minReversals = minReversals;
    this.minYawRange = minYawRange;
    this.rollRatio = rollRatio;
    this.cooldownMs = cooldownMs;
    this.samples = [];
    this.blockedUntil = 0;
    this.last = { reversals: 0, yawRange: 0, rollRange: 0 };
  }

  feed(yaw, roll, timestampMs) {
    if (timestampMs < this.blockedUntil) {
      this.samples = [];
      return false;
    }
    this.samples.push({ yaw, roll, t: timestampMs });
    const cutoff = timestampMs - this.windowMs;
    while (this.samples.length && this.samples[0].t < cutoff) this.samples.shift();
    if (this.samples.length < 8) return false;

    const yaws = this.samples.map((s) => s.yaw);
    const rolls = this.samples.map((s) => s.roll);
    const yawRange = Math.max(...yaws) - Math.min(...yaws);
    const rollRange = Math.max(...rolls) - Math.min(...rolls);
    const reversals = this._countReversals(yaws);
    this.last = { reversals, yawRange, rollRange };

    if (
      reversals >= this.minReversals &&
      yawRange >= this.minYawRange &&
      rollRange <= this.rollRatio * yawRange
    ) {
      this.samples = [];
      this.blockedUntil = timestampMs + this.cooldownMs;
      return true;
    }
    return false;
  }

  _countReversals(yaws) {
    if (!yaws.length) return 0;
    let dir = 0;
    let extreme = yaws[0];
    let start = yaws[0];
    let reversals = 0;
    for (const y of yaws) {
      if (dir === 0) {
        if (Math.abs(y - start) >= this.swingDeg) {
          dir = y > start ? 1 : -1;
          extreme = y;
        }
      } else if (dir === 1) {
        if (y > extreme) extreme = y;
        else if (extreme - y >= this.swingDeg) {
          reversals++;
          dir = -1;
          extreme = y;
        }
      } else if (y < extreme) {
        extreme = y;
      } else if (y - extreme >= this.swingDeg) {
        reversals++;
        dir = 1;
        extreme = y;
      }
    }
    return reversals;
  }
}

/** Count raised fingers (0-5) from 21 hand landmarks. Expects an upright hand. */
export function countFingers(lm) {
  if (!lm || lm.length < 21) return 0;
  let n = 0;
  const pairs = [[8, 6], [12, 10], [16, 14], [20, 18]]; // fingertip vs middle joint
  for (const [tip, pip] of pairs) if (lm[tip].y < lm[pip].y) n++;
  // Thumb: tip must be farther from the base of the little finger than the joint below it.
  if (dist(lm[4], lm[17]) > dist(lm[3], lm[17]) * 1.05 && dist(lm[4], lm[5]) > dist(lm[3], lm[5])) n++;
  return n;
}

const NUMBER_LABELS = { 1: "one", 2: "two", 3: "three" };

/** Map a recogniser category and landmarks to an app signal, or null. */
export function toSignal(categoryName, landmarks) {
  if (categoryName === "Thumb_Up") return "confirm";
  if (categoryName === "Open_Palm" || categoryName === "Thumb_Down") return "cancel";
  if (categoryName === "Pointing_Up") return "one";
  if (categoryName === "Victory") return "two";
  const n = countFingers(landmarks);
  return NUMBER_LABELS[n] || null;
}

/**
 * Fires a signal only after it has been held steadily, then waits before firing again.
 * This avoids reacting to a hand that is just passing through the frame.
 */
export class GestureHold {
  constructor({ holdMs = 700, cooldownMs = 1500 } = {}) {
    this.holdMs = holdMs;
    this.cooldownMs = cooldownMs;
    this.current = null;
    this.since = 0;
    this.blockedUntil = 0;
  }

  /** Feed the current signal (or null) with a timestamp in ms. Returns the signal when it fires. */
  feed(signal, ts) {
    if (ts < this.blockedUntil) { this.current = null; return null; }
    if (signal !== this.current) { this.current = signal; this.since = ts; return null; }
    if (signal && ts - this.since >= this.holdMs) {
      this.blockedUntil = ts + this.cooldownMs;
      this.current = null;
      return signal;
    }
    return null;
  }

  /** 0..1 progress towards firing, for a visual indicator. */
  progress(ts) {
    if (!this.current) return 0;
    return Math.min(1, (ts - this.since) / this.holdMs);
  }
}
