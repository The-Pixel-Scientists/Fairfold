// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The hosted demo's documents (ADR 0094). Its seed records files that nobody
// uploaded and nothing holds: each has the hash of the example page of its
// name. This makes that page again. It answers for a row whose hash is
// exactly the page's, and so never for a file somebody uploaded, unless what
// they uploaded was the page itself. The bytes are our own, so the callers
// neither look in storage for them nor scan them.

import { createHash } from 'node:crypto';

import { exampleDocument } from '@pixel-scientists/domain/files';

export function exampleBytes(file: {
  readonly name: string;
  readonly sha256: Buffer;
}): Buffer | null {
  const page = Buffer.from(exampleDocument(file.name));
  return createHash('sha256').update(page).digest().equals(file.sha256) ? page : null;
}
