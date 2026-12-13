import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import {
  streamZip,
  zipStreamLength,
} from '../../src/modules/lifecycle/zip-stream.js';

describe('personal export streaming ZIP', () => {
  it('emits the first local header before consuming large entry bytes and produces a valid archive', async () => {
    let largeReads = 0;
    const entries = [
      {
        name: 'small.json',
        size: 2,
        open: async function* () {
          yield new TextEncoder().encode('{}');
        },
      },
      {
        name: 'documents/large.bin',
        size: 3,
        open: async function* () {
          largeReads += 1;
          yield new Uint8Array([1, 2, 3]);
        },
      },
    ];
    const iterator = streamZip(entries)[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.done).toBe(false);
    expect(largeReads).toBe(0);

    const chunks = [first.value!];
    for (;;) {
      const next = await iterator.next();
      if (next.done) break;
      chunks.push(next.value);
    }
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const archive = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      archive.set(chunk, offset);
      offset += chunk.length;
    }
    expect(length).toBe(zipStreamLength(entries));
    const files = unzipSync(archive);
    expect(new TextDecoder().decode(files['small.json'])).toBe('{}');
    expect(Array.from(files['documents/large.bin'] ?? [])).toEqual([1, 2, 3]);
  });
});
