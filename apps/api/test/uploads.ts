// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stand-ins for files sent in parts (ADR 0065), for tests about anything else.

import type { RequestUploads, UploadStorage } from '../src/platform/files/index.ts';

const unused = () => Promise.reject(new Error('This test sends no file in parts.'));

export const noUploadStorage: UploadStorage = {
  begin: unused,
  putPart: unused,
  complete: unused,
  abort: unused,
  get: unused,
  delete: unused,
};

export const noUploads: RequestUploads = {
  begin: unused,
  plan: unused,
  sendPart: unused,
  finish: unused,
  status: unused,
  cancel: unused,
  take: unused,
};

/** Reads a stream to its end, for a store kept in memory. */
export async function drained(body: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks);
}
