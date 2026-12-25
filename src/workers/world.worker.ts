import { createHandler } from './handler';
import type { WorkerRequest } from './protocol';

const scope = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null };
const handle = createHandler((m, t) => scope.postMessage(m, t));
scope.onmessage = (e) => handle(e.data);
