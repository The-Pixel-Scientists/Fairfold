// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0289: linked documents and historic files. Each tenant sees and
// changes only its own hosts, links, imports and files; a link names exactly
// one record, an address must be https, and a historic file's state matches
// what it holds.

import { describe, expect, it } from 'vitest';

import { addOrganisation } from '../party/fixtures.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../tenants.ts';
import type pg from 'pg';
import { programmeRow } from './fixtures.ts';

async function addImport(client: pg.ClientBase, tenant: TestTenant): Promise<string> {
  return insertRow(client, 'grants.historic_import', {
    tenant_id: tenant.id,
    title: 'Earlier system',
    match_on: 'organisation',
    created_by: await addMember(client, tenant, ['programme_manager']),
  });
}

describe('the document tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's hosts from every other tenant", async () => {
    await expectCrossTenantDenial('grants.document_host', async (client, owner) => ({
      tenant_id: owner.id,
      host: 'files.example.org',
      created_by: await addMember(client, owner, ['tenant_admin']),
    }));
  });

  it("keeps each tenant's links from every other tenant", async () => {
    await expectCrossTenantDenial('grants.document_link', async (client, owner) => ({
      tenant_id: owner.id,
      programme_id: await insertRow(client, 'grants.programme', programmeRow(owner)),
      url: 'https://files.example.org/a',
      host: 'files.example.org',
      label: 'Board paper',
      created_by: await addMember(client, owner, ['programme_manager']),
    }));
  });

  it("keeps each tenant's imports from every other tenant", async () => {
    await expectCrossTenantDenial('grants.historic_import', async (client, owner) => ({
      tenant_id: owner.id,
      title: 'Earlier system',
      match_on: 'application',
      created_by: await addMember(client, owner, ['programme_manager']),
    }));
  });

  it("keeps each tenant's historic files from every other tenant", async () => {
    await expectCrossTenantDenial('grants.historic_file', async (client, owner) => ({
      tenant_id: owner.id,
      import_id: await addImport(client, owner),
      row_number: 1,
      file_name: 'report.pdf',
      reference: 'GB-CHC-1',
      organisation_id: await addOrganisation(client, owner),
      state: 'waiting',
    }));
  });

  it('refuses a link that is not https or names two records', async () => {
    const tenant = await createTestTenant();
    const attempt = (change: Record<string, unknown>) =>
      asMigratorIn(tenant.id, async (client) => {
        const member = await addMember(client, tenant, ['programme_manager']);
        const programme = await insertRow(client, 'grants.programme', programmeRow(tenant));
        await insertRow(client, 'grants.document_link', {
          tenant_id: tenant.id,
          programme_id: programme,
          url: 'https://files.example.org/a',
          host: 'files.example.org',
          label: 'Board paper',
          created_by: member,
          ...change,
        });
      });
    await expect(attempt({ url: 'http://files.example.org/a' })).rejects.toThrow(
      /document_link_url/,
    );
    await expect(
      attempt({ organisation_id: '00000000-0000-4000-8000-000000000001' }),
    ).rejects.toThrow(/document_link_one_record/);
  });

  it('refuses a stored state without a file, and a matched row in the unmatched state', async () => {
    const tenant = await createTestTenant();
    const attempt = (change: Record<string, unknown>) =>
      asMigratorIn(tenant.id, async (client) => {
        await insertRow(client, 'grants.historic_file', {
          tenant_id: tenant.id,
          import_id: await addImport(client, tenant),
          row_number: 1,
          file_name: 'report.pdf',
          reference: 'GB-CHC-1',
          organisation_id: await addOrganisation(client, tenant),
          state: 'waiting',
          ...change,
        });
      });
    await expect(attempt({ state: 'stored' })).rejects.toThrow(/historic_file_stored/);
    await expect(attempt({ state: 'unmatched' })).rejects.toThrow(/historic_file_matched/);
  });
});
