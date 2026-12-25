import type { Camp, Game } from '../game/game';
import { BIOMES } from '../world/biomes';
import { GRID_CELL, GRID_N, HALF, NAV_N, RIVER_STRIDE } from '../world/types';
import type { World } from '../world/world';
import { h } from './dom';

const cache = new WeakMap<World, HTMLCanvasElement>();
const SIZE = 1026;
const at = (v: number): number => ((v + HALF) / (HALF * 2)) * SIZE;

/** Hand-tinted relief map, painted once per world. */
function paint(w: World): HTMLCanvasElement {
  const done = cache.get(w);
  if (done) return done;
  const c = h('canvas', { width: SIZE, height: SIZE });
  const g = c.getContext('2d')!;
  const small = h('canvas', { width: GRID_N, height: GRID_N });
  const sg = small.getContext('2d')!;
  const img = sg.createImageData(GRID_N, GRID_N);
  const tint = BIOMES.map((b) => [1, 3, 5].map((k) => parseInt(b.map.slice(k, k + 2), 16)));
  const { heights, biomes, lakeGrid } = w.data;
  for (let j = 0; j < GRID_N; j++) {
    for (let i = 0; i < GRID_N; i++) {
      const k = j * GRID_N + i;
      const y = heights[k]!;
      const e = heights[k + (i < GRID_N - 1 ? 1 : 0)]! - y;
      const s = heights[k + (j < GRID_N - 1 ? GRID_N : 0)]! - y;
      const shade = Math.max(0.55, Math.min(1.3, 1.02 - (e + s) * (0.6 / GRID_CELL)));
      // Contour lines every 40 m, a little darker every 200 m.
      const line = Math.floor(y / 40) !== Math.floor((y + e) / 40) || Math.floor(y / 40) !== Math.floor((y + s) / 40);
      const water = y <= 0 || lakeGrid[k];
      const base = water ? [143, 176, 184] : tint[biomes[Math.min(NAV_N - 1, j >> 1) * NAV_N + Math.min(NAV_N - 1, i >> 1)]!]!;
      for (let q = 0; q < 3; q++) img.data[k * 4 + q] = water ? base[q]! : (base[q]! * 0.62 + [242, 235, 220][q]! * 0.38) * shade * (line ? 0.88 : 1);
      img.data[k * 4 + 3] = 255;
    }
  }
  sg.putImageData(img, 0, 0);
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, 0, 0, SIZE, SIZE);
  g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = '#6f9aa6';
  for (const r of w.data.rivers) {
    g.beginPath();
    for (let i = 0; i < r.pts.length; i += RIVER_STRIDE) g.lineTo(at(r.pts[i]!), at(r.pts[i + 1]!));
    g.lineWidth = 2.2;
    g.stroke();
  }
  g.strokeStyle = '#7a4a2c';
  g.lineWidth = 2;
  g.setLineDash([7, 5]);
  for (const t of w.data.trails) {
    g.beginPath();
    for (let i = 0; i < t.pts.length; i += 2) g.lineTo(at(t.pts[i]!), at(t.pts[i + 1]!));
    g.stroke();
  }
  cache.set(w, c);
  return c;
}

/** The map with everything found so far. Camps become buttons when the player can travel. */
export function mapView(g: Game, travel: ((c: Camp) => void) | null): HTMLElement {
  const box = h('div', { class: 'mapwrap' });
  const c = h('canvas', { width: SIZE, height: SIZE });
  c.getContext('2d')!.drawImage(paint(g.world), 0, 0);
  box.append(c);
  const pos = (x: number, z: number): Record<string, string> => ({ left: `${(at(x) / SIZE) * 100}%`, top: `${(at(z) / SIZE) * 100}%` });
  const known = new Set(g.save.discovered);
  const camps = g.camps();
  for (const p of g.world.data.pois) {
    if (camps.some((k) => k.id === p.id)) continue;
    if (known.has(p.id)) box.append(h('div', { class: 'pin', style: pos(p.x, p.z) }, h('i'), p.name));
    else if (Math.hypot(p.x - g.player.x, p.z - g.player.z) < 900) box.append(h('div', { class: 'pin unknown', style: pos(p.x, p.z) }, h('i'), '?'));
  }
  for (const k of camps) {
    const here = g.nearCamp?.id === k.id;
    box.append(travel && !here ? h('button', { class: 'pin camp', style: pos(k.x, k.z), onclick: () => travel(k) }, h('i'), k.name) : h('div', { class: 'pin camp', style: pos(k.x, k.z) }, h('i'), k.name));
  }
  box.append(h('div', { class: 'pin me', style: pos(g.player.x, g.player.z) }, h('i')));
  return box;
}
