// SPDX-License-Identifier: AGPL-3.0-or-later
//
// crm's imports for the page that lists every import (ADR 0067), and the
// systems its references and imports name.

import type { ImportContribution, ImportStage } from '@pixel-scientists/domain/platform';
import type { PartyKind } from '@pixel-scientists/party/contracts';

import type { Tx } from '../context.ts';
import { importDb } from './context.ts';

const kindOf: Record<PartyKind, 'organisations' | 'people'> = {
  organisation: 'organisations',
  person: 'people',
};

const stageOf: Readonly<Record<string, ImportStage>> = {
  queued: 'checking',
  checking: 'checking',
  ready: 'ready',
  importing: 'part_done',
  completed: 'done',
  failed: 'failed',
};

export const crmImports: ImportContribution<Tx> = {
  module: 'crm',
  async list(tx, { kinds, before, limit }) {
    const targets = (Object.keys(kindOf) as PartyKind[]).filter((target) =>
      kinds.includes(kindOf[target]),
    );
    if (targets.length === 0) return [];
    const db = importDb(tx);
    // The start is cut to the millisecond, which is all a page's cursor keeps.
    const jobs = db
      .selectFrom('crm.import_job as j')
      .leftJoin('app.import_source as s', 's.id', 'j.source_id')
      .select([
        'j.id',
        'j.target_kind',
        'j.state',
        'j.row_count',
        'j.valid_count',
        'j.created_count',
        'j.changed_count',
        'j.linked_count',
        'j.requested_by',
        's.name as source',
      ])
      .select((eb) =>
        eb
          .fn<Date>('date_trunc', [eb.val('milliseconds'), eb.ref('j.created_at')])
          .as('started_at'),
      )
      .where('j.target_kind', 'in', targets);
    let query = db.selectFrom(jobs.as('job')).selectAll();
    if (before !== null) {
      const at = new Date(before.startedAt);
      query = query.where((eb) =>
        eb.or([
          eb('started_at', '<', at),
          eb.and([eb('started_at', '=', at), eb('id', '<', before.id)]),
        ]),
      );
    }
    const rows = await query
      .orderBy('started_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      kind: kindOf[row.target_kind],
      title: null,
      source: row.source,
      stage: stageOf[row.state] ?? 'checking',
      startedAt: row.started_at.toISOString(),
      startedBy: row.requested_by,
      rows: row.row_count,
      added: row.created_count,
      changed: row.changed_count + row.linked_count,
      refused: row.row_count - row.valid_count,
    }));
  },
  async sourcesUsed(tx) {
    const db = importDb(tx);
    const rows = await db
      .selectFrom('crm.external_reference')
      .select('source_id')
      .where('source_id', 'is not', null)
      .union(db.selectFrom('crm.import_job').select('source_id').where('source_id', 'is not', null))
      .execute();
    return rows.flatMap(({ source_id: id }) => id ?? []);
  },
};
