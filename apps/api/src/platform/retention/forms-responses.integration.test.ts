// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The sweep deletes expired form responses (migration 0113): it calls
// app.apply_retention('forms_responses') as app_worker, which deletes the
// respondent tokens a day past their expiry and then the responses a day
// past their retain_until, for the tenant set alone, and writes the
// function's own audit event for each. A current response, its token and
// another tenant's expired rows stay.

import { withTenant } from '@pixel-scientists/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../../../packages/db/src/tenant-context.ts';
import {
  addFormsParts,
  anonymousRow,
  responseRow,
  tokenRow,
  type FormsParts,
} from '../../../../../packages/db/test/forms/fixtures.ts';
import {
  startJobsTest,
  stopJobsTest,
  type JobsTest,
} from '../../../../../packages/db/test/jobs/helpers.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { sweepTenant } from './sweep.ts';

vi.setConfig({ testTimeout: 60_000 });

interface Tenant {
  readonly tenant: TestTenant;
  readonly parts: FormsParts;
}

let test: JobsTest;
let a: Tenant;
let b: Tenant;

async function newTenant(): Promise<Tenant> {
  const tenant = await createTestTenant();
  return {
    tenant,
    parts: await asMigratorIn(tenant.id, (client) => addFormsParts(client, tenant)),
  };
}

beforeAll(async () => {
  test = await startJobsTest();
  [a, b] = [await newTenant(), await newTenant()];
}, 60_000);
afterAll(() => stopJobsTest(test));

/** A signed-in response and an anonymous one with its token, each `days` past its time, as migrator. */
function responsesAged({ tenant, parts }: Tenant, days: number) {
  return asMigratorIn(tenant.id, async (client) => {
    const signedIn = await insertRow(client, 'forms.response', responseRow(tenant, parts));
    const anonymous = await insertRow(client, 'forms.response', anonymousRow(tenant, parts));
    const token = await insertRow(client, 'forms.respondent_token', tokenRow(tenant, anonymous));
    await client.query('ALTER TABLE forms.response DISABLE TRIGGER keep_response');
    await client.query(
      'UPDATE forms.response SET retain_until = now() - make_interval(days => $2) WHERE id = ANY ($1::uuid[])',
      [[signedIn, anonymous], days],
    );
    await client.query('ALTER TABLE forms.response ENABLE TRIGGER keep_response');
    await client.query(
      'UPDATE forms.respondent_token SET expires_at = now() - make_interval(days => $2) WHERE id = $1',
      [token, days],
    );
    return { signedIn, anonymous, token };
  });
}

/** Which of `ids` are still in `table`, as migrator. */
async function present({ tenant }: Tenant, table: string, ids: readonly string[]) {
  const { rows } = await asMigratorIn(tenant.id, (client) =>
    client.query<{ id: string }>(`SELECT id FROM ${table} WHERE id = ANY ($1::uuid[])`, [ids]),
  );
  return ids.filter((id) => rows.some((row) => row.id === id));
}

async function events({ tenant }: Tenant) {
  const { rows } = await asMigratorIn(tenant.id, (client) =>
    client.query<{ changes: unknown; actor_kind: string }>(
      `SELECT changes, actor_kind FROM app.audit_event
        WHERE tenant_id = $1 AND action = 'platform.retention.applied'
          AND changes ->> 'policy' = 'forms_responses'
        ORDER BY changes ->> 'target' DESC`,
      [tenant.id],
    ),
  );
  return rows;
}

describe('the sweep of form responses', () => {
  it('deletes an expired response and its token, keeps a current one, and audits each target', async () => {
    const expired = await responsesAged(a, 2);
    const current = await responsesAged(a, 0);
    const other = await responsesAged(b, 2);

    const swept = await withTenant(test.worker, trustedTenantId(a.tenant.id), (trx) =>
      sweepTenant(trx, 20),
    );

    expect(swept.remaining).toBe(false);
    expect(
      swept.applied
        .filter((row) => row.policy === 'forms_responses')
        .map(({ table, deleted }) => ({ table, deleted }))
        .filter((row) => row.deleted > 0),
    ).toEqual([
      { table: 'forms.respondent_token', deleted: 1 },
      { table: 'forms.response', deleted: 2 },
    ]);
    expect(await present(a, 'forms.respondent_token', [expired.token, current.token])).toEqual([
      current.token,
    ]);
    expect(
      await present(a, 'forms.response', [
        expired.signedIn,
        expired.anonymous,
        current.signedIn,
        current.anonymous,
      ]),
    ).toEqual([current.signedIn, current.anonymous]);
    expect(await events(a)).toEqual([
      {
        changes: { policy: 'forms_responses', target: 'forms.response', deleted: 2 },
        actor_kind: 'system',
      },
      {
        changes: { policy: 'forms_responses', target: 'forms.respondent_token', deleted: 1 },
        actor_kind: 'system',
      },
    ]);

    expect(await present(b, 'forms.response', [other.signedIn, other.anonymous])).toHaveLength(2);
    expect(await present(b, 'forms.respondent_token', [other.token])).toEqual([other.token]);
    expect(await events(b)).toEqual([]);
  });

  it('deletes another tenant’s expired rows only in that tenant’s own sweep', async () => {
    const other = await responsesAged(b, 3);
    await withTenant(test.worker, trustedTenantId(b.tenant.id), (trx) => sweepTenant(trx, 20));
    expect(await present(b, 'forms.response', [other.signedIn, other.anonymous])).toEqual([]);
    expect(await present(b, 'forms.respondent_token', [other.token])).toEqual([]);
    expect(await events(b)).toHaveLength(2);
  });
});
