// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0292: grants history from another system. Each tenant sees only
// its own imports, rows, legacy forms and historic payments. Only a
// historic application (route 'imported', on a legacy form version, with a
// source reference) is created past its draft, and only its decision keeps
// its own dates; a legacy form version is never edited; a loaded row never
// changes.

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  addMember,
  asRoleIn,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../tenants.ts';
import { addParts, applicationRow, type Parts } from './application-fixtures.ts';
import { addSubmission } from './decision-fixtures.ts';
import { programmeRow } from './fixtures.ts';

const legacy = { sections: [{ id: 's_history', title: 'History', fields: [] }] };

async function addImport(client: pg.ClientBase, tenant: TestTenant): Promise<string> {
  const member = await addMember(client, tenant, ['tenant_admin']);
  return insertRow(client, 'grants.history_import', {
    tenant_id: tenant.id,
    title: 'Earlier system',
    kind: 'payments',
    mapping: JSON.stringify({ kind: 'payments' }),
    row_count: 10,
    created_by: member,
    updated_by: member,
  });
}

async function addLegacyForm(client: pg.ClientBase, tenant: TestTenant, parts: Parts) {
  return insertRow(client, 'grants.form_version', {
    tenant_id: tenant.id,
    round_id: parts.round,
    version: 2,
    status: 'legacy',
    definition: JSON.stringify(legacy),
    created_by: parts.member,
    updated_by: parts.member,
  });
}

const imported = (tenant: TestTenant, parts: Parts, form: string, change = {}) =>
  applicationRow(tenant, parts, {
    form_version_id: form,
    status: 'submitted',
    submitted_at: '2019-04-03T12:00:00Z',
    stage_id: parts.stages[1],
    submission_route: 'imported',
    external_reference: 'OLD-1',
    answers: JSON.stringify({ f_h1: 'A new roof' }),
    ...change,
  });

describe('the history tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's imports from every other tenant", async () => {
    await expectCrossTenantDenial('grants.history_import', async (client, owner) => {
      const member = await addMember(client, owner, ['tenant_admin']);
      return {
        tenant_id: owner.id,
        title: 'Earlier system',
        kind: 'applications',
        programme_id: await insertRow(client, 'grants.programme', programmeRow(owner)),
        mapping: JSON.stringify({ kind: 'applications' }),
        row_count: 1,
        created_by: member,
        updated_by: member,
      };
    });
  });

  it("keeps each tenant's rows from every other tenant", async () => {
    await expectCrossTenantDenial('grants.history_row', async (client, owner) => ({
      tenant_id: owner.id,
      import_id: await addImport(client, owner),
      row_number: 1,
      reference: 'OLD-1',
      state: 'problem',
      problems: JSON.stringify([{ field: 'reference', code: 'taken' }]),
    }));
  });

  it("keeps each tenant's historic payments from every other tenant", async () => {
    await expectCrossTenantDenial('grants.history_payment', async (client, owner) => {
      const submission = await addSubmission(client, owner);
      return {
        tenant_id: owner.id,
        import_id: await addImport(client, owner),
        application_id: submission.application,
        reference: 'PAY-1',
        paid_on: '2019-07-01',
        amount_minor: 500_000,
        currency: 'GBP',
        created_by: submission.manager,
      };
    });
  });

  it("keeps each tenant's legacy forms from every other tenant", async () => {
    await expectCrossTenantDenial('grants.history_form', async (client, owner) => {
      const parts = await addParts(client, owner);
      return {
        tenant_id: owner.id,
        import_id: await addImport(client, owner),
        round_id: parts.round,
        form_version_id: await addLegacyForm(client, owner, parts),
      };
    });
  });

  it('creates a historic application as submitted, and nothing else past its draft', async () => {
    const tenant = await createTestTenant();
    const parts = await asMigratorIn(tenant.id, (client) => addParts(client, tenant));
    const form = await asMigratorIn(tenant.id, (client) => addLegacyForm(client, tenant, parts));
    const add = (
      row: Readonly<Record<string, unknown>>,
      then?: (client: pg.ClientBase, id: string) => Promise<unknown>,
    ) =>
      asRoleIn('app_api', tenant.id, async (client) => {
        const id = await insertRow(client, 'grants.application', row);
        await then?.(client, id);
        return id;
      });

    // As app_api: the historic application loads, with its decision on its own day.
    await add(imported(tenant, parts, form), (client, id) =>
      insertRow(client, 'grants.decision', {
        tenant_id: tenant.id,
        application_id: id,
        outcome: 'accepted',
        amount_minor: 1_250_000,
        currency: 'GBP',
        recorded_by: parts.member,
        recorded_at: '2019-06-01T12:00:00Z',
        released_by: parts.member,
        released_at: '2019-06-01T12:00:00Z',
        created_by: parts.member,
        updated_by: parts.member,
      }),
    );

    // Not past its draft unless imported, and not imported on a published form or without a reference.
    await expect(
      add(applicationRow(tenant, parts, { status: 'submitted', stage_id: parts.stages[0] })),
    ).rejects.toThrow(/starts as a draft/);
    await expect(
      add(applicationRow(tenant, parts, { answers: JSON.stringify({ f_title: 'x' }) })),
    ).rejects.toThrow(/starts as a draft/);
    await expect(
      add(imported(tenant, parts, parts.formVersion, { external_reference: 'OLD-2' })),
    ).rejects.toThrow(/legacy one/);
    await expect(add(imported(tenant, parts, form, { external_reference: null }))).rejects.toThrow(
      /application_imported/,
    );

    // Its route and reference never change.
    await expect(
      add(imported(tenant, parts, form), (client, id) =>
        client.query("UPDATE grants.application SET submission_route = 'portal' WHERE id = $1", [
          id,
        ]),
      ),
    ).rejects.toThrow(/never changes/);
    await expect(
      add(imported(tenant, parts, form), (client, id) =>
        client.query("UPDATE grants.application SET external_reference = 'X-9' WHERE id = $1", [
          id,
        ]),
      ),
    ).rejects.toThrow(/keeps its source reference/);
  });

  it('keeps its own dates only on a historic decision', async () => {
    const tenant = await createTestTenant();
    const submission = await asMigratorIn(tenant.id, (client) => addSubmission(client, tenant));
    await expect(
      asRoleIn('app_api', tenant.id, (client) =>
        insertRow(client, 'grants.decision', {
          tenant_id: tenant.id,
          application_id: submission.application,
          outcome: 'declined',
          recorded_by: submission.manager,
          recorded_at: '2019-06-01T12:00:00Z',
          created_by: submission.manager,
          updated_by: submission.manager,
        }),
      ),
    ).rejects.toThrow(/keeps its own dates/);
  });

  it('never edits a legacy form version, nor starts one published', async () => {
    const tenant = await createTestTenant();
    const parts = await asMigratorIn(tenant.id, (client) => addParts(client, tenant));
    const form = await asMigratorIn(tenant.id, (client) => addLegacyForm(client, tenant, parts));
    const { rowCount } = await asRoleIn('app_api', tenant.id, (client) =>
      client.query("UPDATE grants.form_version SET definition = '{}' WHERE id = $1", [form]),
    );
    expect(rowCount).toBe(0);
    await expect(
      asRoleIn('app_api', tenant.id, (client) =>
        insertRow(client, 'grants.form_version', {
          tenant_id: tenant.id,
          round_id: parts.round,
          version: 3,
          status: 'published',
          definition: JSON.stringify(legacy),
        }),
      ),
    ).rejects.toThrow(/form_version_published|permission denied/);
  });

  it('never changes a loaded row', async () => {
    const tenant = await createTestTenant();
    const row = await asMigratorIn(tenant.id, async (client) => {
      const submission = await addSubmission(client, tenant);
      const importId = await addImport(client, tenant);
      const payment = await insertRow(client, 'grants.history_payment', {
        tenant_id: tenant.id,
        import_id: importId,
        application_id: submission.application,
        reference: 'PAY-1',
        paid_on: '2019-07-01',
        amount_minor: 500_000,
        currency: 'GBP',
        created_by: submission.manager,
      });
      return insertRow(client, 'grants.history_row', {
        tenant_id: tenant.id,
        import_id: importId,
        row_number: 1,
        reference: 'PAY-1',
        state: 'loaded',
        payment_id: payment,
        loaded_at: '2026-12-15T00:00:00Z',
      });
    });
    await expect(
      asRoleIn('app_api', tenant.id, (client) =>
        client.query("UPDATE grants.history_row SET state = 'ready' WHERE id = $1", [row]),
      ),
    ).rejects.toThrow(/never changes/);
  });
});
