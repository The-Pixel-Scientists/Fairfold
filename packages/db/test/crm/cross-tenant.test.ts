// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every crm table (architecture rule 2), as every app
// role with a grant on it, and each composite foreign key refusing another
// tenant's party, membership, file, list, import job or merge record.

import { randomInt, randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import type { LoginRole } from '../../scripts/roles.ts';
import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { addParty } from '../party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addCrmParts,
  addImportJob,
  eventRow,
  importJobRow,
  importRowRow,
  insertOutcome,
  listRow,
  mergeRow,
  noteRow,
  referenceRow,
  segmentRow,
  type CrmParts,
} from './fixtures.ts';

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const token = () => Array.from({ length: 16 }, () => BASE32[randomInt(32)]).join('');

/** A logged email (migration 0295), with nothing in it that names anyone. */
const emailRow = (tenant: TestTenant, member: string): Row => ({
  tenant_id: tenant.id,
  logged_by: member,
  direction: 'sent',
  subject: 'A synthetic email',
  sent_at: '2026-12-15T09:00:00Z',
  from_address: 'officer@funder.test',
  body: 'Synthetic.',
});

async function addEmail(client: Parameters<RowFactory>[0], tenant: TestTenant) {
  const parts = await addCrmParts(client, tenant);
  return {
    ...parts,
    email: await insertRow(client, 'crm.logged_email', emailRow(tenant, parts.member)),
  };
}

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'crm.list': async (client, tenant) => listRow(tenant, (await addCrmParts(client, tenant)).member),
  'crm.list_member': async (client, tenant) => {
    const { member, person } = await addCrmParts(client, tenant);
    const list = await insertRow(client, 'crm.list', listRow(tenant, member));
    return { tenant_id: tenant.id, list_id: list, party_id: person, added_by: member };
  },
  'crm.segment': async (client, tenant) =>
    segmentRow(tenant, (await addCrmParts(client, tenant)).member),
  'crm.interaction': async (client, tenant) => {
    const { member, person } = await addCrmParts(client, tenant);
    return noteRow(tenant, person, member);
  },
  'crm.merge_record': async (client, tenant) => {
    const { member, person } = await addCrmParts(client, tenant);
    return mergeRow(tenant, await addParty(client, tenant, 'person'), person, member);
  },
  'crm.merge_record_row': async (client, tenant) => {
    const { member, person } = await addCrmParts(client, tenant);
    const loser = await addParty(client, tenant, 'person');
    const merge = await insertRow(
      client,
      'crm.merge_record',
      mergeRow(tenant, loser, person, member),
    );
    return {
      tenant_id: tenant.id,
      merge_record_id: merge,
      module: 'crm',
      table_name: 'crm.interaction',
      row_id: loser,
      change: 'repointed',
    };
  },
  'crm.import_job': async (client, tenant) => {
    const { member } = await addCrmParts(client, tenant);
    return importJobRow(tenant, await addFile(client, tenant, member), member);
  },
  'crm.import_row': async (client, tenant) => {
    const { member } = await addCrmParts(client, tenant);
    return importRowRow(tenant, await addImportJob(client, tenant, member));
  },
  'crm.external_reference': async (client, tenant) => {
    const { member, person } = await addCrmParts(client, tenant);
    return referenceRow(tenant, person, member);
  },
  'crm.mail_log_address': async (client, tenant) => {
    const { member } = await addCrmParts(client, tenant);
    return { tenant_id: tenant.id, token: token(), created_by: member, updated_by: member };
  },
  'crm.mail_inbox': (_client, tenant) => ({
    tenant_id: tenant.id,
    request_id: randomUUID(),
    message: Buffer.from('From: officer@funder.test\r\n\r\nSynthetic.'),
  }),
  'crm.logged_email': async (client, tenant) =>
    emailRow(tenant, (await addCrmParts(client, tenant)).member),
  'crm.logged_email_party': async (client, tenant) => {
    const { email, person } = await addEmail(client, tenant);
    return { tenant_id: tenant.id, email_id: email, party_id: person, role: 'to' };
  },
  'crm.logged_email_record': async (client, tenant) => {
    const { email } = await addEmail(client, tenant);
    return {
      tenant_id: tenant.id,
      email_id: email,
      entity_type: 'grants.application',
      entity_id: randomUUID(),
      matched_by: 'link',
    };
  },
  'crm.logged_email_file': async (client, tenant) => {
    const { email } = await addEmail(client, tenant);
    return {
      tenant_id: tenant.id,
      email_id: email,
      position: 0,
      name: 'synthetic.pdf',
      refusal: 'infected',
    };
  },
};

describe('crm cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('crm foreign keys across tenants', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let b: TestTenant;
  let own: CrmParts & { loser: string; job: string };
  let other: CrmParts;
  let foreign: { list: string; job: string; file: string; loser: string; email: string };

  beforeAll(async () => {
    a = await createTestTenant();
    b = await createTestTenant();
    own = await asMigratorIn(a.id, async (client) => {
      const parts = await addCrmParts(client, a);
      return {
        ...parts,
        loser: await addParty(client, a, 'person'),
        job: await addImportJob(client, a, parts.member),
      };
    });
    foreign = await asMigratorIn(b.id, async (client) => {
      other = await addCrmParts(client, b);
      const loser = await addParty(client, b, 'person');
      return {
        list: await insertRow(client, 'crm.list', listRow(b, other.member)),
        job: await addImportJob(client, b, other.member),
        file: await addFile(client, b, other.member),
        loser,
        email: await insertRow(client, 'crm.logged_email', emailRow(b, other.member)),
      };
    });
  });

  const cases = (): [string, LoginRole, string, Row][] => [
    ['party', 'app_api', 'crm.interaction', noteRow(a, other.person, own.member)],
    ['membership', 'app_api', 'crm.interaction', noteRow(a, own.person, other.member)],
    ['party', 'app_worker', 'crm.interaction', eventRow(a, other.person)],
    [
      'list',
      'app_api',
      'crm.list_member',
      {
        tenant_id: a.id,
        list_id: foreign.list,
        party_id: own.person,
        added_by: own.member,
      },
    ],
    ['membership', 'app_api', 'crm.list', listRow(a, other.member)],
    ['membership', 'app_api', 'crm.segment', segmentRow(a, other.member)],
    ['party', 'app_api', 'crm.merge_record', mergeRow(a, foreign.loser, own.person, own.member)],
    ['file', 'app_api', 'crm.import_job', importJobRow(a, foreign.file, own.member)],
    ['import job', 'app_worker', 'crm.import_row', importRowRow(a, foreign.job)],
    [
      'party',
      'app_worker',
      'crm.import_row',
      {
        ...importRowRow(a, own.job),
        duplicate_party_id: other.person,
      },
    ],
    ['party', 'app_api', 'crm.external_reference', referenceRow(a, other.person, own.member)],
    [
      'email',
      'app_api',
      'crm.logged_email_record',
      {
        tenant_id: a.id,
        email_id: foreign.email,
        entity_type: 'grants.application',
        entity_id: randomUUID(),
        matched_by: 'staff',
        added_by: own.member,
      },
    ],
    [
      'membership',
      'app_api',
      'crm.logged_email',
      { ...emailRow(a, other.member), source: 'dropped' },
    ],
    [
      'email',
      'app_api',
      'crm.logged_email_party',
      { tenant_id: a.id, email_id: foreign.email, party_id: own.person, role: 'chosen' },
    ],
    [
      'membership',
      'app_api',
      'crm.mail_log_address',
      {
        tenant_id: a.id,
        token: token(),
        created_by: other.member,
        updated_by: other.member,
      },
    ],
  ];

  it('refuse each reference to another tenant', async () => {
    for (const [kind, role, table, row] of cases()) {
      expect(await insertOutcome(role, a, table, row), `${table} with B's ${kind}`).toBe('23503');
    }
  });
});
