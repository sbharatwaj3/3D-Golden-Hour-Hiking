import { buildChunk } from '../world/chunk';
import { plantBig, plantSmall } from '../world/foliage';
import { World } from '../world/world';
import { generateWorld } from '../world/worldgen';
import type { WorkerRequest, WorkerResponse } from './protocol';

export type Post = (message: WorkerResponse, transfer?: Transferable[]) => void;

/** The worker's logic, kept apart from the worker globals so tests can drive it directly. */
export function createHandler(post: Post): (req: WorkerRequest) => void {
  let world: World | null = null;
  const need = (): World => {
    if (!world) throw new Error('Worker has no world loaded');
    return world;
  };
  return (req) => {
    const id = req.id;
    try {
      switch (req.type) {
        case 'generate': {
          const data = generateWorld(req.seed, (stage, f) => post({ type: 'progress', id, stage, f }));
          world = new World(data);
          post({ type: 'world', id, world: data });
          break;
        }
        case 'load':
          world = new World(req.world);
          post({ type: 'ready', id });
          break;
        case 'chunk': {
          const mesh = buildChunk(need(), req.x, req.z, req.size);
          post({ type: 'chunk', id, mesh }, [mesh.position.buffer, mesh.normal.buffer, mesh.color.buffer, mesh.aux.buffer] as Transferable[]);
          break;
        }
        case 'big':
        case 'small': {
          const batches = (req.type === 'big' ? plantBig : plantSmall)(need(), req.cx, req.cz);
          post({ type: 'plants', id, batches }, batches.map((b) => b.data.buffer as ArrayBuffer));
          break;
        }
      }
    } catch (e) {
      post({ type: 'error', id, message: e instanceof Error ? e.message : String(e) });
    }
  };
}
