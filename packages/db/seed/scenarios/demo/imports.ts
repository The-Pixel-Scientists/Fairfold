// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bringing data in, as the demo funder has used it (#387): two exports of
// organisations from its old grants database, the second three weeks after
// the first. The second found the records the first had brought in by their
// references, changed three, added two and left the rest alone. The system,
// the references and the matching of the file's columns are kept, so a
// visitor can upload the next export and see its trial run.
//
// Neither CSV file is stored: a finished import's file is never read again.

import { createHash } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;

const SYSTEM = 'Old grants database';

/** The export's headings, by the field each one fills, in the order of its columns. */
const columns = [
  ['reference', 'Account no'],
  ['name', 'Account name'],
  ['legal_form', 'Account type'],
  ['address_line1', 'Street'],
  ['town', 'Town'],
  ['postcode', 'Postcode'],
  ['own.region', 'Area'],
] as const;

type Field = (typeof columns)[number][0];
type Cells = Record<Field, string>;

/** What the old database's own words mean here. */
const choices = [
  { field: 'legal_form', value: 'Charity', means: 'registered_charity' },
  { field: 'legal_form', value: 'CIO', means: 'charitable_incorporated_organisation' },
  { field: 'legal_form', value: 'CIC', means: 'community_interest_company' },
  { field: 'legal_form', value: 'Club', means: 'unincorporated_group' },
  { field: 'legal_form', value: 'Ltd by guarantee', means: 'company_limited_by_guarantee' },
  { field: 'legal_form', value: 'Society', means: 'community_benefit_society' },
  { field: 'own.region', value: 'Seaside', means: 'coast' },
];

const ACCOUNTS = 14;
/** How many of them the first export held. */
const FIRST = 12;

interface Row {
  readonly cells: Cells | Omit<Cells, 'postcode'>;
  readonly outcome: 'added' | 'changed' | 'left' | null;
  readonly party?: string;
  readonly changed?: readonly Field[];
}

export async function writeImports(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  const { rows: found } = await client.query<Omit<Cells, 'reference'> & { id: string }>(
    `SELECT o.id, o.name, o.legal_form, o.address_line1, o.address_town AS town,
            o.address_postcode AS postcode, coalesce(o.custom->>'region', '') AS "own.region"
       FROM party.organisation o JOIN party.party p ON p.id = o.id
      WHERE p.status = 'active' AND o.address_country_code = 'GB'
      ORDER BY o.name, o.id
      LIMIT $1`,
    [ACCOUNTS],
  );
  if (found.length < ACCOUNTS) return;
  const accounts = found.map(({ id, ...cells }, index) => ({
    party: id,
    cells: { reference: `ACC-${String(1040 + index * 7)}`, ...cells },
  }));

  const source = await insert('app.import_source', {
    tenant_id: tenantId,
    name: SYSTEM,
    created_by: admin,
    updated_by: admin,
  });
  await insert('app.import_matching', {
    tenant_id: tenantId,
    kind: 'organisations',
    name: 'Accounts export',
    source_id: source,
    columns: JSON.stringify(columns.map(([field, heading]) => ({ field, heading }))),
    choices: JSON.stringify(choices),
    created_by: admin,
    updated_by: admin,
  });
  for (const { party, cells } of accounts) {
    await insert('crm.external_reference', {
      tenant_id: tenantId,
      party_id: party,
      system: 'other',
      external_id: cells.reference,
      source_id: source,
      added_by: admin,
    });
  }

  /** A row with no postcode, which the old database let people save. */
  const unfinished = {
    reference: 'ACC-0007',
    name: 'Test account please ignore',
    legal_form: 'other',
    address_line1: '1 Example Street',
    town: 'Hollinsea',
    'own.region': '',
  };
  const refused: Row = { cells: unfinished, outcome: null };

  const write = async (name: string, daysAgo: number, rows: readonly Row[]) => {
    const at = new Date(Date.now() - daysAgo * DAY);
    const count = (outcome: Row['outcome']) => rows.filter((row) => row.outcome === outcome).length;
    const file = await insert('app.file', {
      tenant_id: tenantId,
      name,
      content_type: 'text/csv',
      size_bytes: 1200 + rows.length * 96,
      created_by: admin,
    });
    await client.query(
      `UPDATE app.file
          SET scan_state = 'clean', sha256 = $2, scan_version = 1,
              storage_key = 'clean/' || tenant_id || '/' || id
        WHERE id = $1`,
      [file, createHash('sha256').update(name).digest()],
    );
    const job = await insert('crm.import_job', {
      tenant_id: tenantId,
      file_id: file,
      target_kind: 'organisation',
      header_row: true,
      column_mapping: JSON.stringify(
        Object.fromEntries(columns.map(([field], index) => [String(index + 1), field])),
      ),
      source_id: source,
      choices: JSON.stringify(choices),
      state: 'completed',
      row_count: rows.length,
      valid_count: rows.length - count(null),
      created_count: count('added'),
      changed_count: count('changed'),
      requested_by: admin,
      confirmed_by: admin,
      confirmed_at: at,
      completed_at: at,
      created_at: at,
    });
    // Nothing is stored under the key, so nothing may look for it later.
    await client.query('UPDATE app.file SET erased_at = now() WHERE id = $1', [file]);
    for (const [index, { cells, outcome, party, changed = [] }] of rows.entries()) {
      await insert('crm.import_row', {
        tenant_id: tenantId,
        job_id: job,
        row_number: index + 2,
        cells: JSON.stringify(cells),
        errors: JSON.stringify(outcome === null ? [{ field: 'postcode', code: 'required' }] : []),
        changed_fields: changed,
        outcome,
        created_at: at,
        ...(outcome === 'added'
          ? { created_party_id: party }
          : outcome === null
            ? {}
            : { matched_party_id: party }),
      });
    }
  };

  await backdated(
    client,
    [
      ['crm.import_job', 'set_created_at'],
      ['crm.import_row', 'set_created_at'],
    ],
    async () => {
      await write('accounts-export.csv', 24, [
        ...accounts.slice(0, FIRST).map((account): Row => ({ ...account, outcome: 'added' })),
        refused,
      ]);
      const changes: readonly (readonly Field[])[] = [
        ['address_line1', 'postcode'],
        ['name'],
        ['own.region'],
      ];
      await write('accounts-export-2.csv', 3, [
        ...accounts.map((account, index): Row => {
          if (index >= FIRST) return { ...account, outcome: 'added' };
          const changed = changes[index];
          return changed === undefined
            ? { ...account, outcome: 'left' }
            : { ...account, outcome: 'changed', changed };
        }),
        refused,
      ]);
    },
  );
}
