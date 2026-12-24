// SPDX-License-Identifier: AGPL-3.0-or-later
//
// CSV imports (migration 0063): a job links its file when it is added, and
// only a clean file never linked before; it moves only forward, with a
// failure code exactly when it failed, its file fixed, its other inputs
// fixed once it leaves queued and nothing changed once it finishes; the
// database sets when it was confirmed and finished. A row's cells and errors
// hold field ids from the list, errors never a value, and its created record
// is set once. No app role deletes either.

import { beforeAll, describe, expect, it } from 'vitest';

import type { LoginRole } from '../../scripts/roles.ts';
import { callAs } from '../erasure/fixtures.ts';
import { addApplication, addFile } from '../grants/application-fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addCrmParts,
  addImportJob,
  importJobRow,
  importRowRow,
  insertOutcome,
  referenceRow,
  type CrmParts,
} from './fixtures.ts';

let tenant: TestTenant;
let parts: CrmParts;
beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addCrmParts(client, tenant));
}, 60_000);

const newJob = () =>
  asMigratorIn(tenant.id, (client) => addImportJob(client, tenant, parts.member));

/** Run `steps` in order as their roles, each committed, and return each outcome. */
async function run(job: string, steps: readonly [LoginRole, string][]): Promise<string[]> {
  const results: string[] = [];
  for (const [role, set] of steps) {
    const { code } = await callAs(role, tenant, `UPDATE crm.import_job SET ${set} WHERE id = $1`, [
      job,
    ]);
    results.push(code ?? 'ok');
  }
  return results;
}

describe('crm.import_job', { timeout: 60_000 }, () => {
  it("links a new job's file", async () => {
    const job = await newJob();
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query(
        `SELECT f.linked_at IS NOT NULL AS linked, f.released_at IS NOT NULL AS released
           FROM crm.import_job j JOIN app.file f ON f.tenant_id = j.tenant_id AND f.id = j.file_id
          WHERE j.id = $1`,
        [job],
      ),
    );
    expect(rows[0]).toEqual({ linked: true, released: false });
  });

  it('refuses a file that is not clean, is erased, or was ever linked', async () => {
    const files = await asMigratorIn(tenant.id, async (client) => {
      const application = await addApplication(client, tenant);
      const add = (state?: 'pending' | 'infected') => addFile(client, tenant, parts.member, state);
      const set = (id: string, change: string, values: unknown[] = []) =>
        client.query(`UPDATE app.file SET ${change} WHERE id = $1`, [id, ...values]);
      const attach = (file: string) =>
        insertRow(client, 'grants.application_file', {
          tenant_id: tenant.id,
          application_id: application.id,
          file_id: file,
          field_id: `f_${file.slice(0, 8)}`,
          created_by: application.parts.member,
        });
      const [pending, infected, withheld, erased, linked, released] = [
        await add('pending'),
        await add('infected'),
        await add(),
        await add(),
        await add(),
        await add(),
      ];
      await set(withheld, "scan_state = 'withheld', storage_key = $2, scan_version = 2", [
        `withheld/${tenant.id}/${withheld}`,
      ]);
      await set(erased, 'erased_at = now()');
      await attach(linked);
      await client.query('DELETE FROM grants.application_file WHERE id = $1', [
        await attach(released),
      ]);
      return { pending, infected, withheld, erased, linked, released };
    });
    for (const [kind, file] of Object.entries(files)) {
      const job = importJobRow(tenant, file, parts.member);
      expect(await insertOutcome('app_api', tenant, 'crm.import_job', job), kind).toBe('55000');
    }
  });

  it('moves forward from queued to completed, with the times set by the database', async () => {
    const job = await newJob();
    expect(
      await run(job, [
        ['app_worker', "state = 'checking'"],
        ['app_worker', "state = 'ready', row_count = 3, valid_count = 2"],
        ['app_api', "state = 'importing', confirmed_by = '" + parts.member + "'"],
        ['app_api', "state = 'completed', created_count = 2"],
      ]),
    ).toEqual(['ok', 'ok', 'ok', 'ok']);
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query<{ confirmed_at: Date | null; completed_at: Date | null }>(
        'SELECT confirmed_at, completed_at FROM crm.import_job WHERE id = $1',
        [job],
      ),
    );
    expect(rows[0]?.confirmed_at).toBeInstanceOf(Date);
    expect(rows[0]?.completed_at).toBeInstanceOf(Date);
    expect(await run(job, [['app_api', 'created_count = 1']])).toEqual(['23514']);
  });

  it('refuses a skipped or backward step, and a failure without its code', async () => {
    const job = await newJob();
    expect(
      await run(job, [
        ['app_worker', "state = 'ready'"],
        ['app_worker', "state = 'failed'"],
        ['app_worker', "state = 'checking'"],
        ['app_worker', "state = 'queued'"],
        ['app_api', "state = 'importing', confirmed_by = '" + parts.member + "'"],
        ['app_worker', "state = 'failed', error_code = 'not_csv'"],
        ['app_worker', "state = 'checking', error_code = NULL"],
      ]),
    ).toEqual(['23514', '23514', 'ok', '23514', '23514', 'ok', '23514']);
  });

  it('fixes its inputs once it leaves queued, and keeps confirmed_at from callers', async () => {
    const job = await newJob();
    expect(await run(job, [['app_api', 'confirmed_at = now()']])).toEqual(['42501']);
    expect(await run(job, [['app_api', 'header_row = false']])).toEqual(['42501']);
    await run(job, [['app_worker', "state = 'checking'"]]);
    const code = await asMigratorIn(tenant.id, (client) =>
      outcome(client, 'UPDATE crm.import_job SET header_row = false WHERE id = $1', [job]),
    );
    expect(code).toBe('23514');
  });

  it('keeps the file it linked, even while queued', async () => {
    const [job, file] = await asMigratorIn(tenant.id, async (client) => [
      await addImportJob(client, tenant, parts.member),
      await addFile(client, tenant, parts.member),
    ]);
    const code = await asMigratorIn(tenant.id, (client) =>
      outcome(client, 'UPDATE crm.import_job SET file_id = $2 WHERE id = $1', [job, file]),
    );
    expect(code).toBe('23514');
  });
});

describe("a file's system and matching", { timeout: 60_000 }, () => {
  it('are fixed from the start, and belong to the tenant', async () => {
    const other = await createTestTenant();
    const theirs = await asMigratorIn(other.id, async (client) => {
      const { member } = await addCrmParts(client, other);
      return insertRow(client, 'app.import_source', {
        tenant_id: other.id,
        name: 'Theirs',
        created_by: member,
        updated_by: member,
      });
    });
    const file = await asMigratorIn(tenant.id, (client) => addFile(client, tenant, parts.member));
    const job = importJobRow(tenant, file, parts.member);
    expect(
      await insertOutcome('app_api', tenant, 'crm.import_job', { ...job, source_id: theirs }),
    ).toBe('23503');
    expect(
      await insertOutcome('app_api', tenant, 'crm.import_job', { ...job, dates: 'year_first' }),
    ).toBe('23514');
    const id = await newJob();
    expect(await run(id, [['app_api', "dates = 'month_first'"]])).toEqual(['42501']);
    const code = await asMigratorIn(tenant.id, (client) =>
      outcome(client, "UPDATE crm.import_job SET dates = 'month_first' WHERE id = $1", [id]),
    );
    expect(code).toBe('23514');
  });

  it('keep each reference once in each system', async () => {
    const source = (name: string) =>
      asMigratorIn(tenant.id, (client) =>
        insertRow(client, 'app.import_source', {
          tenant_id: tenant.id,
          name,
          created_by: parts.member,
          updated_by: parts.member,
        }),
      );
    const [first, second] = [await source('First system'), await source('Second system')];
    const row = (change: Record<string, unknown>) => ({
      ...referenceRow(tenant, parts.person, parts.member),
      system: 'other',
      external_id: 'SHARED-1',
      ...change,
    });
    const add = (change: Record<string, unknown>) =>
      insertOutcome('app_api', tenant, 'crm.external_reference', row(change));
    const keep = (change: Record<string, unknown>) =>
      asMigratorIn(tenant.id, (client) => insertRow(client, 'crm.external_reference', row(change)));
    await keep({});
    expect(await add({})).toBe('23505');
    expect(await add({ source_id: first })).toBe('ok');
    await keep({ source_id: first });
    expect(await add({ source_id: first })).toBe('23505');
    expect(await add({ source_id: second })).toBe('ok');
    expect(await add({ source_id: second, system: 'salesforce', external_id: 'SHARED-2' })).toBe(
      '23514',
    );
  });
});

describe('crm.import_row', { timeout: 60_000 }, () => {
  let job: string;
  beforeAll(async () => {
    job = await newJob();
  });

  it('holds listed field ids, errors without values, and no app role deletes it', async () => {
    const add = (change: Record<string, unknown>) =>
      insertOutcome('app_worker', tenant, 'crm.import_row', importRowRow(tenant, job, change));
    expect(await add({})).toBe('ok');
    expect(await add({ cells: JSON.stringify({ nickname: 'Ada' }) })).toBe('23514');
    expect(await add({ cells: JSON.stringify({ email: 7 }) })).toBe('23514');
    expect(await add({ errors: JSON.stringify([{ field: 'email', code: 'required' }]) })).toBe(
      'ok',
    );
    expect(
      await add({ errors: JSON.stringify([{ field: 'email', code: 'required', value: 'x' }]) }),
    ).toBe('23514');
    expect(await add({ errors: JSON.stringify([{ field: 'email', code: 'Bad value' }]) })).toBe(
      '23514',
    );
    expect(await add({ errors: JSON.stringify({ field: 'email' }) })).toBe('23514');
    expect(await add({ created_party_id: parts.person })).toBe('42501');
    for (const role of ['app_api', 'app_worker'] as const) {
      const code = await asRoleIn(role, tenant.id, (client) =>
        outcome(client, 'DELETE FROM crm.import_row WHERE job_id = $1', [job]),
      );
      expect(code, role).toBe('42501');
    }
  });

  it('sets the created record once, on confirm', async () => {
    const row = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'crm.import_row', importRowRow(tenant, job, { row_number: 3 })),
    );
    const set = async (party: string) =>
      (
        await callAs(
          'app_api',
          tenant,
          "UPDATE crm.import_row SET created_party_id = $1, outcome = 'added' WHERE id = $2",
          [party, row],
        )
      ).code ?? 'ok';
    expect(await set(parts.person)).toBe('ok');
    expect(await set(parts.organisation)).toBe('23514');
  });

  it('matches one record, keeps a digest of it and says what the file did', async () => {
    const add = (change: Record<string, unknown>) =>
      insertOutcome('app_worker', tenant, 'crm.import_row', importRowRow(tenant, job, change));
    const digest = 'a'.repeat(64);
    const matched = { matched_party_id: parts.person, compared: digest };
    expect(await add({ ...matched, changed_fields: ['phone', 'own.region'], row_number: 5 })).toBe(
      'ok',
    );
    expect(await add({ ...matched, duplicate_party_id: parts.person })).toBe('23514');
    expect(await add({ ...matched, compared: '020 7946 0001' })).toBe('23514');
    expect(await add({ ...matched, changed_fields: ['020 7946 0001'] })).toBe('23514');
    expect(await add({ changed_fields: ['phone'] })).toBe('23514');
    expect(await add({ compared: digest })).toBe('23514');
    expect(await add({ ...matched, outcome: 'changed' })).toBe('42501');

    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'crm.import_row', {
        ...importRowRow(tenant, job, { row_number: 5 }),
        ...matched,
      }),
    );
    const set = async (outcomes: string) =>
      (
        await callAs(
          'app_api',
          tenant,
          'UPDATE crm.import_row SET outcome = $1 WHERE job_id = $2 AND row_number = 5',
          [outcomes, job],
        )
      ).code ?? 'ok';
    expect(await set('added')).toBe('23514');
    expect(await set('replaced')).toBe('23514');
    expect(await set('changed')).toBe('ok');
  });
});
