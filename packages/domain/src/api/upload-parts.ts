// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending a file of more than 10 MiB from a browser (ADR 0065): it is begun,
// sent a part at a time, finished, then watched until the worker has scanned
// it. A part that does not arrive is sent again, so a connection that drops
// for a moment does not cost the person the whole file. A scan that outlasts
// the wait is picked up again when the person chooses the same file again.
// The caller attaches the file once this answers.

import {
  uploadRefusalMessages,
  type largeUploadRoutes,
  type UploadStatus,
} from '../files/large.ts';
import { call, upload, type UploadFile, type UploadOptions } from './call.ts';
import { ProblemError } from './problem.ts';

/** The part of a browser `File` this reads, a piece at a time. */
export interface SliceableFile extends UploadFile {
  slice(start: number, end: number): object;
  /** When it last changed, which a browser's `File` has. */
  readonly lastModified?: number;
}

export interface UploadInPartsOptions extends Pick<
  UploadOptions,
  'basePath' | 'signal' | 'onProgress'
> {
  /** Tests pass their own. */
  readonly send?: typeof upload;
  readonly ask?: typeof call;
  readonly wait?: (ms: number) => Promise<void>;
}

/** How long to wait before each new try of a part, or of the word that the last one was sent. */
const RETRIES_MS = [1_000, 4_000, 10_000] as const;
const FIRST_LOOK_MS = 1_000;
const SLOWEST_LOOK_MS = 5_000;
/** How long to watch a scan. It carries on after that, but nobody should sit and wait for it. */
const WATCH_MS = 10 * 60_000;

const STILL_CHECKING =
  'This file is taking longer to check than it should. Choose it again in a few minutes, and it will carry on without being sent again.';

/** The wait ended and the scan has not. */
class StillChecking extends ProblemError {}

/** Uploads this page sent whole, whose scan outlasted the wait: by where and which file, to the upload's id. */
const beingChecked = new Map<string, string>();

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    (globalThis as unknown as { setTimeout: (work: () => void, ms: number) => unknown }).setTimeout(
      resolve,
      ms,
    );
  });

/** A failure worth another try: no answer, or a server that is busy. */
const passing = (error: unknown): boolean =>
  error instanceof ProblemError && [0, 429, 502, 503, 504].includes(error.status);

/**
 * Sends `file` through `routes`, one place's largeUploadRoutes(), and
 * resolves to the upload's id once its scan has passed. Rejects with a
 * ProblemError in words for the person when the file is refused. Progress
 * counts bytes sent, so it reaches the whole size as the scan starts.
 */
export async function uploadInParts(
  routes: ReturnType<typeof largeUploadRoutes>,
  params: Readonly<Record<string, string>>,
  file: SliceableFile,
  options: UploadInPartsOptions = {},
): Promise<string> {
  const { basePath, signal, onProgress } = options;
  const send = options.send ?? upload;
  const ask = options.ask ?? call;
  const wait = options.wait ?? pause;
  const at = basePath === undefined ? {} : { basePath };
  const stopIfCancelled = (): void => {
    if (signal?.aborted === true) {
      const { reason } = signal;
      throw reason instanceof Error ? reason : new Error('The upload was cancelled.');
    }
  };

  /** Tries `work` again while it fails in a way that may pass. */
  const retrying = async <T>(work: () => Promise<T>): Promise<T> => {
    for (let tries = 0; ; tries++) {
      stopIfCancelled();
      try {
        return await work();
      } catch (error) {
        const retry = RETRIES_MS[tries];
        if (retry === undefined || !passing(error)) throw error;
        await wait(retry);
      }
    }
  };
  /** Watches the scan to its end, from what the upload's state was. */
  const watch = async (uploadId: string, first: UploadStatus): Promise<string> => {
    let status = first;
    onProgress?.(file.size, file.size);
    for (let waited = 0, next = FIRST_LOOK_MS; status.state === 'checking';) {
      if (waited >= WATCH_MS) {
        beingChecked.set(same, uploadId);
        throw new StillChecking(503, STILL_CHECKING);
      }
      await wait(next);
      waited += next;
      next = Math.min(next * 1.5, SLOWEST_LOOK_MS);
      stopIfCancelled();
      // One look that fails is not the end: the scan carries on whoever watches.
      status = await ask(routes.getUpload, { params: { ...params, uploadId } }, at).catch(
        (error: unknown) => {
          if (passing(error)) return status;
          throw error;
        },
      );
    }
    if (status.state !== 'ready') {
      throw new ProblemError(400, uploadRefusalMessages[status.refusal ?? 'not_checked']);
    }
    return uploadId;
  };

  stopIfCancelled();
  const same = JSON.stringify([
    routes.beginUpload.path,
    params,
    file.name,
    file.size,
    file.lastModified,
  ]);
  const earlier = beingChecked.get(same);
  if (earlier !== undefined) {
    beingChecked.delete(same);
    const status = await ask(
      routes.getUpload,
      { params: { ...params, uploadId: earlier } },
      at,
    ).catch(() => null);
    if (status?.state === 'checking' || status?.state === 'ready') return watch(earlier, status);
  }
  const plan = await ask(
    routes.beginUpload,
    { params, body: { name: file.name, bytes: file.size } },
    at,
  );
  const target = { params: { ...params, uploadId: plan.id } };
  try {
    for (const [index, partId] of plan.parts.entries()) {
      const start = index * plan.partBytes;
      const end = Math.min(start + plan.partBytes, file.size);
      // The name travels with each part, as with any file, and the server keeps the first.
      const part = Object.assign(file.slice(start, end), {
        name: file.name,
      }) as unknown as UploadFile;
      await retrying(() =>
        send(routes.sendPart, { params: { ...target.params, partId } }, part, {
          ...at,
          ...(signal === undefined ? {} : { signal }),
          onProgress: (sent) => onProgress?.(Math.min(start + sent, file.size - 1), file.size),
        }),
      );
    }
    return await watch(plan.id, await retrying(() => ask(routes.finishUpload, target, at)));
  } catch (error) {
    // Frees what was sent now, rather than when the nightly sweep finds it. A file still being checked is left to be.
    if (!(error instanceof StillChecking)) {
      void ask(routes.cancelUpload, target, at).catch(() => undefined);
    }
    throw error;
  }
}
