// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0491: each person's reply address in a conversation, the emails
// that came back and their files. Each tenant sees only its own, the raw
// reply is read by the mail job alone, and a held email is decided once.

import { randomBytes } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addLinkedThread, staffMessage } from '../notes/fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addFile } from './application-fixtures.ts';

type Client = Parameters<typeof addLinkedThread>[0];

/** A new token: 32 of the letters and digits one may hold. */
const token = () =>
  randomBytes(16)
    .toString('hex')
    .replace(/[0189]/g, 'z');

const addressRow = (tenant: TestTenant, thread: string, person: string): Row => ({
  tenant_id: tenant.id,
  thread_id: thread,
  person_id: person,
  token: token(),
});

const heldEmail = (tenant: TestTenant, thread: string, person: string): Row => ({
  tenant_id: tenant.id,
  thread_id: thread,
  person_id: person,
  from_name: 'Synthetic Sender',
  from_address: 'sender@example.org',
  state: 'waiting',
  held_for: 'other_sender',
  body: 'Synthetic reply',
  received_at: new Date(),
});

async function addHeldEmail(client: Client, tenant: TestTenant) {
  const { thread, parts } = await addLinkedThread(client, tenant);
  const email = await insertRow(
    client,
    'grants.message_email',
    heldEmail(tenant, thread, parts.person),
  );
  return { thread, email, member: parts.member };
}

describe('the tables of conversations by email', { timeout: 60_000 }, () => {
  it("keeps each tenant's reply addresses from every other tenant", () =>
    expectCrossTenantDenial('grants.message_address', async (client, owner) => {
      const { thread, parts } = await addLinkedThread(client, owner);
      return addressRow(owner, thread, parts.person);
    }));

  it("keeps each tenant's unread replies from every other tenant", () =>
    expectCrossTenantDenial('grants.reply_inbox', async (client, owner) => {
      const { thread, parts } = await addLinkedThread(client, owner);
      return {
        tenant_id: owner.id,
        address_id: await insertRow(
          client,
          'grants.message_address',
          addressRow(owner, thread, parts.person),
        ),
        request_id: '00000000-0000-4000-8000-000000000491',
        message: Buffer.from('Synthetic'),
      };
    }));

  it("keeps each tenant's emails from every other tenant", () =>
    expectCrossTenantDenial('grants.message_email', async (client, owner) => {
      const { thread, parts } = await addLinkedThread(client, owner);
      return heldEmail(owner, thread, parts.person);
    }));

  it("keeps each tenant's emailed files from every other tenant", () =>
    expectCrossTenantDenial('grants.message_email_file', async (client, owner) => {
      const { email, member } = await addHeldEmail(client, owner);
      return {
        tenant_id: owner.id,
        email_id: email,
        position: 0,
        name: 'Accounts 2025.pdf',
        file_id: await addFile(client, owner, member),
      };
    }));

  it("keeps who is in each tenant's emails from every other tenant", () =>
    expectCrossTenantDenial('grants.message_email_party', async (client, owner) => ({
      tenant_id: owner.id,
      email_id: (await addHeldEmail(client, owner)).email,
      person_id: await addPerson(client, owner),
    })));
});

describe('a held email', { timeout: 60_000 }, () => {
  let tenant: TestTenant;
  let thread: string;
  let email: string;
  let member: string;
  let message: string;
  let other: string;

  beforeAll(async () => {
    tenant = await createTestTenant();
    await asMigratorIn(tenant.id, async (client) => {
      ({ thread, email, member } = await addHeldEmail(client, tenant));
      other = await addMember(client, tenant, ['programme_manager']);
      message = await insertRow(client, 'app.message', staffMessage(tenant, thread, member));
    });
  });

  const DISCARD = `UPDATE grants.message_email
                      SET state = 'discarded', body = NULL, decided_by = $1 WHERE id = $2`;

  it('is added or set aside once, and loses its words either way', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const { rows } = await client.query<Row>(
        `${DISCARD} RETURNING state, body, decided_at IS NOT NULL AS decided`,
        [member, email],
      );
      expect(rows[0]).toEqual({ state: 'discarded', body: null, decided: true });
      expect(await outcome(client, DISCARD, [other, email])).toBe('55000');
      expect(
        await outcome(
          client,
          "UPDATE grants.message_email SET state = 'added', message_id = $1 WHERE id = $2",
          [message, email],
        ),
      ).toBe('55000');
    });
  });

  it('keeps who sent it, and needs a person to decide it', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(
          client,
          "UPDATE grants.message_email SET from_address = 'other@example.org' WHERE id = $1",
          [email],
        ),
      ).toBe('42501');
      expect(await outcome(client, DISCARD, [null, email])).toBe('23514');
    });
  });

  it('shows nobody the address a reply is sent to, but the job that emails it', async () => {
    const statement = 'SELECT token FROM grants.message_address';
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, statement)).toBe('42501');
      expect(await outcome(client, 'SELECT id FROM grants.reply_inbox')).toBe('42501');
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(await outcome(client, statement)).toBe('ok');
      expect(await outcome(client, 'SELECT id FROM grants.reply_inbox')).toBe('42501');
    });
  });
});
