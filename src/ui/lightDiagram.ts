import type { PhotoRecord } from '../game/album';
import { sunPosition } from '../sky/sun';
import { dayOfYear, formatHour, hourOfDay } from '../sky/clock';
import { DEG } from '../world/math';

/** Plan view of a shot: where the sun travelled that day, where it stood, and where the lens pointed. */
export function drawLightDiagram(c: HTMLCanvasElement, p: PhotoRecord, latitude: number, startDay: number): void {
  c.width = 600;
  c.height = 330;
  const g = c.getContext('2d')!;
  const cx = 300;
  const cy = 165;
  const R = 138;
  const day = dayOfYear(p.pose.hours, startDay);
  const spot = (el: number, az: number): [number, number] => {
    const r = R * (1 - Math.max(-12, el) / 90);
    return [cx + r * Math.sin(az * DEG), cy - r * Math.cos(az * DEG)];
  };
  g.fillStyle = '#e6dcc6';
  g.beginPath();
  g.arc(cx, cy, R, 0, 7);
  g.fill();
  g.strokeStyle = '#cdbfa2';
  for (const e of [30, 60]) {
    g.beginPath();
    g.arc(cx, cy, R * (1 - e / 90), 0, 7);
    g.stroke();
  }
  g.fillStyle = '#6a6a58';
  g.font = '600 18px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const [t, az] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]] as const) g.fillText(t, cx + (R + 15) * Math.sin(az * DEG), cy - (R + 15) * Math.cos(az * DEG));
  g.lineWidth = 4;
  for (let i = 0; i < 288; i++) {
    const a = sunPosition(latitude, day, i / 12);
    const b = sunPosition(latitude, day, (i + 1) / 12);
    if (a.elevation < -8) continue;
    g.strokeStyle = a.elevation < -2 ? '#54729e' : a.elevation < 8 ? '#e39a32' : '#c9b98a';
    g.beginPath();
    g.moveTo(...spot(a.elevation, a.azimuth));
    g.lineTo(...spot(b.elevation, b.azimuth));
    g.stroke();
  }
  // View cone.
  const yaw = -p.pose.yaw;
  const half = Math.atan(18 / p.facts.focal);
  g.fillStyle = '#2a2f2a33';
  g.beginPath();
  g.moveTo(cx, cy);
  g.arc(cx, cy, R * 0.92, yaw - half - Math.PI / 2, yaw + half - Math.PI / 2);
  g.fill();
  const hour = hourOfDay(p.pose.hours);
  const sun = sunPosition(latitude, day, hour);
  if (sun.elevation > -12) {
    const [x, y] = spot(sun.elevation, sun.azimuth);
    g.fillStyle = '#e39a32';
    g.strokeStyle = '#7a4a10';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, 10, 0, 7);
    g.fill();
    g.stroke();
  }
  g.fillStyle = '#2a2f2a';
  g.beginPath();
  g.arc(cx, cy, 5, 0, 7);
  g.fill();
  g.textAlign = 'left';
  g.font = '500 17px sans-serif';
  g.fillText(formatHour(hour), 8, 20);
  g.fillText(`Sun ${sun.elevation.toFixed(0)}° ${sun.elevation >= 0 ? 'up' : 'below'}`, 8, 44);
}
