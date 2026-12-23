// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files too large to hold (ADR 0065), as streams: what a scan finds on the
// way, and that nobody is given a whole file whose bytes are not the ones
// that were scanned.

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { drained } from '../../../test/uploads.ts';
import { copyObject, inspect, verified } from './large.ts';
import type { StreamedContent } from './storage.ts';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest();
const body = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(300_000, 'accounts ')]);
const expected = { bytes: body.length, sha256: sha256(body) };

async function* pieces(bytes: Buffer, size = 65_536): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) {
    await Promise.resolve();
    yield bytes.subarray(at, at + size);
  }
}

/** What a reader was given before the stream ended or failed. */
async function given(stream: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  try {
    for await (const chunk of stream) chunks.push(chunk);
    return { bytes: Buffer.concat(chunks), failed: false };
  } catch {
    return { bytes: Buffer.concat(chunks), failed: true };
  }
}

describe('inspect', () => {
  it('finds the size, hash and type of the bytes it scans, in one pass', async () => {
    let scanned: Buffer = Buffer.alloc(0);
    const found = await inspect(
      pieces(body),
      async (content) => {
        scanned = await drained(content);
        return 'clean';
      },
      body.length,
    );
    expect(scanned.equals(body)).toBe(true);
    expect(found).toEqual({ verdict: 'clean', type: 'application/pdf', ...expected });
  });

  it('stops at the largest size allowed', async () => {
    await expect(
      inspect(
        pieces(body),
        async (content) => {
          await drained(content);
          return 'clean';
        },
        body.length - 1,
      ),
    ).rejects.toThrow('larger than its row says');
  });
});

describe('inspect, when the bytes stop part-way', () => {
  async function* cut(): AsyncGenerator<Uint8Array> {
    yield* pieces(body.subarray(0, 65_536));
    throw new Error('The connection was reset.');
  }

  it('fails, rather than blaming the file, whatever the scanner made of it', async () => {
    const scan = (content: AsyncIterable<Uint8Array>) =>
      drained(content).then(
        () => 'clean' as const,
        () => 'error' as const,
      );
    await expect(inspect(cut(), scan, body.length)).rejects.toThrow('part-way');
  });

  it('keeps the verdict on a file the scanner refused of its own accord', async () => {
    const found = await inspect(pieces(body), () => Promise.resolve('error' as const), body.length);
    expect(found.verdict).toBe('error');
  });
});

describe('verified', () => {
  it('gives every byte of a file that is what was scanned', async () => {
    const read = await given(verified(pieces(body), expected));
    expect(read.failed).toBe(false);
    expect(read.bytes.equals(body)).toBe(true);
  });

  it.each([
    ['a changed byte', Buffer.concat([body.subarray(0, -1), Buffer.from('X')])],
    ['a file cut short', body.subarray(0, -1)],
    ['a longer file', Buffer.concat([body, Buffer.from('X')])],
    ['an empty file', Buffer.alloc(0)],
  ])('fails before the end of %s', async (_, changed) => {
    const read = await given(verified(pieces(changed), expected));
    expect(read.failed).toBe(true);
    expect(read.bytes.length).toBeLessThan(expected.bytes);
  });
});

describe('copyObject', () => {
  const copying = (bytes: Buffer | null) => {
    const kept = new Map<string, Buffer>();
    const from = {
      get: () =>
        Promise.resolve(bytes === null ? null : ReadableStream.from<Uint8Array>(pieces(bytes))),
    };
    const to = {
      putStream: async (key: string, content: StreamedContent) => {
        kept.set(key, await drained(content.body));
      },
    };
    return { kept, run: () => copyObject(from, 'from', to, 'to', expected) };
  };

  it('writes exactly the bytes that were scanned, or fails', async () => {
    const good = copying(body);
    await good.run();
    expect(good.kept.get('to')?.equals(body)).toBe(true);

    const changed = copying(Buffer.concat([body.subarray(0, -1), Buffer.from('X')]));
    await expect(changed.run()).rejects.toThrow('changed after it was scanned');
    expect(changed.kept.size).toBe(0);
    await expect(copying(null).run()).rejects.toThrow('missing');
  });
});
