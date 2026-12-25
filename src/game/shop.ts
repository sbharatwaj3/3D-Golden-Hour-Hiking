import { FILM_STOCKS, type FilmStock } from '../camera/film';
import { LENSES } from '../camera/lenses';

export type GearId = 'tent' | 'boots1' | 'boots2' | 'tripod' | 'drone' | 'batteries' | 'pack';
export interface ShopItem {
  id: string;
  kind: 'lens' | 'film' | 'gear';
  name: string;
  price: number;
  blurb: string;
  /** Another item that must be owned first. */
  needs?: string;
}

const GEAR: readonly (ShopItem & { id: GearId })[] = [
  { id: 'tripod', kind: 'gear', name: 'Three-Leg Walnut tripod', price: 180, blurb: 'Holds still so you do not have to. Opens up shutters longer than a breath.' },
  { id: 'tent', kind: 'gear', name: 'Dayfold tent', price: 260, blurb: 'Pitch camp anywhere flat, once a day. Camps are places to sleep and to travel back to.' },
  { id: 'boots1', kind: 'gear', name: 'Ridge boots', price: 220, blurb: 'Climb ground a third steeper.' },
  { id: 'boots2', kind: 'gear', name: 'Goatfoot boots', price: 640, blurb: 'Where Bellhoofs go, you can follow. Mostly.', needs: 'boots1' },
  { id: 'pack', kind: 'gear', name: 'Featherframe pack', price: 300, blurb: 'Half as tiring on long climbs.' },
  { id: 'drone', kind: 'gear', name: 'Little Kestrel drone', price: 1200, blurb: 'Looks straight down. Six minutes of battery, and every animal hears it.' },
  { id: 'batteries', kind: 'gear', name: 'Spare drone cells', price: 240, blurb: 'Doubles flying time.', needs: 'drone' },
];

export const SHOP: readonly ShopItem[] = [
  ...LENSES.filter((l) => l.price > 0).map((l): ShopItem => ({ id: l.id, kind: 'lens', name: l.name, price: l.price, blurb: l.blurb })),
  ...GEAR,
  ...FILM_STOCKS.map((f: FilmStock): ShopItem => ({ id: f.id, kind: 'film', name: `${f.name}, 36 frames`, price: f.price, blurb: f.blurb })),
];

export interface Purse {
  money: number;
  lenses: string[];
  gear: string[];
  /** Unopened rolls by stock. */
  film: Record<string, number>;
}

export type Refusal = 'unknown' | 'owned' | 'needs' | 'money';
export function canBuy(p: Purse, id: string): Refusal | null {
  const item = SHOP.find((s) => s.id === id);
  if (!item) return 'unknown';
  if (item.kind !== 'film' && (p.lenses.includes(id) || p.gear.includes(id))) return 'owned';
  if (item.needs && !p.gear.includes(item.needs)) return 'needs';
  if (p.money < item.price) return 'money';
  return null;
}

/** Returns the purse after buying, or the same purse when the purchase is refused. Money never drops below zero. */
export function buy(p: Purse, id: string): Purse {
  if (canBuy(p, id)) return p;
  const item = SHOP.find((s) => s.id === id)!;
  const next: Purse = { ...p, money: p.money - item.price };
  if (item.kind === 'lens') next.lenses = [...p.lenses, id];
  else if (item.kind === 'gear') next.gear = [...p.gear, id];
  else next.film = { ...p.film, [id]: (p.film[id] ?? 0) + 1 };
  return next;
}

export const earn = (p: Purse, amount: number): Purse => ({ ...p, money: p.money + Math.max(0, Math.round(amount)) });

/** Steepest walkable ground as rise over run. */
export const climbLimit = (gear: readonly string[]): number => (gear.includes('boots2') ? 1.45 : gear.includes('boots1') ? 1.08 : 0.8);
/** Seconds of drone flight. */
export const droneBattery = (gear: readonly string[]): number => (gear.includes('batteries') ? 720 : 360);
