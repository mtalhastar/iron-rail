/**
 * Engine-wide tactical Game Feel ("juice") controller following the `game-feel` skill:
 * - Single-owner real-time micro hit-stop (`timeScale`) that survives overlapping impacts and always restores cleanly
 * - Trauma-squared organic camera shake (incommensurate layered sines, NEVER raw per-frame Math.random() buzz)
 * - Eased FOV punch & landing camera dip (visual-only, zero collision desync)
 * - Tiered feedback bundles (`small` | `medium` | `large`) + WCAG 2.3.1 flash throttling & accessibility settings
 */
export type FeelTier = 'small' | 'medium' | 'large';

const reduceMotionMq = matchMedia('(prefers-reduced-motion: reduce)');
let reducedMotion = reduceMotionMq.matches;
reduceMotionMq.addEventListener?.('change', e => { reducedMotion = e.matches; });

const TIERS: Record<FeelTier, { trauma: number; stopSec: number; slow: number; fovPunch: number }> = {
  small:  { trauma: 0.14, stopSec: 0,     slow: 1,    fovPunch: 0.45 },
  medium: { trauma: 0.36, stopSec: 0.045, slow: 0.08, fovPunch: 1.55 },
  large:  { trauma: 0.78, stopSec: 0.088, slow: 0.06, fovPunch: 3.0  },
};

export class GameFeel {
  /** 0..1 linear trauma; rendered shake intensity is trauma^2 * shakeStrength. */
  trauma = 0;
  /** User-configurable shake multiplier (0..1, default 0.85, or 0.25 if prefers-reduced-motion). */
  shakeStrength = Number(localStorage.ironRailShake ?? (reducedMotion ? '0.25' : '0.85'));
  /** Accessibility: reduces bright flashes and caps large-area flashes <= 3/sec (WCAG 2.3.1). */
  reduceFlash = localStorage.ironRailReduceFlash === 'on' || reducedMotion;

  /** Current simulation time scale (1.0 normally, dipped briefly during hit-stop). */
  timeScale = 1.0;
  /** Current additive FOV punch in degrees (eases smoothly back to 0 on real time). */
  fovOffset = 0;
  /** Current visual-only landing vertical dip in metres (cubic ease-out settle back to 0). */
  landDip = 0;

  // Real-time hit-stop single-owner deadline state
  private stopUntil = 0;
  private prevScale = 1.0;
  private shakeClock = 0;
  private fovVel = 0;
  private landT = 0;
  private landPeak = 0;
  private flashTimes: number[] = [];

  // Output shake euler offsets (radians) computed once per frame in updateReal()
  shakePitch = 0;
  shakeYaw = 0;
  shakeRoll = 0;

  setShakeStrength(v: number) {
    this.shakeStrength = Math.max(0, Math.min(1, v));
    localStorage.ironRailShake = this.shakeStrength.toFixed(2);
  }
  setReduceFlash(on: boolean) {
    this.reduceFlash = on;
    localStorage.ironRailReduceFlash = on ? 'on' : 'off';
  }

  /** Add trauma directly (0..1); decays cleanly on real unscaled time even during hit-stop. */
  addTrauma(amount: number) {
    if (amount <= 0) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Trigger a brief real-time hit-stop. Overlapping hits extend the deadline and never speed up slow-mo. */
  hitStop(durationSec = 0.055, slow = 0.08) {
    if (durationSec <= 0 || reducedMotion) return;
    const now = performance.now();
    // Cap max single hit-stop <= 0.12 s so input never feels laggy
    const durMs = Math.min(120, durationSec * 1000);
    if (this.stopUntil === 0) this.prevScale = this.timeScale;
    this.stopUntil = Math.max(this.stopUntil, now + durMs);
    this.timeScale = Math.min(this.timeScale, Math.max(0.02, slow));
  }

  /** Trigger an eased visual landing dip (metres, e.g. -0.09) without touching capsule physics. */
  triggerLandDip(depth = 0.085) {
    this.landPeak = Math.min(0.14, depth * (reducedMotion ? 0.35 : 1));
    this.landT = 0.0001;
  }

  /** Trigger an eased FOV punch (degrees, positive widens briefly like a shockwave/kill pop). */
  punchFov(deg: number) {
    if (reducedMotion || this.shakeStrength < 0.05) return;
    this.fovOffset = Math.max(-2.5, Math.min(4.2, this.fovOffset + deg * Math.max(0.35, this.shakeStrength)));
  }

  /** WCAG 2.3.1 gate: limits large bright flashes to <= 3 per rolling 1-second window. */
  allowFlash(): boolean {
    const now = performance.now();
    while (this.flashTimes.length && now - this.flashTimes[0] > 1000) this.flashTimes.shift();
    if (this.flashTimes.length >= 3) return false;
    this.flashTimes.push(now);
    return true;
  }

  /** Fire a proportional multi-channel feedback bundle for a gameplay event tier. */
  feedback(tier: FeelTier, opts?: { skipStop?: boolean; scale?: number }) {
    const t = TIERS[tier];
    const s = opts?.scale ?? 1;
    this.addTrauma(t.trauma * s);
    if (!opts?.skipStop && t.stopSec > 0) this.hitStop(t.stopSec * Math.min(1.15, s), t.slow);
    if (t.fovPunch > 0) this.punchFov(t.fovPunch * s);
  }

  /** Reset all active freezes/shakes cleanly (on pause, death, menu, scene restart). */
  reset() {
    this.trauma = 0;
    this.timeScale = 1.0;
    this.prevScale = 1.0;
    this.stopUntil = 0;
    this.fovOffset = 0;
    this.fovVel = 0;
    this.landDip = 0;
    this.landT = 0;
    this.shakePitch = 0;
    this.shakeYaw = 0;
    this.shakeRoll = 0;
  }

  /** Advance all juice timers on REAL UNSCALED time (`realDt`), returning scaled simulation `dt`. */
  step(realDt: number): number {
    const now = performance.now();
    if (this.stopUntil > 0 && now >= this.stopUntil) {
      this.timeScale = this.prevScale;
      this.stopUntil = 0;
    }

    // 1. Trauma linear decay -> quadratic shake via incommensurate layered sines (zero static buzz!)
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - 1.65 * realDt);
      const effStr = reducedMotion ? Math.min(this.shakeStrength, 0.25) : this.shakeStrength;
      const sh = this.trauma * this.trauma * effStr;
      this.shakeClock += realDt * 34;
      const t = this.shakeClock;
      const nP = 0.6 * Math.sin(t * 1.13 + 0.7) + 0.4 * Math.sin(t * 2.31 + 1.9);
      const nY = 0.6 * Math.sin(t * 1.37 + 2.4) + 0.4 * Math.sin(t * 2.77 + 0.3);
      const nR = 0.6 * Math.sin(t * 0.91 + 4.1) + 0.4 * Math.sin(t * 1.97 + 3.2);
      this.shakePitch = nP * sh * 0.036;
      this.shakeYaw = nY * sh * 0.03;
      this.shakeRoll = (reducedMotion ? 0 : nR * sh * 0.048);
    } else {
      this.shakePitch = 0;
      this.shakeYaw = 0;
      this.shakeRoll = 0;
    }

    // 2. Critically damped FOV punch settle back to exact 0
    if (Math.abs(this.fovOffset) > 0.005 || Math.abs(this.fovVel) > 0.005) {
      const k = 150, d = 22;
      this.fovVel += (-k * this.fovOffset - d * this.fovVel) * realDt;
      this.fovOffset += this.fovVel * realDt;
      if (Math.abs(this.fovOffset) < 0.005 && Math.abs(this.fovVel) < 0.01) {
        this.fovOffset = 0; this.fovVel = 0;
      }
    }

    // 3. Eased landing camera dip (fast ease-in compress, smooth cubic ease-out rebound to exact 0)
    if (this.landT > 0) {
      this.landT += realDt;
      const dur = 0.24;
      if (this.landT >= dur) {
        this.landT = 0; this.landDip = 0;
      } else {
        const u = this.landT / dur;
        // Quick dip peaking at u=0.22 then smooth ease-out back to 0
        const k = u < 0.22 ? Math.sin((u / 0.22) * Math.PI * 0.5) : Math.pow(1 - (u - 0.22) / 0.78, 2.2);
        this.landDip = -this.landPeak * k;
      }
    }

    return realDt * this.timeScale;
  }
}

export const feel = new GameFeel();
