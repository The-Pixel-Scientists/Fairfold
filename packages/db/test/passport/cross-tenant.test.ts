// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every passport table (architecture rule 2), and
// each composite foreign key refusing another tenant's row. The functions
// that do cross are in functions.test.ts.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { withClient } from '../connect.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addCharityParts,
  addCleanFile,
  addFunderParts,
  addReceivedParts,
  addShareParts,
  bankRow,
  connectionRow,
  documentRow,
  extraDetailRow,
  kindRow,
  profilePersonRow,
  profileRow,
  receivedDocumentRow,
  receivedPersonRow,
  requestRow,
  shareDocumentRow,
  sharePersonRow,
  shareRow,
  templateRow,
  versionRow,
  yearRow,
  type ReceivedParts,
  type ShareParts,
} from './fixtures.ts';

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'passport.profile': async (client, tenant) => profileRow(tenant, await addMember(client, tenant)),
  'passport.extra_detail': async (client, tenant) =>
    extraDetailRow(tenant, await addMember(client, tenant)),
  'passport.profile_person': async (client, tenant) =>
    profilePersonRow(tenant, await addMember(client, tenant), await addPerson(client, tenant)),
  'passport.document_kind': async (client, tenant) =>
    kindRow(tenant, await addMember(client, tenant)),
  'passport.document': async (client, tenant) => {
    const { member, kind } = await addCharityParts(client, tenant);
    return documentRow(tenant, member, kind);
  },
  'passport.document_version': async (client, tenant) => {
    const { member, document } = await addCharityParts(client, tenant);
    const file = await addCleanFile(client, tenant, member);
    return versionRow(tenant, member, document, file, { number: 2 });
  },
  'passport.profile_year': async (client, tenant) =>
    yearRow(tenant, await addMember(client, tenant)),
  'passport.bank_evidence': async (client, tenant) =>
    bankRow(tenant, await addMember(client, tenant)),
  'passport.document_reminder': async (client, tenant) => {
    const { member, version } = await addCharityParts(client, tenant);
    return {
      tenant_id: tenant.id,
      version_id: version,
      kind: 'run_out',
      expires_on: '2026-12-01',
      recipient_membership_id: member,
    };
  },
  'passport.request_template': async (client, tenant) =>
    templateRow(tenant, await addMember(client, tenant)),
  'passport.profile_request': async (client, tenant) => {
    const { member, organisation } = await addFunderParts(client, tenant);
    return requestRow(tenant, member, organisation);
  },
  'passport.received_profile': async (client, tenant) => {
    const { member, organisation, received } = await addReceivedParts(client, tenant);
    const { rows } = await client.query<{ source_tenant_id: string }>(
      'SELECT source_tenant_id FROM passport.received_profile WHERE id = $1',
      [received],
    );
    const statement = insertStatement(
      client,
      'passport.profile_request',
      requestRow(tenant, member, organisation),
    );
    const added = await client.query<{ id: string }>(
      `${statement.text} RETURNING id`,
      statement.values,
    );
    return {
      tenant_id: tenant.id,
      request_id: added.rows[0]?.id,
      source_tenant_id: rows[0]?.source_tenant_id,
      sections: ['details'],
      shared_content: '{}',
    };
  },
  'passport.received_person': async (client, tenant) =>
    receivedPersonRow(tenant, (await addReceivedParts(client, tenant)).received),
  'passport.received_document': async (client, tenant) =>
    receivedDocumentRow(tenant, (await addReceivedParts(client, tenant)).received),
  'passport.funder_connection': async (client, tenant) => {
    const { member } = await addShareParts(client, tenant);
    const { rows } = await client.query<{ id: string }>('SELECT id FROM app.tenant WHERE id = $1', [
      other.id,
    ]);
    expect(rows).toEqual([]);
    return connectionRow(tenant, other.id, member);
  },
  'passport.share': async (client, tenant) => {
    const { connection, member } = await addShareParts(client, tenant);
    return shareRow(tenant, connection, member);
  },
  'passport.share_person': async (client, tenant) => {
    const { share, person } = await addShareParts(client, tenant);
    return sharePersonRow(tenant, share, person);
  },
  'passport.share_document': async (client, tenant) => {
    const { share, document } = await addShareParts(client, tenant);
    return shareDocumentRow(tenant, share, document);
  },
};

/** A workspace that is neither side, for a connection to name. */
let other: TestTenant;

beforeAll(async () => {
  other = await createTestTenant();
}, 60_000);

describe('passport cross-tenant denial', { timeout: 120_000 }, () => {
  it('covers every table', () =>
    withClient('app_api', async (client) => {
      const { rows } = await client.query<{ name: string }>(
        `SELECT 'passport.' || relname AS name FROM pg_catalog.pg_class
          WHERE relnamespace = 'passport'::regnamespace AND relkind = 'r'`,
      );
      expect(rows.map(({ name }) => name).sort()).toEqual(Object.keys(FACTORIES).sort());
    }));

  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('passport foreign keys across tenants', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let own: ShareParts;
  let theirs: ShareParts;
  let held: ReceivedParts;
  let elsewhere: ReceivedParts;

  beforeAll(async () => {
    const add = async (tenant: TestTenant) =>
      asMigratorIn(tenant.id, async (client) => ({
        share: await addShareParts(client, tenant),
        received: await addReceivedParts(client, tenant),
      }));
    a = await createTestTenant();
    ({ share: own, received: held } = await add(a));
    ({ share: theirs, received: elsewhere } = await add(await createTestTenant()));
  });

  it('refuse each reference to another tenant', async () => {
    const cases: [string, string, Row][] = [
      ['membership', 'passport.extra_detail', extraDetailRow(a, theirs.member)],
      ['person', 'passport.profile_person', profilePersonRow(a, own.member, theirs.person)],
      ['kind', 'passport.document', documentRow(a, own.member, theirs.kind)],
      [
        'document',
        'passport.profile_year',
        yearRow(a, own.member, { document_id: theirs.document }),
      ],
      [
        'document',
        'passport.bank_evidence',
        bankRow(a, own.member, { document_id: theirs.document }),
      ],
      ['connection', 'passport.share', shareRow(a, theirs.connection, own.member)],
      ['share', 'passport.share_person', sharePersonRow(a, theirs.share, own.person)],
      ['person', 'passport.share_person', sharePersonRow(a, own.share, theirs.person)],
      ['document', 'passport.share_document', shareDocumentRow(a, own.share, theirs.document)],
      [
        'organisation',
        'passport.profile_request',
        requestRow(a, held.member, elsewhere.organisation),
      ],
      [
        'copy',
        'passport.profile_request',
        requestRow(a, held.member, held.organisation, { asked_from: elsewhere.received }),
      ],
    ];
    await asRoleIn('app_api', a.id, async (client) => {
      for (const [kind, table, row] of cases) {
        const { text, values } = insertStatement(client, table, row);
        expect(await outcome(client, text, values), `${table} with B's ${kind}`).toBe('23503');
      }
    });
  });
});
