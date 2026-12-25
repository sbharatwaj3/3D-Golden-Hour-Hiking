import { clamp } from '../world/math';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export const PORTRAIT = { width: 1080, height: 1350 } as const;

/** Largest rectangle of the wanted shape that fits the picture, centred as near to (cx, cy) as the edges allow. */
export function cropRect(width: number, height: number, aspect: number, cx = 0.5, cy = 0.5): Rect {
  const w = Math.min(width, height * aspect);
  const h = Math.min(height, w / aspect);
  return { x: clamp(cx * width - w / 2, 0, width - w), y: clamp(cy * height - h / 2, 0, height - h), width: w, height: h };
}

/** Source rectangle for the 1080 x 1350 posting crop. */
export const portraitCrop = (width: number, height: number, cx = 0.5, cy = 0.5): Rect => cropRect(width, height, PORTRAIT.width / PORTRAIT.height, cx, cy);
