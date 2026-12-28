import type { Bytes } from '../rom/bytes';
import { applySelection } from './apply';
import type { Selection } from './features';
import { findProblem, sha1 } from './verify';

export type Request = { id: number } & ({ type: 'load'; file: File } | { type: 'patch'; selection: Selection });
export type Reply = { id: number } & (
  | { type: 'loaded'; problem?: string }
  | { type: 'patched'; data: Bytes; sha1: string }
  | { type: 'error'; message: string }
);

let rom: Bytes | undefined;

// Larger than any DS ROM: refuse before reading it into memory.
const MAX_SIZE = 512 * 1024 * 1024;

async function handle(request: Request): Promise<Reply> {
  const { id } = request;
  if (request.type === 'load') {
    rom = undefined;
    if (request.file.size > MAX_SIZE) return { id, type: 'loaded', problem: 'This file is too large to be a Nintendo DS ROM.' };
    const data = new Uint8Array(await request.file.arrayBuffer());
    const problem = await findProblem(data);
    if (!problem) rom = data;
    return { id, type: 'loaded', problem };
  }
  if (!rom) throw new Error('Choose a ROM first.');
  const data = applySelection(rom, request.selection);
  return { id, type: 'patched', data, sha1: await sha1(data) };
}

// One request at a time, in order.
let queue = Promise.resolve();
self.onmessage = (event: MessageEvent<Request>) => {
  const request = event.data;
  queue = queue.then(async () => {
    let reply: Reply;
    try {
      reply = await handle(request);
    } catch (e) {
      reply = { id: request.id, type: 'error', message: e instanceof Error ? e.message : String(e) };
    }
    self.postMessage(reply, { transfer: reply.type === 'patched' ? [reply.data.buffer] : [] });
  });
};
