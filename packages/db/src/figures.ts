// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures that came back from the funder's own warehouse (ADR 0130), read in
// the caller's transaction, where row-level security shows the session's own
// tenant and nothing else. The caller has already checked who may read the
// record. Nothing here writes: only the worker's read of the warehouse does.

import {
  figureField,
  readFigures,
  shownFigures,
  type CustomField,
  type CustomValue,
  type Figure,
  type FigureGroup,
  type FigureRecord,
} from '@pixel-scientists/domain/platform';
import type { Transaction } from 'kysely';

type Tables = {
  'app.warehouse_source': {
    id: string;
    name: string;
    record: string;
    figures: unknown;
    created_at: Date;
    archived_at: Date | null;
  };
  'app.warehouse_figure': {
    source_id: string;
    organisation_id: string | null;
    application_id: string | null;
    figures: unknown;
    as_of: string | null;
    read_at: Date;
  };
};

const ID_COLUMN = { organisation: 'organisation_id', grant: 'application_id' } as const;

/** Postgres takes 65,535 parameters in a statement; past this many ids, every record is read instead. */
const MAX_IDS = 10_000;

interface Source {
  readonly id: string;
  readonly name: string;
  readonly figures: readonly Figure[];
}

/** The funder's sources about a kind of record, oldest first. */
async function sourcesOf(tx: Transaction<unknown>, record: FigureRecord): Promise<Source[]> {
  const rows = await tx
    .$extendTables<Tables>()
    .selectFrom('app.warehouse_source')
    .select(['id', 'name', 'figures'])
    .where('record', '=', record)
    .where('archived_at', 'is', null)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({ id: row.id, name: row.name, figures: readFigures(row.figures) }));
}

export interface RecordFigures {
  /** Each figure in the shape of one of the funder's own fields. */
  readonly fields: readonly CustomField[];
  /** Each record's figures by key; a record without any is left out. */
  readonly values: ReadonlyMap<string, Readonly<Record<string, CustomValue>>>;
}

/** The figures on every record of a kind, or on those named, for a list, a segment or a report. */
export async function figuresOn(
  tx: Transaction<unknown>,
  record: FigureRecord,
  ids?: readonly string[],
): Promise<RecordFigures> {
  const sources = await sourcesOf(tx, record);
  const fields = sources.flatMap(({ figures }) =>
    figures.map((figure) => figureField(figure, record)),
  );
  const values = new Map<string, Record<string, CustomValue>>();
  if (sources.length === 0 || ids?.length === 0) return { fields, values };
  const column = ID_COLUMN[record];
  let query = tx
    .$extendTables<Tables>()
    .selectFrom('app.warehouse_figure')
    .select(['source_id', `${column} as record_id`, 'figures'])
    .where(
      'source_id',
      'in',
      sources.map(({ id }) => id),
    );
  if (ids !== undefined && ids.length <= MAX_IDS) {
    query = query.where(column, 'in', [...new Set(ids)]);
  }
  const bySource = new Map(sources.map((source) => [source.id, source.figures]));
  for (const row of await query.execute()) {
    if (row.record_id === null) continue;
    const shown = shownFigures(bySource.get(row.source_id) ?? [], row.figures);
    values.set(row.record_id, { ...values.get(row.record_id), ...shown });
  }
  return { fields, values };
}

/** One record's figures, a group for each source that has any for it, as its page shows them. */
export async function figureGroups(
  tx: Transaction<unknown>,
  record: FigureRecord,
  id: string,
): Promise<FigureGroup[]> {
  const sources = await sourcesOf(tx, record);
  if (sources.length === 0) return [];
  const rows = await tx
    .$extendTables<Tables>()
    .selectFrom('app.warehouse_figure')
    .select((eb) => [
      'source_id',
      'figures',
      eb.cast<string | null>('as_of', 'text').as('as_of'),
      'read_at',
    ])
    .where(ID_COLUMN[record], '=', id)
    .execute();
  const held = new Map(rows.map((row) => [row.source_id, row]));
  return sources.flatMap(({ id: sourceId, name, figures }) => {
    const row = held.get(sourceId);
    if (row === undefined) return [];
    const values = shownFigures(figures, row.figures);
    const shown = figures.flatMap((figure) => {
      const value = values[figure.key];
      return value === undefined
        ? []
        : [
            {
              field: figureField(figure, record),
              value,
              tone: figure.options.find(({ key }) => key === value)?.tone ?? null,
            },
          ];
    });
    return shown.length === 0
      ? []
      : [
          {
            source: name,
            about: record,
            asOf: row.as_of,
            readAt: row.read_at.toISOString(),
            figures: shown,
          },
        ];
  });
}
