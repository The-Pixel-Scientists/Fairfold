// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0381: colleagues on an application, handovers and a grantee's
// asks to change their grant. Each tenant sees only its own.

import { describe, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { staffMessage } from '../notes/fixtures.ts';
import { insertRow } from '../tenants.ts';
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
      const message = await insertRow(
        client,
        'app.message',
        staffMessage(owner, thread, parts.member),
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
});
