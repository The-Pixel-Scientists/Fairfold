// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks and defaults in migrations 0550 and 0551 copy lists from the
// atlas contracts. This reads each back from the database and compares it
// with what it copies, so neither can change alone. packages/db has no
// dependency on a module, so the contracts are loaded by path at run time.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface AtlasContracts {
  readonly regionCodes: readonly string[];
  readonly loadFailures: readonly string[];
  readonly defaultSettings: {
    readonly years: number;
    readonly fewGrants: number;
    readonly sizeEdges: readonly number[];
  };
}

const CONTRACTS = new URL('../../../../modules/atlas/src/contracts/index.ts', import.meta.url);

let atlas: AtlasContracts;
let checks: Map<string, string>;

beforeAll(async () => {
  atlas = (await import(CONTRACTS.href)) as AtlasContracts;
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'atlas'::regnamespace AND o.contype = 'c'`,
    );
    return new Map(rows.map((row) => [row.name, row.definition]));
  });
}, 60_000);

const literals = (name: string) =>
  [...(checks.get(name) ?? '').matchAll(/'((?:[^']|'')*)'::text/g)].map((match) => match[1] ?? '');

describe('the atlas checks', () => {
  it('copy the places wherever one is kept', () => {
    for (const table of ['open_grant', 'place_choice', 'gap']) {
      expect(literals(`${table}_region_code_check`).sort(), table).toEqual(
        [...atlas.regionCodes].sort(),
      );
    }
  });

  it('copy why a load can fail', () => {
    expect(literals('source_last_failure_check').sort()).toEqual([...atlas.loadFailures].sort());
  });

  it('start a workspace from the same settings as the contracts', () =>
    withClient('app_api', async (client) => {
      const { rows } = await client.query<{ name: string; value: string }>(
        `SELECT column_name AS name, column_default AS value FROM information_schema.columns
          WHERE table_schema = 'atlas' AND table_name = 'setting'
            AND column_name IN ('years', 'few_grants', 'size_edges')`,
      );
      const value = (name: string) => rows.find((row) => row.name === name)?.value ?? '';
      expect(Number(value('years'))).toBe(atlas.defaultSettings.years);
      expect(Number(value('few_grants'))).toBe(atlas.defaultSettings.fewGrants);
      expect(
        value('size_edges')
          .match(/\d+(?=[,}])/g)
          ?.map(Number),
      ).toEqual(atlas.defaultSettings.sizeEdges);
    }));
});
