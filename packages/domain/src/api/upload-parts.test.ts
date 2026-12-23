// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest';

import { largeUploadRoutes } from '../files/large.ts';
import { UPLOAD_PART_BYTES } from '../files/types.ts';
import { idSchema } from '../id.ts';
import type { call, upload, UploadSignal } from './call.ts';
import { ProblemError } from './problem.ts';
import { uploadInParts } from './upload-parts.ts';

const THING = '11111111-1111-4111-8111-111111111111';
const UPLOAD = '22222222-2222-4222-8222-222222222222';
const PARTS = [
  '33333333-3333-4333-8333-333333333331',
  '33333333-3333-4333-8333-333333333332',
] as const;
const SIZE = UPLOAD_PART_BYTES + 3_000_000;

const routes = largeUploadRoutes(
  {
    audience: 'console',
    module: 'platform',
    permission: 'platform.settings.manage',
    scope: 'tenant',
  },
  '/console/things/:thingId/uploads',
  { thingId: idSchema },
);

const file = {
  name: 'Film.pdf',
  size: SIZE,
  slice: (start: number, end: number) => ({ size: end - start, start }),
};

type State = 'receiving' | 'checking' | 'ready' | 'refused';

/** A server that answers `states` in turn once the upload is finished, and fails a part, or the finish, as told. */
function server(
  states: readonly State[],
  failures: (Error | undefined)[] = [],
  finishFailures: Error[] = [],
) {
  const steps: string[] = [];
  const left = [...states];
  const status = () => {
    const state = left.length > 1 ? left.shift() : left[0];
    return { id: UPLOAD, state, refusal: state === 'refused' ? 'infected' : null };
  };
  const ask = vi.fn((route: { method: string; path: string }) => {
    const step = `${route.method} ${route.path.replace('/console/things/:thingId/uploads', '')}`;
    steps.push(step.trim());
    if (step.trim() === 'POST') {
      return Promise.resolve({ id: UPLOAD, partBytes: UPLOAD_PART_BYTES, parts: PARTS });
    }
    const failure = step.endsWith('/finish') ? finishFailures.shift() : undefined;
    if (failure !== undefined) return Promise.reject(failure);
    return Promise.resolve(route.method === 'DELETE' ? undefined : status());
  });
  const send = vi.fn(
    (
      _route: unknown,
      input: { params: Record<string, string> },
      part: { size: number; name: string },
      options: { onProgress?: (sent: number, total: number) => void },
    ) => {
      steps.push(`part ${input.params['partId'] ?? ''} ${String(part.size)} ${part.name}`);
      const failure = failures.shift();
      if (failure !== undefined) return Promise.reject(failure);
      options.onProgress?.(part.size, part.size);
      return Promise.resolve({ id: UPLOAD, state: 'receiving', refusal: null });
    },
  );
  const waits: number[] = [];
  const run = (signal?: UploadSignal, onProgress?: (sent: number, total: number) => void) =>
    uploadInParts(routes, { thingId: THING }, file, {
      ask: ask as unknown as typeof call,
      send: send as unknown as typeof upload,
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      ...(signal === undefined ? {} : { signal }),
      ...(onProgress === undefined ? {} : { onProgress }),
    });
  return { run, steps, waits, left };
}

describe('uploadInParts', () => {
  it('begins, sends each part in order, finishes, and waits for the scan', async () => {
    const { run, steps } = server(['checking', 'checking', 'ready']);
    const progress: number[] = [];
    await expect(run(undefined, (sent) => progress.push(sent))).resolves.toBe(UPLOAD);
    expect(steps).toEqual([
      'POST',
      `part ${PARTS[0]} ${String(UPLOAD_PART_BYTES)} Film.pdf`,
      `part ${PARTS[1]} 3000000 Film.pdf`,
      'POST /:uploadId/finish',
      'GET /:uploadId',
      'GET /:uploadId',
    ]);
    // The whole size only once every part is in, since that is when the page says "Checking".
    expect(progress).toEqual([UPLOAD_PART_BYTES, SIZE - 1, SIZE]);
  });

  it('sends a part again after a dropped connection, and gives up on a refusal', async () => {
    const dropped = server(['ready'], [new ProblemError(0, 'No connection.')]);
    await expect(dropped.run()).resolves.toBe(UPLOAD);
    expect(dropped.steps.filter((step) => step.startsWith(`part ${PARTS[0]}`))).toHaveLength(2);
    expect(dropped.waits).toEqual([1_000]);

    const refused = server(['ready'], [new ProblemError(404, 'Gone.')]);
    await expect(refused.run()).rejects.toMatchObject({ status: 404 });
    expect(refused.steps.at(-1)).toBe('DELETE /:uploadId');
  });

  it('stops trying a part that keeps failing, and cancels the upload', async () => {
    const down = () => new ProblemError(503, 'Busy.');
    const { run, steps } = server(['ready'], [down(), down(), down(), down()]);
    await expect(run()).rejects.toMatchObject({ status: 503 });
    expect(steps.filter((step) => step.startsWith('part'))).toHaveLength(4);
    expect(steps.at(-1)).toBe('DELETE /:uploadId');
  });

  it('says in words why a scanned file was not taken', async () => {
    await expect(server(['checking', 'refused']).run()).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/virus/i) as string,
    });
  });

  it('says again that the last part was sent, when the first time was lost', async () => {
    const { run, steps, waits } = server(['ready'], [], [new ProblemError(503, 'Busy.')]);
    await expect(run()).resolves.toBe(UPLOAD);
    expect(steps.slice(-2)).toEqual(['POST /:uploadId/finish', 'POST /:uploadId/finish']);
    expect(waits).toEqual([1_000]);
  });

  it('stops watching a slow scan without cancelling it, and carries on when the file is chosen again', async () => {
    const { run, steps, waits, left } = server(['checking']);
    await expect(run()).rejects.toMatchObject({ status: 503 });
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(11 * 60_000);
    expect(steps).not.toContain('DELETE /:uploadId');

    const sent = steps.length;
    left.splice(0, 1, 'checking', 'ready');
    await expect(run()).resolves.toBe(UPLOAD);
    expect(steps.slice(sent)).toEqual(['GET /:uploadId', 'GET /:uploadId']);
  });

  it('sends a file again when its slow scan ended in a refusal', async () => {
    const slow = server(['checking']);
    await expect(slow.run()).rejects.toMatchObject({ status: 503 });
    const refused = server(['refused']);
    await expect(refused.run()).rejects.toMatchObject({ status: 400 });
    expect(refused.steps.slice(0, 2)).toEqual(['GET /:uploadId', 'POST']);
  });

  it('stops where it is when the person leaves, and cancels the upload', async () => {
    const { run, steps } = server(['ready']);
    const reason = new Error('Left the page.');
    let aborted = false;
    const signal: UploadSignal = {
      get aborted() {
        return aborted;
      },
      reason,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    await expect(
      run(signal, () => {
        aborted = true;
      }),
    ).rejects.toBe(reason);
    expect(steps.filter((step) => step.startsWith('part'))).toHaveLength(1);
    expect(steps.at(-1)).toBe('DELETE /:uploadId');
  });
});
