// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downloaded registers in the database (ADR 0031): the one place
// assure.register_entry is read, and its one write, through the approved
// loader function. The rows are the same for every tenant, and hold no
// address and no person. A lookup copies the row it finds.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/assure';

import type { LookupOutcome, Registry } from '../../contracts/index.ts';
import { downloadedRegisters, type DownloadedRegister, type RegisterRow } from './register-file.ts';

type Tx = Transaction<unknown>;

const assureDb = (tx: Tx) => tx.$extendTables<Omit<DB, never>>();

export const isDownloaded = (registry: Registry): registry is DownloadedRegister =>
  registry in downloadedRegisters;

export interface CurrentRegister {
  readonly id: string;
  readonly rowCount: number;
  readonly sha256: Buffer;
}

/** The live version of a register, or null when none has loaded. */
export async function currentRegister(
  tx: Tx,
  register: DownloadedRegister,
): Promise<CurrentRegister | null> {
  const row = await assureDb(tx)
    .selectFrom('assure.reference_list')
    .select(['id', 'row_count', 'sha256'])
    .where('source', '=', downloadedRegisters[register])
    .where('superseded_at', 'is', null)
    .executeTakeFirst();
  return row === undefined ? null : { id: row.id, rowCount: row.row_count, sha256: row.sha256 };
}

/** The registers that have loaded, which are the ones a lookup can read. */
export async function loadedRegisters(tx: Tx): Promise<readonly Registry[]> {
  const rows = await assureDb(tx)
    .selectFrom('assure.reference_list')
    .select('source')
    .where('source', 'in', Object.values(downloadedRegisters))
    .where('superseded_at', 'is', null)
    .execute();
  const loaded = new Set(rows.map(({ source }) => source));
  return (Object.keys(downloadedRegisters) as DownloadedRegister[]).filter((register) =>
    loaded.has(downloadedRegisters[register]),
  );
}

/** What the live version says of one number, and which version that was; null when none has loaded. */
export async function lookUpEntry(
  tx: Tx,
  register: DownloadedRegister,
  identifier: string,
): Promise<{ readonly listId: string; readonly outcome: LookupOutcome } | null> {
  const row = await assureDb(tx)
    .selectFrom('assure.reference_list as l')
    .leftJoin('assure.register_entry as e', (join) =>
      join.onRef('e.list_id', '=', 'l.id').on('e.identifier', '=', identifier),
    )
    .select((eb) => [
      'l.id as list_id',
      'e.name',
      'e.status',
      eb.cast<string | null>('e.registered_on', 'text').as('registered_on'),
      eb.cast<string | null>('e.removed_on', 'text').as('removed_on'),
      eb.cast<string | null>('e.accounts_period_end', 'text').as('accounts_period_end'),
      'e.income_minor',
      'e.expenditure_minor',
    ])
    .where('l.source', '=', downloadedRegisters[register])
    .where('l.superseded_at', 'is', null)
    .executeTakeFirst();
  if (row === undefined) return null;
  if (row.name === null) {
    return { listId: row.list_id, outcome: { ok: false, failure: 'not_found' } };
  }
  const pounds = (minor: string | null) =>
    minor === null ? null : { amountMinor: Number(minor), currency: 'GBP' as const };
  return {
    listId: row.list_id,
    outcome: {
      ok: true,
      result: {
        registry: register,
        identifier,
        fetchedAt: new Date().toISOString(),
        status: row.status === 'removed' ? 'removed' : 'registered',
        registeredName: row.name,
        registeredAddress: null,
        registeredOn: row.registered_on,
        removedOn: row.removed_on,
        accounts:
          row.accounts_period_end === null
            ? null
            : {
                periodEnd: row.accounts_period_end,
                income: pounds(row.income_minor),
                expenditure: pounds(row.expenditure_minor),
              },
        accountsOverdue: null,
        officers: [],
      },
    },
  };
}

/** The one write of a register, through the approved loader; called only by the download job. */
export async function loadRegister(
  tx: Tx,
  register: DownloadedRegister,
  version: {
    /** Null, with no rows, when the files are the live version's and were only checked. */
    readonly publishedOn: string | null;
    readonly sha256: Buffer;
    readonly rows: readonly RegisterRow[];
  },
): Promise<void> {
  await assureDb(tx)
    .selectNoFrom((eb) =>
      eb
        .fn('assure.load_reference_list', [
          eb.val(downloadedRegisters[register]),
          eb.cast(eb.val(version.publishedOn), 'date'),
          eb.val(version.sha256),
          eb.cast(eb.val(JSON.stringify(version.rows)), 'jsonb'),
        ])
        .as('loaded'),
    )
    .execute();
}
