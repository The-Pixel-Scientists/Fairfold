// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0381: colleagues on an application, handovers and a grantee's
// asks to change their grant; and migration 0492, what a tenant calls each
// kind of change. Each tenant sees only its own.

import { describe, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { applicantMessage } from '../notes/fixtures.ts';
import { addMember, insertRow } from '../tenants.ts';
import { addApplication, submit } from './application-fixtures.ts';

describe('the colleague and variation request tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's colleagues from every other tenant", async () => {
    await expectCrossTenantDenial('grants.application_colleague', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        email: 'colleague@example.org',
        invited_by: parts.member,
      };
    });
  });

  it("keeps each tenant's handovers from every other tenant", async () => {
    await expectCrossTenantDenial('grants.application_handover', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      const colleague = await insertRow(client, 'grants.application_colleague', {
        tenant_id: owner.id,
        application_id: id,
        email: 'colleague@example.org',
        invited_by: parts.member,
      });
      return {
        tenant_id: owner.id,
        application_id: id,
        colleague_id: colleague,
        requested_by: parts.member,
      };
    });
  });

  it("keeps each tenant's variation requests from every other tenant", async () => {
    await expectCrossTenantDenial('grants.variation_request', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      await submit(client, id, parts.stages[0]);
      const thread = await insertRow(client, 'app.message_thread', {
        tenant_id: owner.id,
        subject: 'Synthetic',
      });
      await insertRow(client, 'grants.application_message', {
        tenant_id: owner.id,
        application_id: id,
        thread_id: thread,
      });
      const message = await insertRow(
        client,
        'app.message',
        applicantMessage(owner, thread, parts.person),
      );
      return {
        tenant_id: owner.id,
        application_id: id,
        kind: 'other',
        message_id: message,
        requested_by: parts.member,
      };
    });
  });

  it("keeps each tenant's names for the kinds of change from every other tenant", async () => {
    await expectCrossTenantDenial('grants.change_setting', async (client, owner) => ({
      tenant_id: owner.id,
      kinds: JSON.stringify([{ kind: 'time', label: 'Longer', about: '', used: true }]),
      updated_by: await addMember(client, owner, ['programme_manager']),
    }));
  });
});
