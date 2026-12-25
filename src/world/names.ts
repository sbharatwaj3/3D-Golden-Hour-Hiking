import type { LandmarkKind, PoiKind } from './types';
import { pick, type Rng } from './rng';

const FIRST = ['Amber', 'Hollow', 'Thistle', 'Lantern', 'Quiet', 'Marrow', 'Copper', 'Heron', 'Wren', 'Saltgrass', 'Longshadow', 'Juniper', 'Foxglove', 'Drift', 'Kettle', 'Larkspur', 'Ember', 'Moss', 'Pebble', 'Sorrel', 'Tamarin', 'Brindle', 'Cinder', 'Dapple', 'Fennel', 'Gable', 'Hush', 'Isen', 'Mallow', 'Nettle', 'Oriel', 'Plume', 'Rook', 'Sable', 'Tansy', 'Umber', 'Vesper', 'Willow', 'Yarrow', 'Bramble'];
const LAST: Record<PoiKind, readonly string[]> = {
  camp: ['Camp', 'Hearth', 'Rest', 'Bivouac', 'Clearing'],
  vista: ['Overlook', 'Point', 'Crown', 'Brow', 'Lookout', 'Shoulder'],
  waterfall: ['Falls', 'Veil', 'Leap', 'Cascade', 'Spout'],
  lake: ['Mere', 'Tarn', 'Water', 'Pool', 'Lake'],
  landmark: ['Marker'],
};
const MARK: Record<LandmarkKind, readonly string[]> = {
  cairn: ['Cairn', 'Stack'],
  'elder-tree': ['Elder Tree', 'Grandmother Pine'],
  'standing-stones': ['Stones', 'Ring'],
  'stone-arch': ['Arch', 'Window'],
  beacon: ['Beacon', 'Old Light'],
  hide: ['Hide', 'Bird Blind'],
};

export function makeName(rng: Rng, kind: PoiKind, used: Set<string>, landmark?: LandmarkKind): string {
  for (let tries = 0; ; tries++) {
    const tail = pick(rng, landmark ? MARK[landmark] : LAST[kind]);
    const name = `${pick(rng, FIRST)} ${tail}`;
    if (!used.has(name) || tries > 60) {
      used.add(name);
      return name;
    }
  }
}

const ADJ = ['misty', 'golden', 'quiet', 'mossy', 'windy', 'amber', 'silver', 'wild', 'dusky', 'gentle', 'frosty', 'sunlit', 'hidden', 'roaming', 'velvet', 'pebbled'];
const NOUN = ['otter', 'ridge', 'lantern', 'meadow', 'heron', 'canyon', 'thistle', 'harbor', 'comet', 'juniper', 'fox', 'delta', 'sparrow', 'summit', 'willow', 'ember'];

/** A friendly shareable seed such as "misty-otter-42". */
export const randomSeedText = (rng: Rng): string => `${pick(rng, ADJ)}-${pick(rng, NOUN)}-${10 + Math.floor(rng() * 90)}`;
