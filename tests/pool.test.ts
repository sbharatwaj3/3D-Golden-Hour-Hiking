import { describe, expect, it } from 'vitest';
import { WorldPool, type WorkerLike } from '../src/workers/pool';
import { createHandler } from '../src/workers/handler';
import type { WorkerRequest, WorkerResponse } from '../src/workers/protocol';
import { worldFor } from './helpers';

/** Runs the real handler in this thread, one message per tick. */
class LocalWorker implements WorkerLike {
  onmessage: ((e: MessageEvent<WorkerResponse>) => void) | null = null;
  log: WorkerRequest[] = [];
  private readonly handle = createHandler((m) => this.onmessage?.({ data: m } as MessageEvent<WorkerResponse>));
  postMessage(m: WorkerRequest): void {
    this.log.push(m);
    setTimeout(() => this.handle(m), 0);
  }
  terminate(): void {
    this.onmessage = null;
  }
}

describe('worker pool', () => {
  it('opens a world on every worker and serves jobs', async () => {
    const pool = new WorldPool(() => new LocalWorker(), 3);
    const stages: string[] = [];
    const data = await pool.openWorld(5, (s) => stages.push(s));
    expect(stages.length).toBeGreaterThan(3);
    expect(data.seed).toBe(5);
    const [chunk, big, small] = await Promise.all([pool.chunk(0, 0, 128, 0, 'a'), pool.plants('big', 0, 0, 0, 'b'), pool.plants('small', 0, 0, 0, 'c')]);
    expect(chunk!.position.length).toBeGreaterThan(1000);
    expect(big).not.toBeNull();
    expect(small).not.toBeNull();
    pool.dispose();
  });
  it('runs urgent jobs first and cancels queued ones', async () => {
    let w!: LocalWorker;
    const pool = new WorldPool(() => (w = new LocalWorker()), 1);
    w.postMessage({ type: 'load', id: -1, world: worldFor(5).data });
    const first = pool.chunk(0, 0, 128, 5, 'first');
    const late = pool.chunk(1, 0, 128, 9, 'late');
    const soon = pool.chunk(2, 0, 128, 1, 'soon');
    const drop = pool.chunk(3, 0, 128, 2, 'drop');
    pool.cancel((k) => k === 'drop');
    expect(await drop).toBeNull();
    await Promise.all([first, late, soon]);
    const xs = w.log.filter((m) => m.type === 'chunk').map((m) => (m as { x: number }).x);
    expect(xs).toEqual([0, 2, 1]);
    expect(pool.pending).toBe(0);
  });
  it('reports errors from the worker', async () => {
    const pool = new WorldPool(() => new LocalWorker(), 1);
    await expect(pool.chunk(0, 0, 128, 0, 'x')).rejects.toThrow('no world');
  });
});
