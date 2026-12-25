import { clamp, clamp01, lerp, mod } from '../../world/math';
import type { Rng } from '../../world/rng';
import { act, selector, sequence, when, type Node } from './tree';
import type { Species } from './species';

export type AnimalState = 'graze' | 'walk' | 'alert' | 'flee' | 'rest' | 'fly' | 'hover' | 'leap' | 'fish';

/** What an animal can sense. */
export interface Surroundings {
  height(x: number, z: number): number;
  /** Water surface or null. */
  water(x: number, z: number): number | null;
  slope(x: number, z: number): number;
  player: { x: number; y: number; z: number };
  /** Noise the player makes, 0 silent to 1 sprinting. */
  noise: number;
  crouching: boolean;
  /** 0 to 1; rain hides sound. */
  rain: number;
  night: boolean;
  rng: Rng;
}

export interface Animal {
  id: number;
  species: Species;
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  state: AnimalState;
  /** 0 calm to 1 panicked. */
  fear: number;
  /** Seconds left in the current idea. */
  timer: number;
  /** Centre of its range. */
  homeX: number;
  homeZ: number;
  goalX: number;
  goalZ: number;
  /** Walk cycle or wing beat angle. */
  phase: number;
  headPitch: number;
  /** Height above ground when flying, hovering or leaping. */
  lift: number;
  vy: number;
  /** Which member of the group it is. */
  seat: number;
}

export function makeAnimal(id: number, species: Species, x: number, z: number, y: number, seat: number, rng: Rng): Animal {
  return {
    id, species, x, y, z, heading: rng() * Math.PI * 2, speed: 0, state: species.body === 'moth' ? 'hover' : 'graze', fear: 0, timer: 1 + rng() * 6, homeX: x, homeZ: z, goalX: x, goalZ: z,
    phase: rng() * 6, headPitch: 0, lift: species.body === 'moth' ? 1.2 : 0, vy: 0, seat,
  };
}

/**
 * How loud a moving player is. Crouching and rain hide you; sprinting carries far.
 * `speed` is in metres per second.
 */
export function playerNoise(speed: number, crouching: boolean, sprinting: boolean, onTrail: boolean): number {
  if (speed < 0.15) return crouching ? 0 : 0.04;
  const base = sprinting ? 1 : crouching ? 0.13 : 0.42;
  return clamp01(base * (onTrail ? 0.8 : 1) * clamp(speed / (sprinting ? 5 : crouching ? 1 : 2), 0.5, 1.1));
}

/** How strongly an animal notices the player right now, 0 to about 1.5. */
export function awareness(a: Animal, s: Surroundings): number {
  const d = Math.hypot(a.x - s.player.x, a.z - s.player.z);
  const reach = a.species.senses;
  const hearing = s.noise * (1 - 0.45 * s.rain) * clamp01(1.45 - d / (reach * (0.6 + s.noise)));
  const sight = clamp01(1 - d / (reach * (s.crouching ? 0.3 : 0.6) * (s.night ? 0.6 : 1)));
  return hearing * 1.2 + sight * (s.crouching ? 0.45 : 0.8);
}

export const ALERT_AT = 0.28;
export const FLEE_AT = 0.72;
export const isFlying = (a: Animal): boolean => a.state === 'fly' || a.state === 'hover';
/** Mid motion: what makes a photo of it a moment. */
export const inMotion = (a: Animal): boolean => a.state === 'leap' || a.state === 'fly' || a.speed > 2.5;

const turnTo = (a: Animal, heading: number, rate: number, dt: number): void => {
  const d = mod(heading - a.heading + Math.PI, Math.PI * 2) - Math.PI;
  a.heading += clamp(d, -rate * dt, rate * dt);
};
const bearing = (a: Animal, x: number, z: number): number => Math.atan2(x - a.x, z - a.z);

interface Mind {
  a: Animal;
  s: Surroundings;
}

/** May the animal stand here? Waders like shallows; the rest stay dry. */
function canStand(a: Animal, s: Surroundings, x: number, z: number): boolean {
  const g = s.height(x, z);
  const w = s.water(x, z);
  const depth = w === null ? 0 : w - g;
  const limit = a.species.body === 'wader' ? 0.7 : a.species.body === 'bird' ? 0.15 : 0.3;
  return depth <= limit && s.slope(x, z) <= a.species.maxSlope;
}

function stride(a: Animal, s: Surroundings, speed: number, dt: number): void {
  a.speed = lerp(a.speed, speed, Math.min(1, dt * 4));
  const nx = a.x + Math.sin(a.heading) * a.speed * dt;
  const nz = a.z + Math.cos(a.heading) * a.speed * dt;
  const ahead = Math.max(1.2, a.speed * 0.35);
  if (canStand(a, s, a.x + Math.sin(a.heading) * ahead, a.z + Math.cos(a.heading) * ahead)) {
    a.x = nx;
    a.z = nz;
  } else if (!canStand(a, s, a.x, a.z)) {
    // Already somewhere it should not be: walk home.
    turnTo(a, bearing(a, a.homeX, a.homeZ), 5, dt);
    a.x = nx;
    a.z = nz;
  } else {
    a.heading += (a.seat % 2 ? 1 : -1) * 3.2 * dt;
    a.speed *= 1 - Math.min(1, dt * 3);
  }
}

const flee = act<Mind>(({ a, s }, dt) => {
  if (a.species.body === 'bird' || a.species.body === 'wader') {
    if (a.state !== 'fly') {
      a.state = 'fly';
      a.timer = 9 + s.rng() * 8;
      a.vy = 3.2;
      a.heading = bearing(a, s.player.x, s.player.z) + Math.PI + (s.rng() - 0.5) * 0.7;
    }
    return;
  }
  a.state = 'flee';
  a.timer = 2 + s.rng() * 2;
  const away = bearing(a, s.player.x, s.player.z) + Math.PI + Math.sin(a.phase * 0.13 + a.seat * 1.7) * 0.45;
  turnTo(a, away, 4.5, dt);
  stride(a, s, a.species.run, dt);
  a.headPitch = lerp(a.headPitch, -0.15, Math.min(1, dt * 5));
});

const fly = act<Mind>(({ a, s }, dt) => {
  // Wheel around the home range as a loose flock, then come down together.
  a.timer -= dt;
  const t = a.phase * 0.05;
  const r = 26 + (a.seat % 5) * 3;
  const cx = a.homeX + Math.cos(t + a.seat * 0.21) * r;
  const cz = a.homeZ + Math.sin(t + a.seat * 0.21) * r;
  const landing = a.timer < 0 && a.fear < ALERT_AT;
  turnTo(a, landing ? bearing(a, a.homeX + Math.sin(a.seat) * 6, a.homeZ + Math.cos(a.seat * 1.3) * 6) : bearing(a, cx, cz), landing ? 1.8 : 1.3, dt);
  a.speed = lerp(a.speed, landing ? 4 : a.species.run * 0.85, Math.min(1, dt * 2));
  a.x += Math.sin(a.heading) * a.speed * dt;
  a.z += Math.cos(a.heading) * a.speed * dt;
  const want = landing ? 0 : 9 + (a.seat % 7) * 0.9;
  a.lift = Math.max(0, a.lift + clamp(want - a.lift, landing ? -2.4 : -2, 3.4) * dt);
  if (landing && a.lift < 0.25) {
    if (canStand(a, s, a.x, a.z)) {
      a.state = 'graze';
      a.lift = 0;
      a.speed = 0;
      a.timer = 4 + s.rng() * 8;
    } else a.lift = 0.3;
  }
});

const alert = act<Mind>(({ a, s }, dt) => {
  a.state = 'alert';
  a.speed = lerp(a.speed, 0, Math.min(1, dt * 6));
  turnTo(a, bearing(a, s.player.x, s.player.z), 2.2, dt);
  a.headPitch = lerp(a.headPitch, -0.25, Math.min(1, dt * 6));
});

const hover = act<Mind>(({ a, s }, dt) => {
  a.state = 'hover';
  a.timer -= dt;
  if (a.timer <= 0) {
    a.timer = 1.5 + s.rng() * 3;
    a.goalX = a.homeX + (s.rng() - 0.5) * 14;
    a.goalZ = a.homeZ + (s.rng() - 0.5) * 14;
  }
  turnTo(a, bearing(a, a.goalX, a.goalZ) + Math.sin(a.phase * 0.31) * 0.9, 3, dt);
  a.speed = lerp(a.speed, a.fear > ALERT_AT ? a.species.run : a.species.walk, Math.min(1, dt * 2));
  a.x += Math.sin(a.heading) * a.speed * dt;
  a.z += Math.cos(a.heading) * a.speed * dt;
  a.lift = lerp(a.lift, 1.3 + 0.55 * Math.sin(a.phase * 0.11 + a.seat) + a.fear * 2.5, Math.min(1, dt));
});

const rest = act<Mind>(({ a }, dt) => {
  a.state = 'rest';
  a.speed = lerp(a.speed, 0, Math.min(1, dt * 4));
  a.headPitch = lerp(a.headPitch, 0.12, Math.min(1, dt * 2));
});

const leap = act<Mind>(({ a, s }, dt) => {
  if (a.state !== 'leap') {
    a.state = 'leap';
    a.vy = a.species.body === 'hare' ? 3.1 : 4.2;
    a.lift = 0.01;
    a.speed = Math.max(a.speed, 2.8);
  }
  a.vy -= 9.8 * dt;
  a.lift += a.vy * dt;
  stride(a, s, 3.2, dt);
  if (a.lift <= 0) {
    a.lift = 0;
    a.vy = 0;
    a.state = 'walk';
    a.timer = 1 + s.rng() * 2;
  }
});

/** Everyday life: pick a spot nearby, walk there, feed, look around, repeat. */
const forage = act<Mind>(({ a, s }, dt) => {
  a.timer -= dt;
  const body = a.species.body;
  if (a.state !== 'walk' && a.state !== 'graze' && a.state !== 'fish') {
    a.state = 'graze';
    a.timer = 1 + s.rng() * 3;
  }
  if (a.timer <= 0) {
    if (a.state === 'walk') {
      a.state = body === 'wader' ? 'fish' : 'graze';
      a.timer = body === 'hare' ? 1 + s.rng() * 3 : 4 + s.rng() * 9;
    } else {
      a.state = 'walk';
      a.timer = 2 + s.rng() * 6;
      const r = body === 'bird' ? 6 : body === 'wader' ? 10 : 20;
      for (let k = 0; k < 6; k++) {
        a.goalX = a.homeX + (s.rng() - 0.5) * 2 * r;
        a.goalZ = a.homeZ + (s.rng() - 0.5) * 2 * r;
        if (canStand(a, s, a.goalX, a.goalZ)) break;
      }
    }
  }
  if (a.state === 'walk') {
    turnTo(a, bearing(a, a.goalX, a.goalZ), 1.8, dt);
    const near = Math.hypot(a.goalX - a.x, a.goalZ - a.z) < 1;
    stride(a, s, near ? 0 : a.species.walk, dt);
    if (near) a.timer = Math.min(a.timer, 0.2);
    a.headPitch = lerp(a.headPitch, 0.05, Math.min(1, dt * 3));
  } else {
    a.speed = lerp(a.speed, 0, Math.min(1, dt * 5));
    const dip = a.state === 'fish' ? (Math.sin(a.phase * 0.35) > 0.93 ? 1.1 : 0.1) : 0.85 + 0.12 * Math.sin(a.timer * 3);
    a.headPitch = lerp(a.headPitch, body === 'fox' ? dip * 0.5 : dip, Math.min(1, dt * (a.state === 'fish' ? 9 : 2.5)));
  }
});

const springs = (m: Mind): boolean => (m.a.species.body === 'goat' || m.a.species.body === 'hare') && m.a.state === 'walk' && m.a.speed > 0.4 && m.s.rng() < (m.a.species.body === 'hare' ? 0.03 : 0.012);

/** The one tree every species shares; bodies differ in what each branch does. */
export const brain: Node<Mind> = selector<Mind>(
  sequence(when((m) => m.a.species.body === 'moth'), hover),
  sequence(when((m) => m.a.state === 'leap'), leap),
  sequence(when((m) => m.a.state === 'fly'), fly),
  sequence(when((m) => m.a.fear >= FLEE_AT || (m.a.state === 'flee' && m.a.timer > 0 && m.a.fear > 0.1)), flee),
  sequence(when((m) => m.a.fear >= ALERT_AT), alert),
  sequence(when(springs), leap),
  sequence(when((m) => m.s.night && !m.a.species.hours.some(([a, b]) => a > b) && m.a.species.body !== 'bird' && m.a.seat % 3 !== 0), rest),
  forage,
);

/** Advances one animal. `dt` should stay below about 0.1 s. */
export function updateAnimal(a: Animal, s: Surroundings, dt: number): void {
  const seen = awareness(a, s) * (0.55 + a.species.shyness * 0.75);
  // Fear rises fast and fades slowly, so one bad step can be waited out.
  a.fear = clamp01(a.fear + (seen > a.fear ? (seen - a.fear) * 2.6 : (seen - a.fear) * 0.16) * dt);
  if (a.state === 'flee') a.timer -= dt;
  brain({ a, s }, dt);
  a.phase += dt * (a.state === 'fly' ? 17 : a.state === 'hover' ? 26 : 2 + a.speed * (6 / Math.max(0.35, a.species.size * 1.5)));
  const ground = s.height(a.x, a.z);
  const w = isFlying(a) ? s.water(a.x, a.z) : null;
  const target = Math.max(ground, w ?? -Infinity) + a.lift;
  a.y = isFlying(a) ? lerp(a.y, target, Math.min(1, dt * 3)) : target;
}
