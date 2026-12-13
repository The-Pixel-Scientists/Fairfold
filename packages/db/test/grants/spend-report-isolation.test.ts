// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0230: a grantee's spending reports. Each tenant sees and changes
// only its own.

import { describe, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addApplication } from './application-fixtures.ts';

let day = 0;

/** A different date for each row, since an application has one report a date. */
const nextDate = () => {
  day += 1;
  return new Date(Date.UTC(2027, 0, 1) + day * 86_400_000).toISOString().slice(0, 10);
};

describe('the spending reports table', { timeout: 60_000 }, () => {
  it("keeps each tenant's spending reports from every other tenant", async () => {
    await expectCrossTenantDenial('grants.spend_report', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        period_end: nextDate(),
        actual_minor: 250_000,
        committed_minor: 1_000_000,
        lines: JSON.stringify([]),
        reported_by: parts.member,
      };
    });
  });
});
