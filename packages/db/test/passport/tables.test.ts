// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the passport tables themselves refuse (migrations 0420 and 0421): an
// answered share and a funder's copy never change, a name goes only for
// somebody erased, only the organisation's own answer closes a request, and
// the worker writes nothing but a reminder's outcome and what an erasure
// takes away.

import { beforeAll, describe, expect, it } from 'vitest';

import { addPerson } from '../party/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addCleanFile,
  addReceivedParts,
  addShareParts,
  codeHash,
  profilePersonRow,
  profileRow,
  receivedPersonRow,
  shareDocumentRow,
  sharePersonRow,
  versionRow,
  type ReceivedParts,
  type ShareParts,
} from './fixtures.ts';

const STAYS = '55000';
const CHECK = '23514';
const DENIED = '42501';
const TAKEN = '23505';

let tenant: TestTenant;
let parts: ShareParts;
let held: ReceivedParts;
let entry: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    parts = await addShareParts(client, tenant);
    held = await addReceivedParts(client, tenant);
    entry = await insertRow(
      client,
      'passport.received_person',
      receivedPersonRow(tenant, held.received),
    );
  });
}, 60_000);

const as = (role: 'app_api' | 'app_worker', text: string, values: readonly unknown[] = []) =>
  asRoleIn(role, tenant.id, (client) => outcome(client, text, values));

const insert = (table: string, row: Row) =>
  asRoleIn('app_api', tenant.id, (client) => {
    const { text, values } = insertStatement(client, table, row);
    return outcome(client, text, values);
  });

describe('a profile', () => {
  it('is one for each organisation, with one main contact and one open place a person', async () => {
    expect(await insert('passport.profile', profileRow(tenant, parts.member))).toBe(TAKEN);
    await asRoleIn('app_api', tenant.id, async (client) => {
      const add = (person: string, change: Row) => {
        const row = profilePersonRow(tenant, parts.member, person, change);
        const { text, values } = insertStatement(client, 'passport.profile_person', row);
        return { text, values };
      };
      const first = add(parts.person, { is_main_contact: true });
      await client.query(first.text, first.values);
      const again = add(parts.person, {});
      expect(await outcome(client, again.text, again.values)).toBe(TAKEN);
      const past = add(parts.person, { ended_on: '2025-01-01' });
      expect(await outcome(client, past.text, past.values)).toBe('ok');
    });
  });

  it('links a file once, and only a clean one', async () => {
    const file = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.file', {
        tenant_id: tenant.id,
        name: 'Synthetic.pdf',
        content_type: 'application/pdf',
        size_bytes: 1,
        created_by: parts.member,
      }),
    );
    const row = (id: string) => versionRow(tenant, parts.member, parts.document, id, { number: 2 });
    expect(await insert('passport.document_version', row(file))).toBe(STAYS);
    const clean = await asMigratorIn(tenant.id, (client) =>
      addCleanFile(client, tenant, parts.member),
    );
    expect(await insert('passport.document_version', row(clean))).toBe('ok');
  });
});

describe('a share', () => {
  it('sends only what was asked for, and is approved with its content or refused without', async () => {
    const set = (assignments: string) =>
      as('app_api', `UPDATE passport.share SET ${assignments} WHERE id = $1`, [parts.share]);
    expect(await set(`sections = ARRAY['bank']`)).toBe(CHECK);
    expect(await set(`status = 'approved', decided_by = updated_by`)).toBe(CHECK);
    expect(await set(`status = 'refused'`)).toBe(CHECK);
    expect(await set(`status = 'refused', decided_by = updated_by`)).toBe('ok');
    expect(await set(`status = 'approved', shared_content = '{}', decided_by = updated_by`)).toBe(
      'ok',
    );
    expect(await set(`closes_on = '2100-01-01'`)).toBe(DENIED);
  });

  it('changes no more once it is answered', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const add = async (table: string, row: Row) => {
        const { text, values } = insertStatement(client, table, row);
        return outcome(client, text, values);
      };
      const document = shareDocumentRow(tenant, parts.share, parts.document);
      const chosen = insertStatement(client, 'passport.share_document', document);
      await client.query(chosen.text, chosen.values);
      const person = sharePersonRow(tenant, parts.share, parts.person);
      const listed = insertStatement(client, 'passport.share_person', person);
      await client.query(listed.text, listed.values);
      await client.query(
        `UPDATE passport.share SET status = 'approved', shared_content = '{}', decided_by = updated_by
          WHERE id = $1`,
        [parts.share],
      );
      const id = [parts.share];
      const refused = [
        `UPDATE passport.share SET status = 'waiting', shared_content = NULL, decided_by = NULL WHERE id = $1`,
        `UPDATE passport.share SET sections = ARRAY['details'] WHERE id = $1`,
        `UPDATE passport.share_document SET not_held = true, document_id = NULL WHERE share_id = $1`,
      ];
      for (const text of refused) expect(await outcome(client, text, id), text).toBe(STAYS);
      expect(await add('passport.share_document', { ...document, position: 1 })).toBe(STAYS);
      expect(await add('passport.share_person', { ...person, position: 1 })).toBe(STAYS);
      const denied = [
        `UPDATE passport.share_person SET name = NULL WHERE share_id = $1`,
        `UPDATE passport.share_document SET delivered_at = now() WHERE share_id = $1`,
        `DELETE FROM passport.share WHERE id = $1`,
      ];
      for (const text of denied) expect(await outcome(client, text, id), text).toBe(DENIED);
    });
  });
});

describe("a funder's side", () => {
  it('cannot write a copy, change one, or read whose workspace it came from', async () => {
    const id = [held.received];
    for (const text of [
      `UPDATE passport.received_profile SET shared_content = '{}' WHERE id = $1`,
      `UPDATE passport.received_person SET role = 'Chair' WHERE received_id = $1`,
      `UPDATE passport.received_person SET name = NULL WHERE received_id = $1`,
      `INSERT INTO passport.received_person (tenant_id, received_id) VALUES (app.current_tenant_id(), $1)`,
      `SELECT source_tenant_id FROM passport.received_profile WHERE id = $1`,
      `SELECT source_document_id FROM passport.received_document WHERE received_id = $1`,
    ]) {
      expect(await as('app_api', text, id), text).toBe(DENIED);
    }
    const person = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    const match = 'UPDATE passport.received_person SET person_id = $2 WHERE id = $1';
    expect(await as('app_api', match, [entry, person])).toBe('ok');
  });

  it('can cancel a request and never answer one, and keeps a code only while it is unopened', async () => {
    const set = (assignments: string, ...values: unknown[]) =>
      as('app_api', `UPDATE passport.profile_request SET ${assignments} WHERE id = $1`, [
        held.request,
        ...values,
      ]);
    expect(await set(`status = 'cancelled'`)).toBe('ok');
    expect(await set(`token_hash = $2, token_expires_at = now()`, codeHash())).toBe('ok');
    expect(await set(`token_hash = $2`, codeHash())).toBe(CHECK);
    expect(
      await set(`status = 'cancelled', token_hash = $2, token_expires_at = now()`, codeHash()),
    ).toBe(CHECK);
    expect(await set(`status = 'refused'`)).toBe(DENIED);
    expect(await set(`opened_at = now()`)).toBe(DENIED);
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = [held.request];
      await client.query(
        `UPDATE passport.profile_request SET status = 'cancelled' WHERE id = $1`,
        id,
      );
      const again = `UPDATE passport.profile_request SET status = 'open' WHERE id = $1`;
      expect(await outcome(client, again, id)).toBe(STAYS);
    });
  });
});

describe('the worker', () => {
  it('clears a name only for a person this tenant has erased, and writes no other column', async () => {
    const clear = 'UPDATE passport.received_person SET name = NULL WHERE id = $1';
    expect(await as('app_worker', clear, [entry])).toBe(STAYS);
    expect(
      await as('app_worker', `UPDATE passport.received_person SET name = 'Else' WHERE id = $1`, [
        entry,
      ]),
    ).toBe(STAYS);
    // A copy loses its contact details only when the organisation is erased.
    expect(
      await as(
        'app_worker',
        `UPDATE passport.received_profile SET shared_content = '{"contact": null}' WHERE id = $1`,
        [held.received],
      ),
    ).toBe(STAYS);
    expect(
      await as(
        'app_worker',
        `UPDATE passport.profile_request SET status = 'refused' WHERE id = $1`,
        [held.request],
      ),
    ).toBe(DENIED);
    for (const text of [
      `UPDATE passport.received_person SET role = 'Chair' WHERE id = $1`,
      `UPDATE passport.share SET reason = 'x' WHERE id = $1`,
      `UPDATE passport.profile SET name = 'x' WHERE id = $1`,
    ]) {
      expect(await as('app_worker', text, [entry]), text).toBe(DENIED);
    }
  });
});
