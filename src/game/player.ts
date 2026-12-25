import { clamp, lerp } from '../world/math';
import { paceFactor, updateStamina } from './progression';

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vy: number;
  yaw: number;
  pitch: number;
  stamina: number;
  crouch: number;
  speed: number;
  grounded: boolean;
  /** Distance walked, for head bob and footsteps. */
  stride: number;
}

export interface MoveInput {
  /** -1 to 1. */
  forward: number;
  side: number;
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
}

export interface Ground {
  /** Terrain or bridge deck height; `from` is the walker's own height. */
  height(x: number, z: number, from: number): number;
  water(x: number, z: number): number | null;
  solids(x: number, z: number): Iterable<{ x: number; z: number; r: number }>;
  /** Steepest rise over run the boots can hold. */
  climb: number;
  limit: number;
  /** Tiredness multiplier of the pack. */
  load: number;
}

export const EYE = 1.68;
export const EYE_CROUCH = 0.85;
const WALK = 2.6;
const SPRINT = 5.6;
const CROUCH = 1.1;
const GRAVITY = 14;
/** Deeper water than this turns the walker back. */
export const WADE = 1.05;

export const newPlayer = (x: number, y: number, z: number, yaw = 0): PlayerState => ({ x, y, z, vy: 0, yaw, pitch: 0, stamina: 100, crouch: 0, speed: 0, grounded: true, stride: 0 });
export const eyeHeight = (p: PlayerState): number => lerp(EYE, EYE_CROUCH, p.crouch);

/** May the walker step from one spot to the next? */
export function canStep(g: Ground, x0: number, y0: number, z0: number, x1: number, z1: number): boolean {
  if (Math.max(Math.abs(x1), Math.abs(z1)) > g.limit) return false;
  const run = Math.hypot(x1 - x0, z1 - z0);
  // Look a little ahead so single bumps do not count as cliffs.
  const reach = Math.max(run, 0.55);
  const ux = (x1 - x0) / (run || 1);
  const uz = (z1 - z0) / (run || 1);
  const h = g.height(x0 + ux * reach, z0 + uz * reach, y0);
  if ((h - y0) / reach > g.climb) return false;
  const w = g.water(x1, z1);
  return w === null || w - g.height(x1, z1, y0) < WADE || w - g.height(x0, z0, y0) > WADE;
}

export function updatePlayer(p: PlayerState, i: MoveInput, g: Ground, dt: number): void {
  p.crouch = lerp(p.crouch, i.crouch ? 1 : 0, Math.min(1, dt * 9));
  const len = Math.hypot(i.forward, i.side);
  const moving = len > 0.05;
  const sprinting = i.sprint && moving && !i.crouch && p.stamina > 2;
  let grade = 0;
  const x0 = p.x;
  const z0 = p.z;
  if (moving) {
    const f = i.forward / Math.max(1, len);
    const s = i.side / Math.max(1, len);
    // Yaw 0 looks towards -Z, like the camera.
    const dx = -Math.sin(p.yaw) * f + Math.cos(p.yaw) * s;
    const dz = -Math.cos(p.yaw) * f - Math.sin(p.yaw) * s;
    const n = Math.hypot(dx, dz) || 1;
    grade = clamp((g.height(p.x + (dx / n) * 0.8, p.z + (dz / n) * 0.8, p.y) - g.height(p.x, p.z, p.y)) / 0.8, -2, 2);
    const depth = Math.max(0, (g.water(p.x, p.z) ?? -Infinity) - p.y);
    const wade = 1 - 0.55 * clamp(depth / WADE, 0, 1);
    const pace = (sprinting ? SPRINT : i.crouch ? CROUCH : WALK) * paceFactor(p.stamina, grade) * wade;
    const nx = p.x + dx * pace * dt;
    const nz = p.z + dz * pace * dt;
    if (canStep(g, p.x, p.y, p.z, nx, nz)) {
      p.x = nx;
      p.z = nz;
    } else if (canStep(g, p.x, p.y, p.z, nx, p.z)) p.x = nx;
    else if (canStep(g, p.x, p.y, p.z, p.x, nz)) p.z = nz;
    for (const s2 of g.solids(p.x, p.z)) {
      const ox = p.x - s2.x;
      const oz = p.z - s2.z;
      const d = Math.hypot(ox, oz);
      const r = s2.r + 0.3;
      if (d < r && d > 1e-4) {
        p.x = s2.x + (ox / d) * r;
        p.z = s2.z + (oz / d) * r;
      }
    }
  }
  const moved = Math.hypot(p.x - x0, p.z - z0);
  p.speed = dt > 0 ? moved / dt : 0;
  if (p.grounded) p.stride += moved;
  p.stamina = updateStamina(p.stamina, { moving: moved > 1e-4, sprinting, grade, load: g.load }, dt);

  const floor = g.height(p.x, p.z, p.y);
  if (i.jump && p.grounded && !i.crouch) {
    p.vy = 4.3;
    p.grounded = false;
  }
  if (p.grounded && p.y - floor < 0.6) {
    // Stay on the ground when walking downhill instead of hopping.
    p.y = Math.abs(p.y - floor) < 0.02 ? floor : lerp(p.y, floor, Math.min(1, dt * 18));
    if (p.y < floor) p.y = Math.max(p.y, floor - 0.25);
  } else {
    p.grounded = false;
    p.vy -= GRAVITY * dt;
    p.y += p.vy * dt;
    if (p.y <= floor) {
      p.y = floor;
      p.vy = 0;
      p.grounded = true;
    }
  }
}
