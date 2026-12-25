import { clamp } from '../world/math';

/**
 * Keeps the frame rate up by trading resolution. It lowers the drawing scale when frames are late for
 * a while, and carefully tries to raise it again, waiting longer after every attempt that failed.
 */
export class FramePacer {
  scale = 1;
  private average = 1 / 60;
  private hold = 3;
  private patience = 12;
  private raisedAt = -1;
  private nextRaise = 0;
  private clock = 0;

  constructor(readonly lowest = 0.55, private readonly target = 1 / 60) {}

  /** Call once per frame with its duration in seconds. Returns true when the scale changed. */
  update(dt: number): boolean {
    // Long gaps are tab switches or loading, not slow drawing.
    if (dt <= 0 || dt > 0.25) return false;
    this.clock += dt;
    this.average += (dt - this.average) * 0.05;
    this.hold -= dt;
    if (this.hold > 0) return false;
    if (this.average > this.target * 1.22 && this.scale > this.lowest) {
      if (this.raisedAt >= 0 && this.clock - this.raisedAt < 8) this.patience = Math.min(240, this.patience * 2);
      this.raisedAt = -1;
      this.nextRaise = this.clock + this.patience;
      const wanted = this.scale * Math.sqrt((this.target * 1.05) / this.average);
      this.scale = clamp(Math.min(this.scale - 0.05, Math.floor(wanted * 20) / 20), this.lowest, 1);
      this.hold = 2.5;
      return true;
    }
    if (this.average < this.target * 1.06 && this.scale < 1 && this.clock >= this.nextRaise) {
      this.scale = Math.min(1, this.scale + 0.05);
      this.raisedAt = this.clock;
      this.nextRaise = this.clock + this.patience;
      this.hold = 2.5;
      return true;
    }
    this.hold = 0.5;
    return false;
  }

  reset(): void {
    this.scale = 1;
    this.average = this.target;
    this.hold = 3;
  }
}
