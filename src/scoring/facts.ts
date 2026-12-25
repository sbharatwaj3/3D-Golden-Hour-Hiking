import type { AnimalState } from '../game/wildlife/animal';
import type { Rarity } from '../game/wildlife/species';
import type { WeatherState } from '../sky/weather';
import type { BiomeId } from '../world/biomes';
import type { Medium } from '../camera/rig';
import type { ExposureMode } from '../camera/exposure';
import type { LightPhase } from '../sky/sun';

export interface AnimalInShot {
  species: string;
  name: string;
  rarity: Rarity;
  state: AnimalState;
  moving: boolean;
  speed: number;
  distance: number;
}

/** Everything known about a shot apart from its pixels. Stored with the photo for quests and replays. */
export interface ShotFacts {
  /** Camera tilt around the view axis, degrees. */
  roll: number;
  /** Camera pitch, degrees; negative looks down. */
  pitch: number;
  focal: number;
  aperture: number;
  shutter: number;
  iso: number;
  focus: number;
  mode: ExposureMode;
  medium: Medium;
  stock: string | null;
  tripod: boolean;
  /** Stops over or under the meter reading. */
  offset: number;
  drone: boolean;
  /** 0 to 1, how still the hands were. */
  steadiness: number;
  sunElevation: number;
  /** Angle between the view direction and the sun, degrees. */
  sunAngle: number;
  phase: LightPhase;
  hour: number;
  day: number;
  season: string;
  weather: WeatherState;
  cloud: number;
  fog: number;
  rain: number;
  snowing: boolean;
  /** 0 to 1 strength of each sight, as visible inside the frame. */
  rainbow: number;
  aurora: number;
  lightning: number;
  godRays: number;
  biome: BiomeId;
  altitude: number;
  place: string | null;
  landmark: string | null;
  animals: AnimalInShot[];
}
