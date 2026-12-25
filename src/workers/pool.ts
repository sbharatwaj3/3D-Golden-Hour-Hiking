import type { ChunkMesh } from '../world/chunk';
import type { PlantBatch } from '../world/foliage';
import type { WorldData } from '../world/types';
import type { WorkerRequest, WorkerResponse } from './protocol';

/** The part of Worker the pool uses; tests pass in a fake. */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  onmessage: ((e: MessageEvent<WorkerResponse>) => void) | null;
  terminate(): void;
}

type Body<T> = T extends { id: number } ? Omit<T, 'id'> : never;
type RequestBody = Body<WorkerRequest>;

interface Job {
  body: RequestBody;
  priority: number;
  key: string;
  resolve(r: WorkerResponse): void;
  reject(e: Error): void;
}

/** Runs world jobs on several workers, most urgent first, and lets queued jobs be cancelled. */
export class WorldPool {
  private readonly workers: WorkerLike[];
  private readonly busy = new Map<WorkerLike, { id: number; job: Job }>();
  private queue: Job[] = [];
  private nextId = 1;
  private onProgress: ((stage: string, f: number) => void) | null = null;

  constructor(make: () => WorkerLike, readonly size: number) {
    this.workers = Array.from({ length: Math.max(1, size) }, make);
    for (const w of this.workers) w.onmessage = (e) => this.receive(w, e.data);
  }

  get pending(): number {
    return this.queue.length + this.busy.size;
  }

  private receive(w: WorkerLike, r: WorkerResponse): void {
    if (r.type === 'progress') {
      this.onProgress?.(r.stage, r.f);
      return;
    }
    const running = this.busy.get(w);
    if (!running || running.id !== r.id) return;
    this.busy.delete(w);
    if (r.type === 'error') running.job.reject(new Error(r.message));
    else running.job.resolve(r);
    this.pump();
  }

  private send(w: WorkerLike, job: Job): void {
    const id = this.nextId++;
    this.busy.set(w, { id, job });
    w.postMessage({ ...job.body, id } as WorkerRequest);
  }

  private pump(): void {
    if (!this.queue.length) return;
    for (const w of this.workers) {
      if (this.busy.has(w)) continue;
      let best = -1;
      for (let i = 0; i < this.queue.length; i++) if (best < 0 || this.queue[i]!.priority < this.queue[best]!.priority) best = i;
      if (best < 0) return;
      this.send(w, this.queue.splice(best, 1)[0]!);
    }
  }

  private run(body: RequestBody, priority: number, key: string): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      this.queue.push({ body, priority, key, resolve, reject });
      this.pump();
    });
  }

  /** Drops queued jobs whose key is no longer wanted. Their promises resolve to null through the callers below. */
  cancel(unwanted: (key: string) => boolean): void {
    const keep: Job[] = [];
    for (const j of this.queue) {
      if (j.key && unwanted(j.key)) j.reject(new CancelledError());
      else keep.push(j);
    }
    this.queue = keep;
  }

  /** Generates a world on one worker, then hands the result to all the others. */
  async openWorld(seed: number, progress?: (stage: string, f: number) => void): Promise<WorldData> {
    this.cancel(() => true);
    this.onProgress = progress ?? null;
    const r = await this.run({ type: 'generate', seed }, -1e9, '');
    this.onProgress = null;
    if (r.type !== 'world') throw new Error('Unexpected worker reply');
    await Promise.all(
      this.workers.map(
        (w) =>
          new Promise<void>((resolve, reject) => {
            const job: Job = { body: { type: 'load', world: r.world }, priority: -1e9, key: '', resolve: () => resolve(), reject };
            this.send(w, job);
          }),
      ),
    );
    return r.world;
  }

  async chunk(x: number, z: number, size: number, priority: number, key: string): Promise<ChunkMesh | null> {
    const r = await this.run({ type: 'chunk', x, z, size }, priority, key).catch(cancelled);
    return r?.type === 'chunk' ? r.mesh : null;
  }

  async plants(kind: 'big' | 'small', cx: number, cz: number, priority: number, key: string): Promise<PlantBatch[] | null> {
    const r = await this.run({ type: kind, cx, cz }, priority, key).catch(cancelled);
    return r?.type === 'plants' ? r.batches : null;
  }

  dispose(): void {
    this.cancel(() => true);
    for (const w of this.workers) w.terminate();
  }
}

class CancelledError extends Error {}
function cancelled(e: unknown): null {
  if (e instanceof CancelledError) return null;
  throw e;
}
