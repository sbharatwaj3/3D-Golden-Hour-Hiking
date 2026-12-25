import type { ChunkMesh } from '../world/chunk';
import type { PlantBatch } from '../world/foliage';
import type { WorldData } from '../world/types';

export type WorkerRequest =
  | { type: 'generate'; id: number; seed: number }
  | { type: 'load'; id: number; world: WorldData }
  | { type: 'chunk'; id: number; x: number; z: number; size: number }
  | { type: 'big'; id: number; cx: number; cz: number }
  | { type: 'small'; id: number; cx: number; cz: number };

export type WorkerResponse =
  | { type: 'progress'; id: number; stage: string; f: number }
  | { type: 'world'; id: number; world: WorldData }
  | { type: 'ready'; id: number }
  | { type: 'chunk'; id: number; mesh: ChunkMesh }
  | { type: 'plants'; id: number; batches: PlantBatch[] }
  | { type: 'error'; id: number; message: string };
