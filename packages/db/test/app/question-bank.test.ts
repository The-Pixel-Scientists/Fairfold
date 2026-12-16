// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.question_bank (migration 0288): denied across tenants, deleted by no
// app role because forms keep naming a banked question, and holding a
// question's type and answers as saved, with each change to its wording
// counted as a new version.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { expectEveryRoleRefused } from '../notes/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../tenants.ts';

const question = {
  id: 'f_meet',
  type: 'yes_no',
  label: 'Do you meet weekly?',
  required: true,
  identity: false,
  audiences: ['applicant', 'staff', 'reviewer'],
  conditions: [],
};

const bankRow = (tenant: TestTenant, member: string) => ({
  tenant_id: tenant.id,
  question: JSON.stringify(question),
  question_type: 'yes_no',
  label: question.label,
  topic: 'About your group',
  created_by: member,
  updated_by: member,
});

let tenant: TestTenant;
let member: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
}, 60_000);

const change = (id: string, set: string) =>
  asMigratorIn(tenant.id, (client) =>
    client.query(`UPDATE app.question_bank SET ${set} WHERE id = $1`, [id]),
  );

describe('app.question_bank', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.question_bank', async (client, row) =>
      bankRow(row, await addMember(client, row)),
    ));

  it('is deleted by no app role', async () => {
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.question_bank', bankRow(tenant, member)),
    );
    await expectEveryRoleRefused(tenant, 'DELETE FROM app.question_bank WHERE id = $1', [id]);
  });

  it('keeps what a question asks, and counts each change of wording', async () => {
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.question_bank', bankRow(tenant, member)),
    );
    await expect(
      change(id, `question = jsonb_set(question, '{required}', 'false'), version = version + 1`),
    ).rejects.toThrow('keeps its type and answers');
    await expect(
      change(id, `question = jsonb_set(question, '{label}', '"Weekly?"'), label = 'Weekly?'`),
    ).rejects.toThrow('counts a new version');
    await change(
      id,
      `question = jsonb_set(question, '{label}', '"Weekly?"'), label = 'Weekly?', version = 2`,
    );
    await expect(change(id, `label = 'Something else'`)).rejects.toThrow('question_bank_label');
  });
});
