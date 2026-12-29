// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a donor said, once the donor is erased (migration 0563, ADR 0027):
// the worker empties the words, on a view that was taken out too, and may
// change nothing else. Nothing more is recorded of an erased donor, and what
// they answered stays.

import { beforeAll, describe, expect, it } from 'vitest';

import { asMember, attempt } from '../app/workflow-fixtures.ts';
import { addErasureRequest, erase } from '../erasure/fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  type TestTenant,
} from '../tenants.ts';
import { addFund, addStaff, donorViewRow, type Member } from './fixtures.ts';

const NOTE = 'Synthetic words from the donor.';

let tenant: TestTenant;
let clerk: Member;
let fund: string;
let donor: string;
/** Never erased. */
let bystander: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  clerk = await addStaff(tenant);
  const request = await asMigratorIn(tenant.id, async (client) => {
    donor = await addPerson(client, tenant);
    bystander = await addPerson(client, tenant);
    fund = await addFund(client, tenant, clerk.id, { donor_party_id: donor });
    const add = (said: string) =>
      insertRow(
        client,
        'funds.donor_view',
        donorViewRow(tenant, clerk.id, { fund, donor: said }, { note: NOTE }),
      );
    await add(bystander);
    await add(donor);
    await client.query(
      'UPDATE funds.donor_view SET removed_at = now(), removed_by = created_by WHERE id = $1',
      [await add(donor)],
    );
    return addErasureRequest(client, tenant, clerk.id, donor);
  });
  expect(await erase(tenant, donor, request)).not.toHaveProperty('code');
}, 60_000);

describe('what an erased donor said', { timeout: 60_000 }, () => {
  it('has its words emptied by the worker, which changes nothing else', async () => {
    await asRoleIn('app_worker', tenant.id, async (client) => {
      for (const change of ["answer = 'declined'", 'removed_at = NULL', 'donor_party_id = NULL']) {
        expect(await attempt(client, `UPDATE funds.donor_view SET ${change}`), change).toBe(
          '42501',
        );
      }
      const write = (note: string, by: string) =>
        attempt(client, `UPDATE funds.donor_view SET note = ${note} WHERE donor_party_id = $1`, [
          by,
        ]);
      expect(await write("'Other words'", donor)).toBe('23514 donor_view_note_fixed');
      expect(await write("'Other words'", bystander)).toBe('23514 donor_view_note_fixed');
      // Even the same words are not written about them again.
      expect(await write('note', donor)).toBe('55000');
      expect(await write('note', bystander)).toBe('ok');

      const { rows } = await client.query(
        `UPDATE funds.donor_view SET note = '' WHERE donor_party_id = $1
          RETURNING answer, removed_at IS NULL AS stands`,
        [donor],
      );
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          { answer: 'agreed', stands: true },
          { answer: 'agreed', stands: false },
        ]),
      );
    });
  });

  it('takes no new view, and one that stands can still be taken out', async () => {
    await asMember(tenant.id, clerk, async (client) => {
      const add = (said: string, note: string) => {
        const row = donorViewRow(tenant, clerk.id, { fund, donor: said }, { note });
        const { text, values } = insertStatement(client, 'funds.donor_view', row);
        return attempt(client, text, values);
      };
      expect(await add(donor, NOTE)).toBe('55000');
      expect(await add(donor, '')).toBe('55000');
      expect(await add(bystander, NOTE)).toBe('ok');
      const set = (change: string, by: string) =>
        attempt(
          client,
          `UPDATE funds.donor_view SET ${change} WHERE donor_party_id = $1 AND removed_at IS NULL`,
          [by],
        );
      // Nor is a view given to them, or taken from them for someone else.
      expect(await set(`donor_party_id = '${donor}'`, bystander)).toBe('55000');
      expect(await set(`donor_party_id = '${bystander}'`, donor)).toBe('55000');
      expect(await set('removed_at = now(), removed_by = created_by', donor)).toBe('ok');
    });
  });
});
