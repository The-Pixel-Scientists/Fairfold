// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Copying a shared document's file into the funder's workspace (ADR 0084),
// as the worker, in the organisation's own tenant transaction. The bytes
// are read and checked first; then passport.copy_shared_file() makes the
// funder's row and answers the key to store them under. A share that was
// approved is delivered even if the file has since been withheld or
// erased: the funder sees that the document has not arrived.

import { passportDb, type Tx } from './context.ts';

/**
 * `copied`; `nothing` when it was copied before, or the original has been
 * withheld or erased since; or `unavailable` when it could not be read or
 * scanned this time.
 */
export type CopyOutcome = 'copied' | 'nothing' | 'unavailable';

export interface CopyDependencies {
  /** A clean file's bytes, scanned again if need be, or null when there are none to give. */
  readonly open: (tx: Tx, fileId: string) => Promise<AsyncIterable<Uint8Array> | null>;
  readonly put: (key: string, bytes: Uint8Array) => Promise<void>;
}

export function copySharedDocument({ open, put }: CopyDependencies) {
  return async (tx: Tx, documentId: string): Promise<CopyOutcome> => {
    const row = await passportDb(tx)
      .selectFrom('passport.share_document as d')
      .innerJoin('passport.document_version as v', 'v.id', 'd.version_id')
      .innerJoin('app.file as f', 'f.id', 'v.file_id')
      .select('v.file_id')
      .where('d.id', '=', documentId)
      .where('d.delivered_at', 'is', null)
      .where('f.scan_state', '=', 'clean')
      .where('f.erased_at', 'is', null)
      .executeTakeFirst();
    if (row === undefined) return 'nothing';
    const file = await open(tx, row.file_id);
    if (file === null) return 'unavailable';
    const parts: Uint8Array[] = [];
    for await (const part of file) parts.push(part);
    const { key } = await tx
      .selectNoFrom((eb) =>
        eb
          .fn<string | null>('passport.copy_shared_file', [
            eb.cast<string>(eb.val(documentId), 'uuid'),
          ])
          .as('key'),
      )
      .executeTakeFirstOrThrow();
    if (key === null) return 'nothing';
    await put(key, Buffer.concat(parts));
    return 'copied';
  };
}
