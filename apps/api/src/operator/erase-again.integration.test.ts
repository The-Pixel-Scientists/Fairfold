// SPDX-License-Identifier: AGPL-3.0-or-later
//
// `pnpm restore:erase-again` against the test database, as app_worker in
// restore mode (#457): a restore brings back a person who had been erased,
// with rows in every tool, and one run erases them again everywhere. It
// refuses outside restore mode, leaves everyone the ledger does not list
// alone, covers a suspended tenant, undoes and names a tenant that fails
// while the rest go on, and changes nothing the second time.
//
// Restore mode belongs to the whole database and the tests share one, so
// each run names its tenant, except the one that lists them all.

import { isDeepStrictEqual } from 'node:util';

import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  addSnapshot,
  OFFICER_NAME,
  officerRow,
} from '../../../../packages/db/test/assure/fixtures.ts';
import { connectionSettings } from '../../../../packages/db/test/connect.ts';
import { noteRow as interactionRow, SUMMARY } from '../../../../packages/db/test/crm/fixtures.ts';
import {
  addClassifiedApplication,
  CLASSIFIED_ANSWERS,
  ledgerRow,
  setRestoreMode,
} from '../../../../packages/db/test/erasure-ledger/fixtures.ts';
import { rowsOf } from '../../../../packages/db/test/erasure/fixtures.ts';
import {
  addStaff,
  addWorkflows,
  proposeVersion,
} from '../../../../packages/db/test/finance/fixtures.ts';
import {
  addFormsParts,
  ANSWERS,
  responseRow,
} from '../../../../packages/db/test/forms/fixtures.ts';
import { interestRow } from '../../../../packages/db/test/governance/fixtures.ts';
import { addFile } from '../../../../packages/db/test/grants/application-fixtures.ts';
import { applicantMessage, MESSAGE_TEXT } from '../../../../packages/db/test/notes/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  fromPortal,
  requestFileRow,
  requestRow,
  SUMMARY as REQUEST_SUMMARY,
} from '../../../../packages/db/test/privacy/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  type Row,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import {
  claimRow,
  receiptRow,
  volunteerRow,
} from '../../../../packages/db/test/volunteers/fixtures.ts';
import { smtpTestSettings } from '../../test/support.ts';
import { erasureContributions } from '../modules.ts';
import { runEraseAgain } from './erase-again-command.ts';

const connection = connectionSettings('app_worker');
const env = {
  ...smtpTestSettings,
  TPS_DEV: '1',
  TPS_DB_HOST: connection.host,
  TPS_DB_PORT: String(connection.port),
  TPS_DB_NAME: connection.database,
  TPS_DB_APP_WORKER_PASSWORD: connection.password,
  TPS_CONSOLE_ORIGIN: 'https://console.example.org',
};

async function run(
  args: string[],
  contributions?: Parameters<typeof runEraseAgain>[3],
): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const writer = { out: (text: string) => out.push(text), err: (text: string) => err.push(text) };
  const code = await runEraseAgain(args, env, writer, contributions);
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** What each tool holds about one person, in the words the fixtures gave it. */
interface Held {
  readonly person: string;
  readonly rows: Record<string, { table: string; id: string; column: string; value: unknown }>;
  readonly files: { application: string; email: string; receipt: string; request: string };
}

/** A person with an application, and rows in every tool that erasure clears. */
async function addPersonEverywhere(tenant: TestTenant): Promise<Held> {
  const maker = await addStaff(tenant);
  const workflows = await addWorkflows(tenant, maker);
  const held = await asMigratorIn(tenant.id, async (client) => {
    const member = await addMember(client, tenant, ['tenant_admin']);
    const { application, person, file } = await addClassifiedApplication(client, tenant);
    const { snapshot } = await addSnapshot(client, tenant);
    const officer = await insertRow(client, 'assure.lookup_officer', officerRow(tenant, snapshot));
    await client.query(
      'UPDATE assure.lookup_officer SET person_id = $2, linked_by = $3 WHERE id = $1',
      [officer, person, member],
    );
    const forms = await addFormsParts(client, tenant);
    const email = await insertRow(client, 'crm.logged_email', {
      tenant_id: tenant.id,
      logged_by: member,
      direction: 'received',
      subject: 'About my grant',
      sent_at: '2026-12-15T09:00:00Z',
      from_address: 'ada@example.test',
      body: 'My home address is 1 Synthetic Street.',
    });
    await insertRow(client, 'crm.logged_email_party', {
      tenant_id: tenant.id,
      email_id: email,
      party_id: person,
      role: 'from',
    });
    const attachment = await addFile(client, tenant, member);
    await insertRow(client, 'crm.logged_email_file', {
      tenant_id: tenant.id,
      email_id: email,
      position: 0,
      name: 'passport.pdf',
      file_id: attachment,
    });
    const thread = await insertRow(client, 'app.message_thread', {
      tenant_id: tenant.id,
      subject: 'Synthetic',
    });
    await insertRow(client, 'grants.application_message', {
      tenant_id: tenant.id,
      application_id: application,
      thread_id: thread,
    });
    const row = async (table: string, values: Row, column: string, value: unknown) => ({
      table,
      id: await insertRow(client, table, values),
      column,
      value,
    });
    const volunteers = await row(
      'volunteers.volunteer',
      volunteerRow(tenant, member, person, { note: 'Needs a lift home.' }),
      'note',
      'Needs a lift home.',
    );
    const claim = await insertRow(
      client,
      'volunteers.expense_claim',
      claimRow(tenant, { volunteer: volunteers.id, member }),
    );
    const receipt = await addFile(client, tenant, member);
    await insertRow(client, 'volunteers.receipt', receiptRow(tenant, { member }, claim, receipt));
    const privacy = await row(
      'privacy.rights_request',
      requestRow(tenant, person, member, fromPortal(member)),
      'summary',
      REQUEST_SUMMARY,
    );
    const handed = await addFile(client, tenant, member);
    await insertRow(
      client,
      'privacy.request_file',
      requestFileRow(tenant, privacy.id, handed, member),
    );
    return {
      person,
      rows: {
        crm: await row(
          'crm.interaction',
          interactionRow(tenant, person, member),
          'summary',
          SUMMARY,
        ),
        email: {
          table: 'crm.logged_email',
          id: email,
          column: 'body',
          value: 'My home address is 1 Synthetic Street.',
        },
        assure: {
          table: 'assure.lookup_officer',
          id: officer,
          column: 'name',
          value: OFFICER_NAME,
        },
        privacy,
        governance: await row(
          'governance.declared_interest',
          interestRow(tenant, member, person),
          'summary',
          'Synthetic summary of an interest.',
        ),
        forms: await row(
          'forms.response',
          responseRow(tenant, { ...forms, person }),
          'answers',
          ANSWERS,
        ),
        messages: await row(
          'app.message',
          applicantMessage(tenant, thread, person),
          'body',
          MESSAGE_TEXT,
        ),
        volunteers,
      },
      files: { application: file, email: attachment, receipt, request: handed },
    };
  });
  const { version } = await proposeVersion(tenant, workflows, maker, held.person);
  const [stored] = await rowsOf(tenant, 'finance.bank_account_version', 'id', version);
  return {
    ...held,
    rows: {
      ...held.rows,
      finance: {
        table: 'finance.bank_account_version',
        id: version,
        column: 'account_number',
        value: stored?.['account_number'],
      },
    },
  };
}

/** The tools whose row about the person still reads as it did before they were erased. */
async function stillHeldBy(tenant: TestTenant, held: Held): Promise<string[]> {
  const tools: string[] = [];
  for (const [tool, { table, id, column, value }] of Object.entries(held.rows)) {
    const [row] = await rowsOf(tenant, table, 'id', id);
    expect(row, tool).toBeDefined();
    if (isDeepStrictEqual(row?.[column], value)) tools.push(tool);
  }
  for (const [tool, id] of Object.entries(held.files)) {
    const [file] = await rowsOf(tenant, 'app.file', 'id', id);
    if (file?.['erased_at'] === null) tools.push(`${tool} file`);
  }
  return tools.sort();
}

const EVERY_TOOL = [
  'application file',
  'assure',
  'crm',
  'email',
  'email file',
  'finance',
  'forms',
  'governance',
  'messages',
  'privacy',
  'receipt file',
  'request file',
  'volunteers',
];

const list = (tenant: TestTenant, party: string) =>
  asMigratorIn(tenant.id, (client) => ledgerRow(client, tenant, party));

const statusOf = async (tenant: TestTenant, party: string) =>
  (await rowsOf(tenant, 'party.party', 'id', party))[0]?.['status'];

const eventsOf = (tenant: TestTenant) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT e.actor_kind, e.entity_id = e.request_id AS named, e.changes,
              e.request_id = m.request_id AS this_restore
         FROM app.audit_event e, app.restore_mode m
        WHERE e.action = 'platform.erasure.reapplied'`,
    );
    return rows;
  });

afterEach(() => setRestoreMode(false));

describe('restore:erase-again', { timeout: 60_000 }, () => {
  let tenant: TestTenant;
  let erased: Held;
  let live: Held;

  beforeAll(async () => {
    tenant = await createTestTenant();
    erased = await addPersonEverywhere(tenant);
    live = await addPersonEverywhere(tenant);
    await list(tenant, erased.person);
  }, 60_000);

  it('refuses outside restore mode, and a wrong option or tenant', async () => {
    const refused = await run(['--tenant', tenant.id]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('not in restore mode');
    expect((await run(['--all'])).code).toBe(2);
    expect((await run(['--tenant', 'northfield'])).code).toBe(2);
    expect(await statusOf(tenant, erased.person)).toBe('active');

    await setRestoreMode(true);
    const unknown = await run(['--tenant', '00000000-0000-4000-8000-000000000000']);
    expect(unknown.code).toBe(1);
    expect(unknown.err).toBe('No tenant has that id.');
  });

  it('undoes and names a tenant whose tools fail', async () => {
    await setRestoreMode(true);
    const failing = await run(
      ['--tenant', tenant.id],
      [
        ...erasureContributions(),
        { module: 'impact', erase: () => Promise.reject(new Error('Ada Lovelace')) },
      ],
    );
    expect(failing.code).toBe(1);
    expect(failing.err).toContain(`${tenant.id}: failed in impact, and nothing of it was changed.`);
    expect(failing.err).toContain('1 tenant is not done.');
    expect(failing.err).not.toContain('Ada');
    expect(await statusOf(tenant, erased.person)).toBe('active');
    expect(await stillHeldBy(tenant, erased)).toEqual(EVERY_TOOL);
    expect(await eventsOf(tenant)).toEqual([]);
  });

  it('erases a listed person again in every tool, once, and nobody else', async () => {
    await setRestoreMode(true);
    const first = await run(['--tenant', tenant.id]);
    expect(first.code, first.err).toBe(0);
    expect(first.out).toContain(
      `${tenant.id}: 1 ledger row, 1 person or organisation erased again, 0 not in the restored data`,
    );

    expect(await statusOf(tenant, erased.person)).toBe('erased');
    expect(await stillHeldBy(tenant, erased)).toEqual([]);
    const [application] = await rowsOf(
      tenant,
      'grants.application',
      'applicant_person_id',
      erased.person,
    );
    expect(application?.['answers']).toEqual({ f_org: CLASSIFIED_ANSWERS.f_org });

    expect(await statusOf(tenant, live.person)).toBe('active');
    expect(await stillHeldBy(tenant, live)).toEqual(EVERY_TOOL);

    const [event] = await eventsOf(tenant);
    expect(event).toMatchObject({ actor_kind: 'system', named: true, this_restore: true });
    expect(event?.['changes']).toMatchObject({
      'crm.interaction.id': { after: 1 },
      'governance.declared_interest.id': { after: 1 },
      'privacy.rights_request.id': { after: 1 },
      // The email's attachment, the receipt and the file handed over on a rights request.
      'app.file.id': { after: 3 },
    });

    const second = await run(['--tenant', tenant.id]);
    expect(second.code, second.err).toBe(0);
    expect(second.out).toContain('0 rows cleared in the tools.');
  });

  it('works through every tenant, a suspended one and one that stops among them', async () => {
    const suspended = await createTestTenant();
    const stops = await createTestTenant();
    const person = await asMigratorIn(suspended.id, async (client) => {
      const party = await addPerson(client, suspended);
      await client.query("UPDATE app.tenant SET status = 'suspended' WHERE id = $1", [
        suspended.id,
      ]);
      return party;
    });
    await list(suspended, person);
    const user = await createTestUser();
    const admin = await asMigratorIn(stops.id, async (client) => {
      await insertRow(client, 'app.membership', {
        tenant_id: stops.id,
        user_id: user,
        roles: ['tenant_admin'],
      });
      return addPerson(client, stops, { user_id: user });
    });
    await list(stops, admin);

    await setRestoreMode(true);
    // No tool runs here: the tests share the database, and the last tenants
    // in it are other tests'.
    const all = await run([], []);
    expect(all.code).toBe(1);
    expect(all.out).toContain(`${suspended.id}: 1 ledger row, 1 person or organisation`);
    expect(all.err).toContain(
      `${stops.id}: stopped, because an erased person is its only administrator.`,
    );
    expect(await statusOf(suspended, person)).toBe('erased');
    expect(await statusOf(stops, admin)).toBe('active');
  });
});
