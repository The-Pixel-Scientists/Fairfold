// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The loader's calls (ADR 0086): the approved functions of migration 0550,
// the only writers of the open data, which app_worker alone may run.

import type { LeftOutReason, LoadFailure } from '../contracts/index.ts';
import { atlasDb, type Tx } from './context.ts';
import type { GrantRow } from './grant-row.ts';
import type { GrantsSource } from './sources.ts';

/** Makes the stored sources the operator's, in the operator's order. */
export async function setOpenSources(tx: Tx, sources: readonly GrantsSource[]): Promise<void> {
  const list = JSON.stringify(
    sources.map(({ key, title, licence, licenceUrl, credit, since }) => ({
      key,
      title,
      licence,
      licence_url: licenceUrl,
      credit,
      since: since ?? null,
    })),
  );
  await tx
    .selectNoFrom((eb) =>
      eb.fn<null>('atlas.set_open_sources', [eb.cast<string>(eb.val(list), 'jsonb')]).as('done'),
    )
    .execute();
}

/** What the server called the copy people see now, or null when it cannot be asked about. */
export async function lastEtag(tx: Tx, key: string): Promise<string | null> {
  const row = await atlasDb(tx)
    .selectFrom('atlas.source as s')
    .innerJoin('atlas.source_load as l', 'l.id', 's.current_load_id')
    .select('l.etag')
    .where('s.key', '=', key)
    .executeTakeFirst();
  return row?.etag ?? null;
}

export async function startOpenLoad(tx: Tx, key: string): Promise<string> {
  const { id } = await tx
    .selectNoFrom((eb) => eb.fn<string>('atlas.start_open_load', [eb.val(key)]).as('id'))
    .executeTakeFirstOrThrow();
  return id;
}

export async function addOpenGrants(
  tx: Tx,
  loadId: string,
  rows: readonly GrantRow[],
): Promise<void> {
  const list = JSON.stringify(rows);
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn<number>('atlas.add_open_grants', [
          eb.cast<string>(eb.val(loadId), 'uuid'),
          eb.cast<string>(eb.val(list), 'jsonb'),
        ])
        .as('added'),
    )
    .execute();
}

export async function finishOpenLoad(
  tx: Tx,
  loadId: string,
  file: {
    readonly sha256: Uint8Array;
    readonly etag: string | null;
    readonly leftOut: Partial<Record<LeftOutReason, number>>;
  },
): Promise<'loaded' | 'too_few'> {
  const { outcome } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<'loaded' | 'too_few'>('atlas.finish_open_load', [
          eb.cast<string>(eb.val(loadId), 'uuid'),
          eb.cast<string>(eb.val(Buffer.from(file.sha256)), 'bytea'),
          eb.cast<string>(eb.val(file.etag), 'text'),
          eb.cast<string>(eb.val(JSON.stringify(file.leftOut)), 'jsonb'),
        ])
        .as('outcome'),
    )
    .executeTakeFirstOrThrow();
  return outcome;
}

/** Records that a source was looked at: with no failure, that its file had not changed. */
export async function recordOpenCheck(
  tx: Tx,
  key: string,
  failure: LoadFailure | null,
): Promise<void> {
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn<null>('atlas.record_open_check', [
          eb.val(key),
          eb.cast<string>(eb.val(failure), 'text'),
        ])
        .as('done'),
    )
    .execute();
}
