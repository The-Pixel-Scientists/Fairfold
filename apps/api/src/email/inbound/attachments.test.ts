// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest';

import type { RequestFiles } from '../../platform/files/index.ts';
import { storeAttachments } from './attachments.ts';

const attachment = (name: string, size: number) => ({ name, bytes: Buffer.alloc(size) });

describe('storing what came attached', () => {
  it('keeps no more in all than the size of the file they came in', async () => {
    const store = vi.fn(({ name }: { name: string }) => Promise.resolve({ file: { id: name } }));
    const files = { store } as unknown as Pick<RequestFiles, 'store'>;
    const attachments = [attachment('a', 60), attachment('b', 60), attachment('c', 40)];

    const kept = await storeAttachments(files, { attachments } as never, 100);
    expect(kept.map(({ name, refusal }) => [name, refusal])).toEqual([
      ['a', null],
      ['b', 'too_large'],
      ['c', null],
    ]);
    expect(store).toHaveBeenCalledTimes(2);
    expect(
      (await storeAttachments(files, { attachments } as never)).map(({ refusal }) => refusal),
    ).toEqual([null, null, null]);
  });
});
