// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading a table back from a funder's own warehouse (ADR 0130), with the
// feed's credential and the address checks and TLS a feed's run uses. It
// reads one table or view beside the feed's own, by name, and nothing else:
// the names are checked and quoted, and no text a person typed is ever run as
// SQL. Every cell is asked for as text and cut short in the warehouse, so a
// huge value never reaches the worker's memory.

import {
  MAX_SOURCE_ROWS,
  type BigQueryTarget,
  type SourceProblem,
} from '@pixel-scientists/domain/warehouse';

import { bigQueryClient, type BigQueryOptions } from './bigquery.ts';
import { connectWarehouse, postgresProblem, quoted, type PostgresOptions } from './postgres.ts';
import { FeedFailure } from './writer.ts';

/** The most characters read from one cell: more than any figure may hold, so a longer one is refused. */
const MAX_CELL = 600;

export interface TableRequest {
  readonly table: string;
  readonly columns: readonly string[];
}

export type Cells = readonly (string | null)[];

export interface TableReader {
  /** The rows, their cells in the order of the columns asked for. */
  read(request: TableRequest): Promise<readonly Cells[]>;
}

/** A read that failed for a reason the funder can act on. */
export class SourceFailure extends Error {
  readonly problem: SourceProblem;

  constructor(problem: SourceProblem) {
    super(`The read failed: ${problem}.`);
    this.name = 'SourceFailure';
    this.problem = problem;
  }
}

/** Why a feed's connection failed, as a read says it. `byReason` names what only a read can meet. */
function failureOf(
  error: unknown,
  byReason: Readonly<Record<string, SourceProblem>> = {},
): SourceFailure {
  if (error instanceof SourceFailure) return error;
  if (!(error instanceof FeedFailure)) throw error;
  const met = error.reason === undefined ? undefined : byReason[error.reason];
  return new SourceFailure(
    met ?? (error.problem === 'refused_data' ? 'target_failed' : error.problem),
  );
}

/** A name in the funder's warehouse, capital letters and all, or an error: the contract has checked it. */
function checkedName(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name)) {
    throw new Error('A warehouse name is not a safe identifier.');
  }
  return name;
}

function within(rows: readonly Cells[]): readonly Cells[] {
  if (rows.length > MAX_SOURCE_ROWS) throw new SourceFailure('too_many');
  return rows;
}

export function postgresReader(options: PostgresOptions): TableReader {
  return {
    async read({ table, columns }) {
      let client;
      try {
        client = await connectWarehouse(options);
      } catch (error) {
        throw failureOf(error);
      }
      try {
        await client.query('BEGIN TRANSACTION READ ONLY');
        await client.query("SET LOCAL datestyle = 'ISO, YMD'");
        const list = columns.map(
          (column, index) =>
            `left("${checkedName(column)}"::text, ${String(MAX_CELL)}) AS c${String(index)}`,
        );
        const { rows } = await client.query(
          `SELECT ${list.join(', ')} FROM ${quoted(options.target.schema)}."${checkedName(table)}" ` +
            `LIMIT ${String(MAX_SOURCE_ROWS + 1)}`,
        );
        await client.query('COMMIT');
        return within(
          rows.map((row) =>
            columns.map((_, index) => {
              const cell = row[`c${String(index)}`];
              return typeof cell === 'string' ? cell : null;
            }),
          ),
        );
      } catch (error) {
        if (error instanceof SourceFailure) throw error;
        await client.query('ROLLBACK').catch(() => undefined);
        // 42P01 is a table that is not there, and 42703 a column. A schema that
        // is not there reads as a missing table too.
        throw failureOf(postgresProblem(error), { '42P01': 'no_table', '42703': 'no_column' });
      } finally {
        await client.end().catch(() => undefined);
      }
    },
  };
}

export function bigQueryReader(
  options: BigQueryOptions & { readonly target: BigQueryTarget },
): TableReader {
  const { project, dataset, token, locate, query, results } = bigQueryClient(options);
  return {
    async read({ table, columns }) {
      let bearer: string;
      let location: string;
      try {
        bearer = await token();
        location = await locate(bearer);
      } catch (error) {
        throw failureOf(error);
      }
      const list = columns.map(
        (column, index) =>
          `SUBSTR(CAST(\`${checkedName(column)}\` AS STRING), 1, ${String(MAX_CELL)}) AS c${String(index)}`,
      );
      try {
        const job = await query(
          bearer,
          location,
          `SELECT ${list.join(', ')} FROM \`${project}.${dataset}.${checkedName(table)}\` ` +
            `LIMIT ${String(MAX_SOURCE_ROWS + 1)}`,
        );
        return within(await results(bearer, location, job));
      } catch (error) {
        // The dataset was found just now, so what is missing is the table.
        throw failureOf(error, { notFound: 'no_table', invalidQuery: 'no_column' });
      }
    },
  };
}
