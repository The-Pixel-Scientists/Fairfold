// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0520: the API may file an email, but only one that says a member
// dropped it. It cannot write one that looks as if the mail relay brought it,
// to a record or to a conversation.

import { describe, expect, it } from 'vitest';

import { addLinkedThread, staffMessage } from '../notes/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addCrmParts, insertOutcome } from './fixtures.ts';

const emailRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  logged_by: member,
  direction: 'received',
  subject: 'A synthetic email',
  sent_at: '2026-12-15T09:00:00Z',
  from_address: 'sender@example.test',
  body: 'Synthetic.',
  ...change,
});

const refusedFile = (tenant: TestTenant, email: string): Row => ({
  tenant_id: tenant.id,
  email_id: email,
  position: 0,
  name: 'synthetic.pdf',
  refusal: 'infected',
});

describe('emails the API may file (migration 0520)', { timeout: 60_000 }, () => {
  it('on a record, are only those that say they were dropped', async () => {
    const tenant = await createTestTenant();
    const { member, person, copied, dropped } = await asMigratorIn(tenant.id, async (client) => {
      const parts = await addCrmParts(client, tenant);
      const add = (source: string) =>
        insertRow(client, 'crm.logged_email', emailRow(tenant, parts.member, { source }));
      return { ...parts, copied: await add('copied'), dropped: await add('dropped') };
    });
    const party = (email: string): Row => ({
      tenant_id: tenant.id,
      email_id: email,
      party_id: person,
      role: 'chosen',
    });
    const cases: readonly [string, Row, string][] = [
      ['crm.logged_email', emailRow(tenant, member, { source: 'dropped' }), 'ok'],
      ['crm.logged_email', emailRow(tenant, member, { source: 'copied' }), '42501'],
      ['crm.logged_email', emailRow(tenant, member), '42501'],
      ['crm.logged_email_file', refusedFile(tenant, dropped), 'ok'],
      ['crm.logged_email_file', refusedFile(tenant, copied), '42501'],
      ['crm.logged_email_party', party(dropped), 'ok'],
      ['crm.logged_email_party', party(copied), 'ok'],
    ];
    for (const [table, row, result] of cases) {
      expect(await insertOutcome('app_api', tenant, table, row), JSON.stringify(row)).toBe(result);
    }
  });

  it('in a conversation, are only those dropped, and are decided already', async () => {
    const tenant = await createTestTenant();
    const { row, held } = await asMigratorIn(tenant.id, async (client) => {
      const { thread, parts } = await addLinkedThread(client, tenant);
      const came: Row = {
        tenant_id: tenant.id,
        thread_id: thread,
        person_id: parts.person,
        from_address: 'sender@example.test',
        received_at: new Date(),
      };
      return {
        row: {
          ...came,
          state: 'added',
          held_for: 'dropped',
          decided_by: parts.member,
          decided_at: new Date(),
          message_id: await insertRow(
            client,
            'app.message',
            staffMessage(tenant, thread, parts.member),
          ),
        } satisfies Row,
        held: await insertRow(client, 'grants.message_email', {
          ...came,
          state: 'waiting',
          held_for: 'other_sender',
          body: 'Synthetic.',
        }),
      };
    });
    const waiting = { ...row, state: 'waiting', message_id: null };
    const cases: readonly [string, Row, string][] = [
      ['grants.message_email', row, 'ok'],
      ['grants.message_email', { ...row, held_for: 'not_vouched' }, '42501'],
      ['grants.message_email', { ...row, held_for: null }, '42501'],
      ['grants.message_email', { ...waiting, decided_by: null, decided_at: null }, '23514'],
      ['grants.message_email_file', refusedFile(tenant, held), '42501'],
    ];
    for (const [table, values, result] of cases) {
      expect(await insertOutcome('app_api', tenant, table, values), JSON.stringify(values)).toBe(
        result,
      );
    }
  });

  it('may be in a conversation once from the relay and once by hand (migration 0586)', async () => {
    const tenant = await createTestTenant();
    const { thread, parts } = await asMigratorIn(tenant.id, (client) =>
      addLinkedThread(client, tenant),
    );
    const add = (heldFor: string) =>
      asMigratorIn(tenant.id, async (client) =>
        insertRow(client, 'grants.message_email', {
          tenant_id: tenant.id,
          thread_id: thread,
          person_id: parts.person,
          header_message_id: '<synthetic@example.test>',
          from_address: 'sender@example.test',
          received_at: new Date(),
          held_for: heldFor,
          ...(heldFor === 'dropped'
            ? {
                state: 'added',
                decided_by: parts.member,
                decided_at: new Date(),
                message_id: await insertRow(
                  client,
                  'app.message',
                  staffMessage(tenant, thread, parts.member),
                ),
              }
            : { state: 'waiting', body: 'Synthetic.' }),
        }),
      );
    await add('dropped');
    await add('not_vouched');
    for (const heldFor of ['dropped', 'other_sender']) {
      await expect(add(heldFor)).rejects.toMatchObject({ code: '23505' });
    }
  });

  it('may be kept once from the relay and once by hand, and no more (migration 0522)', async () => {
    const tenant = await createTestTenant();
    const { member } = await asMigratorIn(tenant.id, (client) => addCrmParts(client, tenant));
    const add = (source: string) =>
      asMigratorIn(tenant.id, (client) =>
        insertRow(
          client,
          'crm.logged_email',
          emailRow(tenant, member, { source, message_id: '<synthetic@example.test>' }),
        ),
      );
    await add('dropped');
    await add('copied');
    for (const source of ['dropped', 'copied']) {
      await expect(add(source)).rejects.toMatchObject({ code: '23505' });
    }
  });
});
