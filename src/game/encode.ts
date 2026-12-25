import { PORTRAIT, portraitCrop } from '../camera/crop';
import type { Picture } from '../render/engine';

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the picture'))), type, quality));

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  return [c, g];
}

/** Full picture for the album (JPEG at top quality, to spare disk space) and a small preview. */
export async function encodePhoto(p: Picture): Promise<{ image: Blob; thumb: string }> {
  const [c, g] = canvas(p.width, p.height);
  g.putImageData(new ImageData(new Uint8ClampedArray(p.data.buffer), p.width, p.height), 0, 0);
  const [t, tg] = canvas(540, Math.round((540 * p.height) / p.width));
  tg.drawImage(c, 0, 0, t.width, t.height);
  return { image: await toBlob(c, 'image/jpeg', 0.96), thumb: t.toDataURL('image/jpeg', 0.84) };
}

/** Full-resolution PNG of a stored photo. */
export async function exportPng(image: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(image);
  const [c, g] = canvas(bmp.width, bmp.height);
  g.drawImage(bmp, 0, 0);
  return toBlob(c, 'image/png');
}

/** The 1080 x 1350 crop for posting, kept as close to the subject as the frame allows. */
export async function exportPortrait(image: Blob, cx: number, cy: number): Promise<Blob> {
  const bmp = await createImageBitmap(image);
  const r = portraitCrop(bmp.width, bmp.height, cx, cy);
  const [c, g] = canvas(PORTRAIT.width, PORTRAIT.height);
  g.drawImage(bmp, r.x, r.y, r.width, r.height, 0, 0, c.width, c.height);
  return toBlob(c, 'image/png');
}

export function download(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
