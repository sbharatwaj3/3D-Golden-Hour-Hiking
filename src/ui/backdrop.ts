import { Simplex } from '../world/noise';

/** Title picture: layered ridges at sunrise, drawn once per window size. */
export function paintBackdrop(c: HTMLCanvasElement): void {
  const w = (c.width = Math.min(2200, innerWidth * devicePixelRatio));
  const h = (c.height = Math.min(1400, innerHeight * devicePixelRatio));
  const g = c.getContext('2d')!;
  const n = new Simplex(77);
  const sky = g.createLinearGradient(0, 0, 0, h * 0.72);
  for (const [t, k] of [[0, '#7fa5ad'], [0.35, '#c9c8ae'], [0.62, '#f0c27c'], [0.85, '#ec9a52'], [1, '#dd7a45']] as const) sky.addColorStop(t, k);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  const sx = w * 0.69;
  const sy = h * 0.5;
  const glow = g.createRadialGradient(sx, sy, 0, sx, sy, h * 0.75);
  glow.addColorStop(0, 'rgba(255,240,200,.95)');
  glow.addColorStop(0.07, 'rgba(255,226,160,.7)');
  glow.addColorStop(1, 'rgba(255,190,110,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#fff6dc';
  g.beginPath();
  g.arc(sx, sy, h * 0.037, 0, 7);
  g.fill();
  const layers = 7;
  const far = [222, 142, 92];
  const near = [24, 32, 28];
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1);
    const base = h * (0.55 + 0.4 * t ** 1.25);
    const amp = h * (0.13 - 0.05 * t);
    const color = far.map((v, k) => Math.round(v + (near[k]! - v) * t ** 0.62));
    const fill = g.createLinearGradient(0, base - amp, 0, base + h * 0.22);
    fill.addColorStop(0, `rgb(${color.join()})`);
    fill.addColorStop(1, `rgb(${color.map((v, k) => Math.round(v + (far[k]! * 1.05 - v) * 0.42 * (1 - t))).join()})`);
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 2) {
      const u = (x / h) * (1.1 + t * 1.6) + i * 9.7;
      let y = base - amp * (n.ridged(u * 0.62, i * 3.1, 5) * 1.4 - 0.5) * (1 - t * 0.35);
      if (i >= layers - 2) {
        // Nearest ridges carry a line of pines.
        const cell = h * (i === layers - 1 ? 0.021 : 0.011);
        const k = Math.floor(x / cell);
        const d = Math.abs((x / cell) % 1 - 0.5) * 2;
        const tall = cell * (2.2 + 2.6 * (0.5 + 0.5 * n.noise(k * 0.37, i))) * (n.noise(k * 0.11, i + 5) > -0.45 ? 1 : 0.15);
        y -= Math.max(0, 1 - d) * tall * (0.82 + 0.18 * Math.sin((1 - d) * 19));
      }
      g.lineTo(x, y);
    }
    g.lineTo(w, h);
    g.fill();
  }
}
