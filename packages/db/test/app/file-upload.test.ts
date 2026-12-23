// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.file_upload and app.file_upload_part (migration 0430): isolation, that
// an upload is finished once and refused once, and that only app_worker can
// say a file sent in parts is clean.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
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

const MEBIBYTE = 1024 * 1024;

/** A pending file of 40 MiB, and the row for its upload in five parts. */
async function uploadRow(client: pg.ClientBase, owner: TestTenant): Promise<Row> {
  const member = await addMember(client, owner);
  const id = await insertRow(client, 'app.file', {
    tenant_id: owner.id,
    name: 'Site survey.pdf',
    content_type: 'application/pdf',
    size_bytes: 40 * MEBIBYTE,
    created_by: member,
  });
  return {
    tenant_id: owner.id,
    id,
    created_by: member,
    target: 'a question on an application',
    storage_upload_id: randomUUID(),
    part_bytes: 8 * MEBIBYTE,
    parts: 5,
  };
}

async function addUpload(client: pg.ClientBase, owner: TestTenant): Promise<string> {
  return insertRow(client, 'app.file_upload', await uploadRow(client, owner));
}

let tenant: TestTenant;
beforeAll(async () => {
  tenant = await createTestTenant();
}, 30_000);

describe('uploads sent in parts', () => {
  it('never lets one tenant reach another tenant’s uploads', async () => {
    await expectCrossTenantDenial('app.file_upload', uploadRow);
  }, 30_000);

  it('never lets one tenant reach another tenant’s parts', async () => {
    await expectCrossTenantDenial('app.file_upload_part', async (client, owner) => ({
      tenant_id: owner.id,
      file_id: await addUpload(client, owner),
      part: 1,
    }));
  }, 30_000);

  it('finishes an upload once, and refuses it once', async () => {
    const id = await asMigratorIn(tenant.id, (client) => addUpload(client, tenant));
    await asRoleIn('app_api', tenant.id, async (client) => {
      const finish = 'UPDATE app.file_upload SET finished_at = $2 WHERE id = $1';
      const refuse = 'UPDATE app.file_upload SET refusal = $2 WHERE id = $1';
      await client.query(finish, [id, new Date()]);
      expect(await outcome(client, finish, [id, null])).toBe('55000');
      await client.query(refuse, [id, 'infected']);
      expect(await outcome(client, refuse, [id, null])).toBe('55000');
    });
  });

  it('lets the API give up on a file sent in parts, and never pass it', async () => {
    const id = await asMigratorIn(tenant.id, (client) => addUpload(client, tenant));
    const judge = `UPDATE app.file SET scan_state = $2, sha256 = $3, storage_key = $4 WHERE id = $1`;
    await asRoleIn('app_api', tenant.id, async (client) => {
      const clean = [id, 'clean', Buffer.alloc(32, 1), `clean/${tenant.id}/${id}`];
      expect(await outcome(client, judge, clean)).toBe('55000');
      expect(await outcome(client, judge, [id, 'error', null, null])).toBe('ok');
    });
  });
});
