// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The imports of grants history for the page that lists every import (ADR
// 0067). A loaded row changed something when an earlier import had loaded
// its application; otherwise it added the application or payment.

import type { DB } from '@pixel-scientists/db/generated/grants';
import type { ImportContribution, ImportStage } from '@pixel-scientists/domain/platform';

import type { HistoryKind } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

interface Tally {
  readonly rows: number;
  readonly ready: number;
  readonly problem: number;
  readonly loaded: number;
  readonly known: number;
}

function stageOf({ rows, ready, problem, loaded, known }: Tally): ImportStage {
  const unchecked = Math.max(rows - ready - problem - loaded - known, 0);
  if (unchecked === 0 && ready === 0) return loaded + known > 0 ? 'done' : 'nothing';
  if (loaded > 0) return 'part_done';
  return unchecked > 0 ? 'checking' : 'ready';
}

export const historyImports: ImportContribution<Tx> = {
  module: 'grants',
  async list(tx, { kinds, before, limit }) {
    const wanted = (['applications', 'payments'] as const).filter((kind) => kinds.includes(kind));
    if (wanted.length === 0) return [];
    const db = tx.$extendTables<Pick<DB, 'grants.history_import' | 'grants.history_row'>>();
    // The start is cut to the millisecond, which is all a page's cursor keeps.
    const started = db
      .selectFrom('grants.history_import as i')
      .select(['i.id', 'i.kind', 'i.title', 'i.row_count', 'i.created_by'])
      .select((eb) =>
        eb
          .fn<Date>('date_trunc', [eb.val('milliseconds'), eb.ref('i.created_at')])
          .as('started_at'),
      )
      .where('i.kind', 'in', wanted);
    let query = db.selectFrom(started.as('import')).selectAll();
    if (before !== null) {
      const at = new Date(before.startedAt);
      query = query.where((eb) =>
        eb.or([
          eb('started_at', '<', at),
          eb.and([eb('started_at', '=', at), eb('id', '<', before.id)]),
        ]),
      );
    }
    const imports = await query
      .orderBy('started_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .execute();
    if (imports.length === 0) return [];
    const counts = await db
      .selectFrom('grants.history_row as h')
      .select((eb) => [
        'h.import_id',
        'h.state',
        eb.fn.countAll<string>().as('count'),
        eb.fn
          .countAll<string>()
          .filterWhere((where) =>
            where.exists(
              where
                .selectFrom('grants.history_row as e')
                .select('e.id')
                .whereRef('e.application_id', '=', 'h.application_id')
                .whereRef('e.loaded_at', '<', 'h.loaded_at'),
            ),
          )
          .as('changed'),
      ])
      .where(
        'h.import_id',
        'in',
        imports.map(({ id }) => id),
      )
      .groupBy(['h.import_id', 'h.state'])
      .execute();
    return imports.map((item) => {
      const of = (state: string) =>
        counts.find((row) => row.import_id === item.id && row.state === state);
      const count = (state: string) => Number(of(state)?.count ?? 0);
      const [ready, problem, loaded, known] = [
        count('ready'),
        count('problem'),
        count('loaded'),
        count('known'),
      ];
      const rows = Math.max(item.row_count, ready + problem + loaded + known);
      const changed = Number(of('loaded')?.changed ?? 0);
      return {
        id: item.id,
        kind: item.kind as HistoryKind,
        title: item.title,
        source: null,
        stage: stageOf({ rows, ready, problem, loaded, known }),
        startedAt: item.started_at.toISOString(),
        startedBy: item.created_by,
        rows,
        added: loaded - changed,
        changed,
        refused: problem,
      };
    });
  },
};
