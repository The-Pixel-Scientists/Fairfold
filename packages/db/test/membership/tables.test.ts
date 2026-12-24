// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership tables' own rules (migrations 0448 to 0451): one member
// each, terms that never overlap, money that is only ever added to, evidence
// that stands once it is checked, a directory nobody is in without asking,
// and erasing a member, which leaves nothing that is about them.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { addErasureRequest, callAs, erase, rowsOf } from '../erasure/fixtures.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addMemberParts,
  evidenceRow,
  insertOutcome,
  memberRow,
  paymentRow,
  rows,
  settingRow,
  type MemberParts,
} from './fixtures.ts';

const CHECK = '23514';
const UNIQUE = '23505';
const HELD = '23503';
const REFUSED = '42501';
const FINAL = '55000';
const ERASE = 'SELECT membership.erase_evidence($1) AS erased';

let tenant: TestTenant;
let parts: MemberParts;

beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addMemberParts(client, tenant));
}, 60_000);

const run = (role: 'app_api' | 'app_worker', text: string, values: unknown[] = []) =>
  asRoleIn(role, tenant.id, (client) => outcome(client, text, values));

const insert = (table: string, row: Row) => insertOutcome('app_api', tenant, table, row);

describe('a member', { timeout: 60_000 }, () => {
  it('is a person or an organisation, once, with a number nobody else has', async () => {
    const [own] = await rowsOf(tenant, 'membership.member', 'id', parts.member);
    expect(await insert('membership.member', memberRow(tenant, parts))).toBe(UNIQUE);
    const person = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    const another = (change: Row) =>
      insert('membership.member', memberRow(tenant, { ...parts, person }, change));
    expect(await another({})).toBe('ok');
    expect(await another({ number: own?.['number'] })).toBe(UNIQUE);
    expect(await another({ person_id: null })).toBe(CHECK);
    // Only an empty record goes, once a merge has moved what it held (0448).
    expect(
      await run('app_api', 'DELETE FROM membership.member WHERE id = $1', [parts.member]),
    ).toBe(HELD);
  });

  it('has terms that never overlap', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      await insertRow(client, 'membership.term', rows.term(tenant, parts));
      const term = async (starts_on: string, ends_on: string | null) => {
        await client.query('SAVEPOINT term');
        try {
          await insertRow(
            client,
            'membership.term',
            rows.term(tenant, parts, { starts_on, ends_on }),
          );
          return 'ok';
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT term');
          return (error as { code: string }).code;
        }
      };
      expect(await term('2026-12-31', '2027-12-30')).toBe('23P01');
      expect(await term('2025-01-01', null)).toBe('23P01');
      expect(await term('2027-01-01', '2027-12-31')).toBe('ok');
    });
  });
});

describe('money', { timeout: 60_000 }, () => {
  it('is added to and never changed, and a payment put right is a second entry', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const charge = await insertRow(client, 'membership.charge', rows.charge(tenant, parts));
      const payment = await insertRow(
        client,
        'membership.payment',
        paymentRow(tenant, parts, charge),
      );
      for (const text of [
        'UPDATE membership.payment SET amount_minor = 1 WHERE id = $1',
        'DELETE FROM membership.payment WHERE id = $1',
      ]) {
        expect(await outcome(client, text, [payment]), text).toBe(REFUSED);
      }
      const back = { kind: 'correction', amount_minor: -9600, corrects_id: payment };
      await insertRow(client, 'membership.payment', paymentRow(tenant, parts, charge, back));
      expect(await outcome(client, 'DELETE FROM membership.charge WHERE id = $1', [charge])).toBe(
        REFUSED,
      );
    });
    expect(
      await insert('membership.charge', rows.charge(tenant, parts, { amount_minor: -1 })),
    ).toBe(CHECK);
  });
});

describe('the directory', { timeout: 60_000 }, () => {
  const page = 'SELECT * FROM membership.directory_page($1, $2, NULL, NULL, NULL, 50, false)';
  const open = "SELECT * FROM membership.public_directory($1, '', NULL, NULL, NULL, 50)";

  it('shows only a member who asked to be in it, and to the public only when it is open', async () => {
    const own = await createTestTenant();
    const today = new Date().toISOString().slice(0, 10);
    const added = await asMigratorIn(own.id, async (client) => {
      const member = await addMemberParts(client, own);
      await insertRow(
        client,
        'membership.setting',
        settingRow(own, member.staff, { directory: 'members' }),
      );
      await insertRow(
        client,
        'membership.term',
        rows.term(own, member, { starts_on: today, ends_on: null }),
      );
      await insertRow(client, 'membership.directory_entry', rows.directory_entry(own, member));
      await client.query("UPDATE party.person SET given_name = 'Synthetic' WHERE id = $1", [
        member.person,
      ]);
      await client.query(
        `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by)
         VALUES ($1, 'membership', true, $2)
         ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = true`,
        [own.id, member.staff],
      );
      const { rows: found } = await client.query<{ slug: string }>(
        'SELECT slug FROM app.tenant WHERE id = $1',
        [own.id],
      );
      return { ...member, slug: found[0]?.slug ?? '' };
    });
    const members = (words = '') =>
      asRoleIn('app_api', own.id, async (client) => {
        const { rows: found } = await client.query<Row>(page, [own.id, words]);
        return found;
      });
    const anyone = () =>
      withClient('app_api', async (client) => {
        const { rows: found } = await client.query<Row>(open, [added.slug]);
        return found;
      });
    const set = (text: string) => asMigratorIn(own.id, (client) => client.query(text, [own.id]));

    expect(await members()).toEqual([]);
    await set(
      "UPDATE membership.directory_entry SET shown = true, about = 'Synthetic potter' WHERE tenant_id = $1",
    );
    expect(await members()).toHaveLength(1);
    expect(await members('potter')).toHaveLength(1);
    expect(await members('nobody by this name')).toEqual([]);
    expect(await anyone()).toEqual([]);

    await set("UPDATE membership.setting SET directory = 'anyone' WHERE tenant_id = $1");
    // They agreed to be read by other members, and nobody else has been let in by that.
    expect(await anyone()).toEqual([]);
    await set('UPDATE membership.directory_entry SET for_anyone = true WHERE tenant_id = $1');
    const [found] = await anyone();
    expect(found).toMatchObject({ about: 'Synthetic potter' });
    // Their address is theirs to show, and they have not.
    expect(JSON.stringify(found)).not.toContain('@');

    await set(
      "UPDATE membership.member SET status = 'left', ended_on = joined_on WHERE tenant_id = $1",
    );
    expect(await members()).toEqual([]);
    expect(await anyone()).toEqual([]);
  });
});

describe('erasing a member', { timeout: 60_000 }, () => {
  it('deletes their evidence, and only theirs, after which nothing is written about them', async () => {
    const add = (change: Row = {}) =>
      asMigratorIn(tenant.id, async (client) => {
        const own = await addMemberParts(client, tenant, change);
        const file = await addFile(client, tenant, own.staff);
        await insertRow(client, 'membership.evidence', evidenceRow(tenant, own, file));
        return { ...own, file };
      });
    const own = await add();
    const kept = await add();
    expect(await callAs('app_worker', tenant, ERASE, [own.member])).toEqual({ code: FINAL });

    const request = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, own.staff, own.person),
    );
    expect(await erase(tenant, own.person, request)).toHaveProperty('row');
    expect(await callAs('app_api', tenant, ERASE, [own.member])).toEqual({ code: REFUSED });
    expect(await callAs('app_worker', tenant, ERASE, [own.member])).toHaveProperty('row');
    expect(await rowsOf(tenant, 'membership.evidence', 'member_id', own.member)).toEqual([]);
    const [file] = await rowsOf(tenant, 'app.file', 'id', own.file);
    expect(file?.['released_at']).not.toBeNull();
    expect(await rowsOf(tenant, 'membership.evidence', 'member_id', kept.member)).toHaveLength(1);

    expect(
      await run('app_api', "UPDATE membership.member SET note = 'Synthetic' WHERE id = $1", [
        own.member,
      ]),
    ).toBe(FINAL);
    for (const table of ['activity', 'plan', 'application', 'directory_entry'] as const) {
      expect(await insert(`membership.${table}`, rows[table](tenant, own)), table).toBe(FINAL);
    }
  });
});
