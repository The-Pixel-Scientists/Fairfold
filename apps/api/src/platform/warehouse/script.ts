// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The warehouse load script (ADR 0016, #214): a header comment, then in one
// transaction a CREATE TABLE for each table under its star-schema name and a
// COPY block for its rows, then a view of the current rows of each table that
// keeps history, for loading into any PostgreSQL 16 or later with
// `psql -v ON_ERROR_STOP=1 -f`. The script sets client_encoding to UTF8, so
// the loader's locale cannot change what a value loads as. Table and column
// names come only from the model in packages/domain, and each column only
// if the classification map allows it (publish.ts). Values are escaped by
// copyValue().

import { idSchema } from '@pixel-scientists/domain';
import { warehouseModelVersion } from '@pixel-scientists/domain/warehouse';

import { copyDecimal, copyValue } from './escape.ts';
import type { PublishedTable } from './publish.ts';

export class SnapshotTooLarge extends Error {
  constructor() {
    super('The snapshot is larger than its limit.');
    this.name = 'SnapshotTooLarge';
  }
}

/** A name that is safe as a SQL identifier, quoted. The model's names always are. */
function identifier(name: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(name))
    throw new Error('A warehouse name is not a safe identifier.');
  return `"${name}"`;
}

/**
 * The script and the number of rows in each table, by the model's name for
 * it, in the order given. Throws SnapshotTooLarge as soon as the script passes
 * `maxBytes`.
 */
export function writeScript(input: {
  readonly tenantId: string;
  readonly at: Date;
  readonly tables: readonly PublishedTable[];
  /** Whether any of them holds personal data, which the header says. */
  readonly personal?: boolean;
  readonly maxBytes: number;
}): { script: string; counts: Record<string, number> } {
  const parts: string[] = [];
  let bytes = 0;
  const add = (text: string): void => {
    bytes += Buffer.byteLength(text);
    if (bytes > input.maxBytes) throw new SnapshotTooLarge();
    parts.push(text);
  };

  add(
    `-- Warehouse snapshot\n-- Tenant: ${idSchema.parse(input.tenantId)}\n` +
      `-- Created: ${input.at.toISOString()}\n-- Model version: ${warehouseModelVersion}\n` +
      (input.personal === true
        ? '-- This file holds personal data: names, contact details and addresses. Keep it as you would keep those.\n'
        : '') +
      '\n' +
      // The file is UTF-8, whatever locale the loading machine's psql runs in.
      "SET client_encoding = 'UTF8';\nBEGIN;\n\n",
  );
  for (const { name, key, columns } of input.tables) {
    add(
      `CREATE TABLE ${identifier(name)} (\n` +
        columns
          .map(
            ({ name: column, type, nullable }) =>
              `  ${identifier(column)} ${type}${nullable ? '' : ' NOT NULL'},\n`,
          )
          .join('') +
        `  PRIMARY KEY (${identifier(key)})\n);\n\n`,
    );
  }

  const counts: Record<string, number> = {};
  for (const { table, name, columns, rows } of input.tables) {
    const list = columns.map(({ name: column }) => identifier(column)).join(', ');
    add(`COPY ${identifier(name)} (${list}) FROM stdin;\n`);
    for (const row of rows) {
      add(
        `${row
          .map((value, index) => {
            const column = columns[index];
            if (value === null && column?.nullable === false) {
              throw new Error(`${name}.${column.name} must not be null.`);
            }
            // Only a numeric column takes decimal places; any other number must be whole.
            return column?.type === 'numeric' && typeof value === 'number'
              ? copyDecimal(value)
              : copyValue(value);
          })
          .join('\t')}\n`,
      );
    }
    add('\\.\n\n');
    counts[table] = rows.length;
  }
  for (const { name, view } of input.tables) {
    if (view === undefined) continue;
    add(
      `CREATE VIEW ${identifier(view)} AS SELECT * FROM ${identifier(name)} WHERE "is_current";\n`,
    );
  }
  add('\nCOMMIT;\n');
  return { script: parts.join(''), counts };
}
