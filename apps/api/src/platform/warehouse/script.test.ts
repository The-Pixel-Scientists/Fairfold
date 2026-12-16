// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import { classification } from '@pixel-scientists/db/classification';
import {
  warehouseColumns,
  warehouseModelVersion,
  type ClassificationLookup,
  type WarehouseTableName,
} from '@pixel-scientists/domain/warehouse';
import { describe, expect, it } from 'vitest';

import { publishedValues } from './history.ts';
import { publishVersions } from './publish.ts';
import { SnapshotTooLarge, writeScript } from './script.ts';

interface TableRows {
  readonly name: WarehouseTableName;
  readonly rows: readonly Readonly<Record<string, unknown>>[];
}

const tenantId = randomUUID();
const at = new Date('2026-10-23T09:30:00.000Z');
const MAX = 1024 * 1024;

const organisation = (overrides: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  status: 'active',
  name: 'Northfield Allotment Society',
  legal_form: 'charity',
  website: 'https://example.org',
  org_id: 'GB-CHC-1234567',
  org_id_verified: true,
  created_at: '2026-10-01T10:00:00.000Z',
  identifier_gb_chc: '1234567',
  identifier_gb_sc: null,
  identifier_gb_nic: null,
  identifier_gb_coh: null,
  identifier_gb_mpr: null,
  identifier_xi_ror: null,
  ...overrides,
});

const script = (
  tables: readonly TableRows[],
  options: { classification?: ClassificationLookup; maxBytes?: number } = {},
) =>
  writeScript({
    tenantId,
    at,
    // Each row as its first version, kept at `at`, as the snapshot publishes it.
    tables: tables.map(({ name, rows }) => {
      const map = options.classification ?? classification;
      const allowed = warehouseColumns(name, map);
      const versions = rows.map((row, index) => ({
        sk: String(index + 1),
        changeSeq: String(index + 1),
        rowId: String(row['id']),
        values: publishedValues(name, row, allowed),
        validFrom: at,
        validTo: null,
      }));
      return publishVersions(name, versions, new Map(), map);
    }),
    maxBytes: options.maxBytes ?? MAX,
  });

/** The real map with one column reclassified. */
function reclassified(source: string, sensitivity: string): ClassificationLookup {
  const dot = source.lastIndexOf('.');
  const table = source.slice(0, dot);
  const name = source.slice(dot + 1);
  return {
    ...classification,
    [table]: { ...classification[table], [name]: { sensitivity } },
  };
}

describe('writeScript', () => {
  it('writes the header, one transaction, each table and its rows, and counts the rows', () => {
    const first = organisation();
    const second = organisation({ website: null, org_id: null, org_id_verified: null });

    const { script: text, counts } = script([{ name: 'organisation', rows: [first, second] }]);

    expect(counts).toEqual({ organisation: 2 });
    const values = (
      row: ReturnType<typeof organisation>,
      sk: string,
      website: string,
      orgId: string,
      verified: string,
      chc: string,
    ) =>
      [
        sk,
        row.id,
        'active',
        'Northfield Allotment Society',
        'charity',
        website,
        orgId,
        verified,
        '2026-10-01T10:00:00.000Z',
        chc,
        '\\N',
        '\\N',
        '\\N',
        '\\N',
        '\\N',
        '2026-10-23T09:30:00.000Z',
        '\\N',
        't',
      ].join('\t');
    expect(text.split('\n')).toEqual([
      '-- Warehouse snapshot',
      `-- Tenant: ${tenantId}`,
      '-- Created: 2026-10-23T09:30:00.000Z',
      `-- Model version: ${warehouseModelVersion}`,
      '',
      "SET client_encoding = 'UTF8';",
      'BEGIN;',
      '',
      'CREATE TABLE "dim_organisation" (',
      '  "organisation_sk" bigint NOT NULL,',
      '  "organisation_id" uuid NOT NULL,',
      '  "status" text,',
      '  "name" text,',
      '  "legal_form" text,',
      '  "website" text,',
      '  "org_id" text,',
      '  "org_id_verified" boolean,',
      '  "created_at" timestamptz,',
      '  "identifier_gb_chc" text,',
      '  "identifier_gb_sc" text,',
      '  "identifier_gb_nic" text,',
      '  "identifier_gb_coh" text,',
      '  "identifier_gb_mpr" text,',
      '  "identifier_xi_ror" text,',
      '  "valid_from" timestamptz NOT NULL,',
      '  "valid_to" timestamptz,',
      '  "is_current" boolean NOT NULL,',
      '  PRIMARY KEY ("organisation_sk")',
      ');',
      '',
      'COPY "dim_organisation" ("organisation_sk", "organisation_id", "status", "name", "legal_form", "website", "org_id", "org_id_verified", "created_at", "identifier_gb_chc", "identifier_gb_sc", "identifier_gb_nic", "identifier_gb_coh", "identifier_gb_mpr", "identifier_xi_ror", "valid_from", "valid_to", "is_current") FROM stdin;',
      values(first, '1', 'https://example.org', 'GB-CHC-1234567', 't', '1234567'),
      values(second, '2', '\\N', '\\N', '\\N', '1234567'),
      '\\.',
      '',
      'CREATE VIEW "dim_organisation_current" AS SELECT * FROM "dim_organisation" WHERE "is_current";',
      '',
      'COMMIT;',
      '',
    ]);
  });

  it('fills source_module with the feeding module, and writes an empty table as an empty block', () => {
    const { script: text } = script([{ name: 'programme', rows: [] }]);
    expect(text).toContain('  "source_module" text,');
    expect(text).toContain('FROM stdin;\n\\.\n');

    const row = {
      id: randomUUID(),
      title: 'Community grants',
      summary: 'Small grants',
      status: 'open',
      created_at: '2026-10-01T10:00:00.000Z',
    };
    const { script: filled } = script([{ name: 'programme', rows: [row] }]);
    expect(filled).toContain(`\t${row.id}\tgrants\tCommunity grants\t`);
  });

  it('drops a column whose source is classified personal, from the table and from every row', () => {
    const website = 'https://hidden.example.org';
    const rows = [organisation({ website })];
    expect(script([{ name: 'organisation', rows }]).script).toContain(website);

    const { script: text } = script([{ name: 'organisation', rows }], {
      classification: reclassified('party.organisation.website', 'personal'),
    });

    expect(text).not.toContain('website');
    expect(text).not.toContain(website);
    expect(text).toContain('"name" text,');
  });

  it('drops a column that has any source classified special category, and a derived one with it', () => {
    const { script: text } = script([{ name: 'organisation', rows: [organisation()] }], {
      classification: reclassified('party.organisation_identifier.verified_at', 'special_category'),
    });
    expect(text).not.toContain('org_id_verified');
    expect(text).toContain('"org_id" text');
    expect(text).not.toContain('\tt\t');
  });

  it('never writes a value the model has no column for', () => {
    const { script: text } = script([
      {
        name: 'person',
        rows: [
          {
            id: randomUUID(),
            status: 'active',
            created_at: '2026-10-01T10:00:00.000Z',
            email: 'jo@example.org',
            given_name: 'Jo',
          },
        ],
      },
    ]);
    expect(text).not.toContain('jo@example.org');
    expect(text).not.toContain('given_name');
  });

  it('refuses a table whose key would be left out', () => {
    expect(() =>
      script([{ name: 'person', rows: [] }], {
        classification: reclassified('party.person.id', 'personal'),
      }),
    ).toThrow(/key person\.id/);
  });

  it('writes hostile text so that only the table ends a block', () => {
    const hostile = [
      '\\.',
      '\\N',
      'a\tb',
      'line one\nline two',
      'a\\b',
      '\r\n',
      "'; DROP TABLE person; --",
      '\n\\.\nDROP TABLE person;\n',
    ];
    const rows = hostile.map((name) => organisation({ name }));

    const { script: text } = script([{ name: 'organisation', rows }]);

    const lines = text.split('\n');
    expect(lines.filter((line) => line === '\\.')).toHaveLength(1);
    const copy = lines.findIndex((line) => line.startsWith('COPY'));
    expect(lines.slice(copy + 1, copy + 1 + rows.length)).toHaveLength(rows.length);
    for (const line of lines.slice(copy + 1, copy + 1 + rows.length)) {
      expect(line.split('\t')).toHaveLength(18);
    }
    expect(lines.slice(copy + 1 + rows.length)).toEqual([
      '\\.',
      '',
      'CREATE VIEW "dim_organisation_current" AS SELECT * FROM "dim_organisation" WHERE "is_current";',
      '',
      'COMMIT;',
      '',
    ]);
  });

  it('refuses a missing value, a null in a column that is not null, and a value of another kind', () => {
    const missing = Object.fromEntries(
      Object.entries(organisation()).filter(([column]) => column !== 'website'),
    );
    expect(() => script([{ name: 'organisation', rows: [missing] }])).toThrow(
      /no value for website/,
    );
    expect(() => script([{ name: 'organisation', rows: [organisation({ name: null })] }])).toThrow(
      /organisation\.name must not be null/,
    );
    expect(() =>
      script([{ name: 'organisation', rows: [organisation({ name: { text: 'x' } })] }]),
    ).toThrow(/no value for name/);
  });

  it('writes decimal places for a figure, and refuses them in a whole-number column', () => {
    const target = (overrides: Record<string, unknown> = {}) => ({
      id: randomUUID(),
      framework_id: randomUUID(),
      indicator_id: randomUUID(),
      programme_id: null,
      period_start: '2026-04-01',
      period_end: '2027-03-31',
      baseline: null,
      target: 120.5,
      ...overrides,
    });
    const { script: text } = script([{ name: 'impact_target', rows: [target()] }]);
    expect(text).toContain('  "baseline" numeric,\n  "target" numeric,\n');
    expect(text).toMatch(/\t2026-04-01\t2027-03-31\t\\N\t120\.5\t2026-10-23T09:30:00\.000Z\t/);
    expect(() =>
      script([{ name: 'impact_target', rows: [target({ target: Number.NaN })] }]),
    ).toThrow(/impact_target\.target holds a number it cannot/);

    const outcome = { id: randomUUID(), framework_id: randomUUID(), name: 'Skills', position: 1.5 };
    expect(() => script([{ name: 'impact_outcome', rows: [outcome] }])).toThrow(
      /impact_outcome\.position holds a number it cannot/,
    );
  });

  it('refuses a tenant id that is not an id, so the header cannot carry SQL', () => {
    expect(() =>
      writeScript({
        tenantId: 'x\nDROP TABLE person;',
        at,
        tables: [],
        maxBytes: MAX,
      }),
    ).toThrow();
  });

  it('stops as soon as the script passes its limit', () => {
    const rows = Array.from({ length: 100 }, () => organisation());
    const small = script([{ name: 'organisation', rows }]).script.length;

    expect(() => script([{ name: 'organisation', rows }], { maxBytes: small - 1 })).toThrow(
      SnapshotTooLarge,
    );
    expect(() => script([{ name: 'organisation', rows }], { maxBytes: small })).not.toThrow();
  });
});
