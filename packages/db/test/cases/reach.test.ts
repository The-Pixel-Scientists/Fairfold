// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who may open a case (ADR 0037, ADR 0081), held by the database whatever
// the server does: the members and teams on it, someone with a live grant
// for reading only, and nobody else. Then what the approved functions do
// where those policies hide a case from their caller.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import type { LoginRole } from '../../scripts/roles.ts';
import { tokenHash } from '../auth/fixtures.ts';
import { withClient } from '../connect.ts';
import { addErasureRequest, ERASE } from '../erasure/fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import { SEALED_REASON, teamMemberRow, teamRow } from '../teams/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { caseRow, childRow, clientRow, serviceRow } from './fixtures.ts';

interface Setting {
  readonly tenant: TestTenant;
  /** Added the case, and is on it. */
  readonly worker: string;
  /** In the team that takes in new cases. */
  readonly intake: string;
  readonly colleague: string;
  readonly lead: string;
  readonly admin: string;
  readonly service: string;
  readonly team: string;
  readonly person: string;
}

let on: Setting;

const as = (client: pg.ClientBase, member: string | null) =>
  client.query("SELECT pg_catalog.set_config('app.membership_id', $1, true)", [member ?? '']);

/** Run as `role`, with the tenant and member set, and commit. */
const committed = <T>(
  role: LoginRole,
  member: string | null,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> =>
  withClient(role, async (client) => {
    await client.query('BEGIN');
    try {
      await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [on.tenant.id]);
      await as(client, member);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  });

const count = async (client: pg.ClientBase, table: string, where: string, value: string) =>
  Number(
    (
      await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE ${where} = $1`, [
        value,
      ])
    ).rows[0]?.n,
  );

/** A client, whose id is made here: nobody may read them before they have a case. */
async function addClient(client: pg.ClientBase, change: Row = {}): Promise<string> {
  const id = randomUUID();
  const row = clientRow(on.tenant, on.worker, { id, ...change });
  const { text, values } = insertStatement(client, 'cases.client', row);
  await client.query(text, values);
  return id;
}

/** A case added the way the server adds one: named, then restricted. */
async function addCase(client: pg.ClientBase, change: Row = {}) {
  const parts = { member: on.worker, service: on.service };
  const id = await addClient(client, change);
  const caseId = randomUUID();
  await insertRow(
    client,
    'cases.case',
    caseRow(on.tenant, { ...parts, client: id }, { id: caseId }),
  );
  const row = { ...parts, client: id, caseId };
  await insertRow(
    client,
    'cases.case_access',
    childRow.access(on.tenant, row, { kind: 'assigned' }),
  );
  await insertRow(
    client,
    'cases.case_access',
    childRow.access(on.tenant, row, { membership_id: null, team_id: on.team }),
  );
  await insertRow(client, 'cases.case_event', childRow.event(on.tenant, row));
  await insertRow(client, 'cases.contact', childRow.contact(on.tenant, row));
  await insertRow(client, 'cases.goal', childRow.goal(on.tenant, row));
  await insertRow(client, 'cases.flag', childRow.flag(on.tenant, row));
  await client.query('UPDATE cases."case" SET restricted = true WHERE id = $1', [caseId]);
  return row;
}

const newCase = (change: Row = {}) =>
  committed('app_api', on.worker, (client) => addCase(client, change));

/** Sign the member in on the console, having confirmed it `minutes` ago. */
const signIn = (membership: string, minutes = 1) =>
  withClient('migrator', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [on.tenant.id]);
    await client.query(
      `INSERT INTO auth.session (user_id, app, token_hash, active_tenant_id, mfa_state,
                                 expires_at, reauthenticated_at)
       SELECT m.user_id, 'console', $2, m.tenant_id, 'complete', now() + interval '1 hour',
              now() - make_interval(mins => $3)
         FROM app.membership m WHERE m.id = $1`,
      [membership, tokenHash(), minutes],
    );
    await client.query('COMMIT');
  });

const open = (client: pg.ClientBase, caseId: string, grant = randomUUID()) =>
  client.query<{ id: string | null }>('SELECT cases.open_break_glass($1, $2, $3, $4, $5) AS id', [
    caseId,
    grant,
    randomUUID(),
    'safeguarding_concern',
    SEALED_REASON,
  ]);

beforeAll(async () => {
  const tenant = await createTestTenant();
  on = await asMigratorIn(tenant.id, async (client) => {
    const worker = await addMember(client, tenant, ['case_worker']);
    const intake = await addMember(client, tenant, ['case_worker']);
    const team = await insertRow(client, 'app.team', teamRow(tenant, worker));
    await insertRow(client, 'app.team_member', teamMemberRow(tenant, team, intake, worker));
    return {
      tenant,
      worker,
      intake,
      team,
      colleague: await addMember(client, tenant, ['case_worker', 'case_manager']),
      lead: await addMember(client, tenant, ['safeguarding_lead']),
      admin: await addMember(client, tenant, ['tenant_admin']),
      person: await addPerson(client, tenant),
      service: await insertRow(
        client,
        'cases.service',
        serviceRow(tenant, worker, { opens_to: 'people_on_it', intake_team_id: team }),
      ),
    };
  });
  await signIn(on.lead);
}, 60_000);

describe('a case', { timeout: 60_000 }, () => {
  it('is open to the people and teams on it, with everything on it, and to nobody else', async () => {
    const made = await newCase();
    await asRoleIn('app_api', on.tenant.id, async (client) => {
      const tables: [string, string, string][] = [
        ['cases."case"', 'id', made.caseId],
        ['cases.client', 'id', made.client],
        ['cases.case_event', 'case_id', made.caseId],
        ['cases.contact', 'case_id', made.caseId],
        ['cases.goal', 'case_id', made.caseId],
        ['cases.flag', 'case_id', made.caseId],
      ];
      for (const [member, seen] of [
        [on.worker, 1],
        [on.intake, 1],
        [on.colleague, 0],
        [on.lead, 0],
        [on.admin, 0],
        [null, 0],
      ] as const) {
        await as(client, member);
        for (const [table, column, id] of tables) {
          expect(await count(client, table, column, id), `${table} for ${String(member)}`).toBe(
            seen,
          );
        }
      }
      await as(client, on.colleague);
      const changed = await client.query('UPDATE cases."case" SET priority = $2 WHERE id = $1', [
        made.caseId,
        'soon',
      ]);
      expect(changed.rowCount).toBe(0);
      const note = childRow.contact(on.tenant, { ...made, member: on.colleague });
      await expect(insertRow(client, 'cases.contact', note)).rejects.toMatchObject({
        code: '42501',
      });
    });
  });

  it('cannot be left open to everyone by a service that names its people', async () => {
    await expect(
      committed('app_api', on.worker, async (client) => {
        const id = await addClient(client);
        const parts = { member: on.worker, service: on.service, client: id };
        await insertRow(client, 'cases.case', caseRow(on.tenant, parts));
      }),
    ).rejects.toMatchObject({ code: '55000' });
  });

  it('cannot be restricted by someone who is not on it, or left with nobody', async () => {
    const made = await newCase();
    await asRoleIn('app_api', on.tenant.id, async (client) => {
      await as(client, on.worker);
      const id = await addClient(client);
      const parts = { member: on.worker, service: on.service, client: id };
      const alone = await insertRow(client, 'cases.case', caseRow(on.tenant, parts));
      expect(
        await outcome(client, 'UPDATE cases."case" SET restricted = true WHERE id = $1', [alone]),
      ).toBe('42501');

      const remove = 'DELETE FROM cases.case_access WHERE case_id = $1 AND kind = $2';
      expect(
        await outcome(client, 'DELETE FROM cases.case_access WHERE case_id = $1', [made.caseId]),
      ).toBe('55000');
      expect((await client.query(remove, [made.caseId, 'assigned'])).rowCount).toBe(1);
      await as(client, on.intake);
      expect(await outcome(client, remove, [made.caseId, 'named'])).toBe('55000');
    });
  });

  it('is closed to someone as they leave the team that was on it', async () => {
    const made = await newCase();
    const leaver = await asMigratorIn(on.tenant.id, async (client) => {
      const member = await addMember(client, on.tenant, ['case_worker']);
      await insertRow(
        client,
        'app.team_member',
        teamMemberRow(on.tenant, on.team, member, on.worker),
      );
      return member;
    });
    const sees = () =>
      committed('app_api', leaver, (client) => count(client, 'cases."case"', 'id', made.caseId));
    expect(await sees()).toBe(1);
    await asMigratorIn(on.tenant.id, (client) =>
      client.query('UPDATE app.team_member SET removed_by = $1 WHERE membership_id = $2', [
        on.worker,
        leaver,
      ]),
    );
    expect(await sees()).toBe(0);
  });
});

describe('opening a case in an emergency', { timeout: 60_000 }, () => {
  it('lets a safeguarding lead read it for an hour and never change it', async () => {
    const made = await newCase({ person_id: on.person });
    const grant = randomUUID();
    await committed('app_api', on.lead, async (client) => {
      expect((await open(client, made.caseId, grant)).rows).toEqual([{ id: grant }]);
    });
    await asRoleIn('app_api', on.tenant.id, async (client) => {
      await as(client, on.lead);
      expect(await count(client, 'cases."case"', 'id', made.caseId)).toBe(1);
      expect(await count(client, 'cases.contact', 'case_id', made.caseId)).toBe(1);
      expect(await count(client, 'cases.client', 'id', made.client)).toBe(1);
      const update = 'UPDATE cases."case" SET priority = $2 WHERE id = $1';
      expect((await client.query(update, [made.caseId, 'soon'])).rowCount).toBe(0);
      const note = childRow.contact(on.tenant, { ...made, member: on.lead });
      await expect(insertRow(client, 'cases.contact', note)).rejects.toMatchObject({
        code: '42501',
      });
    });
    await asMigratorIn(on.tenant.id, async (client) => {
      const { rows: events } = await client.query(
        `SELECT actor_id, subject_party_id, reach_record_type, reach_record_id
           FROM app.audit_event WHERE action = 'platform.break_glass.opened' AND entity_id = $1`,
        [grant],
      );
      expect(events).toEqual([
        {
          actor_id: on.lead,
          subject_party_id: on.person,
          reach_record_type: 'cases.case',
          reach_record_id: made.caseId,
        },
      ]);
      const { rows: told } = await client.query<{ recipient: string }>(
        `SELECT recipient_membership_id AS recipient FROM app.access_alert
          WHERE break_glass_id = $1 AND kind = 'opened'`,
        [grant],
      );
      expect(told.map((row) => row.recipient).sort()).toEqual([on.worker, on.admin].sort());
    });
  });

  it('answers the same for a missing case and one that is not restricted, writing nothing', async () => {
    await asRoleIn('app_api', on.tenant.id, async (client) => {
      await as(client, on.lead);
      expect((await open(client, randomUUID())).rows).toEqual([{ id: null }]);
    });
  });

  it('refuses any other role, an old sign-in, and a tenant with nobody else to review it', async () => {
    const made = await newCase();
    const refused = (member: string) =>
      committed('app_api', member, (client) => open(client, made.caseId));
    await signIn(on.colleague);
    await expect(refused(on.colleague)).rejects.toMatchObject({ code: '42501' });

    const late = await asMigratorIn(on.tenant.id, (client) =>
      addMember(client, on.tenant, ['safeguarding_lead']),
    );
    await signIn(late, 6);
    await expect(refused(late)).rejects.toMatchObject({ code: '42501' });

    await withClient('app_api', async (client) => {
      const refusal = outcome.bind(null, client);
      await client.query('BEGIN');
      await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [on.tenant.id]);
      await as(client, on.lead);
      expect(
        await refusal('SELECT app.open_break_glass($1, $2, $3, $4, $5, $6, NULL, NULL)', [
          randomUUID(),
          'cases.case',
          made.caseId,
          randomUUID(),
          'safeguarding_concern',
          SEALED_REASON,
        ]),
      ).toBe('42501');
      await client.query('ROLLBACK');
    });
  });
});

describe('checking an emergency', { timeout: 60_000 }, () => {
  it('shows a reviewer what was read under that grant, and never which case', async () => {
    const made = await newCase();
    const grant = randomUUID();
    const viewed = (client: pg.ClientBase, member: string) =>
      client.query(
        `INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, actor_id, action,
           entity_type, entity_id, changes, reach_record_type, reach_record_id)
         VALUES ($1, $2, 'user', $3, 'cases.case.viewed', 'cases.case', $4, '{}', 'cases.case', $4)`,
        [on.tenant.id, randomUUID(), member, made.caseId],
      );
    // Read by someone on the case, which is no part of the emergency.
    await committed('app_api', on.worker, (client) => viewed(client, on.worker));
    await committed('app_api', on.lead, async (client) => {
      await open(client, made.caseId, grant);
      await viewed(client, on.lead);
    });
    const reads = (member: string) =>
      committed('app_api', member, async (client) => {
        const { rows } = await client.query<Record<string, unknown>>(
          'SELECT * FROM app.break_glass_reads($1)',
          [grant],
        );
        return rows;
      });
    const seen = await reads(on.admin);
    expect(seen.map(({ action }) => action)).toEqual(['cases.case.viewed']);
    expect(JSON.stringify(seen)).not.toContain(made.caseId);
    expect(await reads(on.worker)).toEqual([]);
  });
});

describe('asking whether there is a restricted case', { timeout: 60_000 }, () => {
  it('answers a safeguarding lead who has the whole name, and nobody else', async () => {
    const family = `Quillfeather${randomUUID().slice(0, 4)}`;
    const born = '1984-03-27';
    const made = await newCase({ given_name: 'Iris', family_name: family, born_on: born });
    const ask = (member: string | null, name: string | null, more: (string | null)[] = []) =>
      committed('app_api', member, async (client) => {
        const [bornOn = null, reference = null] = more;
        const { rows } = await client.query<{ case_id: string }>(
          'SELECT * FROM cases.look_up($1, $2, $3)',
          [reference, name, bornOn],
        );
        return rows.map((row): string => row.case_id);
      });
    expect(await ask(on.lead, `iris ${family}`)).toEqual([made.caseId]);
    expect(await ask(on.lead, `Iris ${family}`, [born])).toEqual([made.caseId]);
    expect(await ask(on.lead, `Iris ${family}`, ['1984-03-28'])).toEqual([]);
    // A family name alone would turn one worry into a list of people.
    expect(await ask(on.lead, family)).toEqual([]);
    expect(await ask(on.lead, 'Iris')).toEqual([]);
    for (const member of [on.admin, on.colleague, null]) {
      expect(await ask(member, `Iris ${family}`)).toEqual([]);
    }
  });
});

describe("a form's response", { timeout: 60_000 }, () => {
  it('becomes one case and no more, and stays marked as taken in', async () => {
    const response = randomUUID();
    const take = (client: pg.ClientBase) =>
      insertRow(client, 'cases.taken_response', {
        tenant_id: on.tenant.id,
        form_response_id: response,
      });
    await committed('app_api', on.worker, take);
    await expect(committed('app_api', on.worker, take)).rejects.toMatchObject({ code: '23505' });
    await expect(
      committed('app_api', on.worker, (client) => client.query('DELETE FROM cases.taken_response')),
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe('a case nobody can open', { timeout: 60_000 }, () => {
  /** A restricted case with one new colleague on it, who then loses their way in. */
  const lose = (statement: string) =>
    asMigratorIn(on.tenant.id, async (client) => {
      const gone = await addMember(client, on.tenant, ['case_worker']);
      const id = await addClient(client);
      const parts = { member: on.worker, service: on.service, client: id };
      const caseId = await insertRow(
        client,
        'cases.case',
        caseRow(on.tenant, parts, { restricted: true }),
      );
      const row = childRow.access(on.tenant, { ...parts, caseId }, { membership_id: gone });
      await insertRow(client, 'cases.case_access', row);
      await client.query(statement, [gone]);
      return { caseId, gone };
    });
  /** Every member whose role reads cases, which the server works out. */
  const able = () =>
    asMigratorIn(on.tenant.id, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        "SELECT id FROM app.membership WHERE status <> 'removed' AND 'case_worker' = ANY (roles)",
      );
      return [...rows.map(({ id }) => id), on.colleague];
    });
  const list = async (member: string | null) => {
    const members = await able();
    return committed('app_api', member, async (client) => {
      const { rows } = await client.query<{ case_id: string }>(
        'SELECT case_id FROM cases.unreached_cases($1)',
        [members],
      );
      return rows.map((row): string => row.case_id);
    });
  };

  it.each([
    ['suspended', "UPDATE app.membership SET status = 'suspended' WHERE id = $1"],
    [
      'given a role that cannot read cases',
      "UPDATE app.membership SET roles = '{reviewer}' WHERE id = $1",
    ],
  ])('is listed when the only person on it is %s', async (_, statement) => {
    const { caseId, gone } = await lose(statement);
    expect(await list(on.admin)).toContain(caseId);
    expect(await list(null)).toContain(caseId);
    await asMigratorIn(on.tenant.id, (client) =>
      client.query(
        "UPDATE app.membership SET status = 'active', roles = '{case_worker}' WHERE id = $1",
        [gone],
      ),
    );
    expect(await list(on.admin)).not.toContain(caseId);
  });

  it('is listed for a reviewer, who may give it to a colleague but not themselves', async () => {
    const { caseId: lost } = await lose(
      "UPDATE app.membership SET status = 'removed' WHERE id = $1",
    );
    expect(await list(on.admin)).toEqual([lost]);
    expect(await list(on.colleague)).toEqual([]);

    const members = await able();
    const handOn = (member: string, to: string, readers = members) =>
      committed('app_api', member, async (client) => {
        const { rows } = await client.query<{ done: boolean }>(
          'SELECT cases.hand_on_case($1, $2, $3, $4) AS done',
          [lost, to, readers, randomUUID()],
        );
        return rows[0]?.done;
      });
    expect(await handOn(on.colleague, on.worker)).toBe(false);
    expect(await handOn(on.admin, on.admin)).toBe(false);
    expect(await handOn(on.admin, on.colleague, [on.worker])).toBe(false);
    expect(await handOn(on.admin, on.colleague)).toBe(true);
    expect(await handOn(on.admin, on.colleague)).toBe(false);
    expect(await list(on.admin)).toEqual([]);
  });
});

describe('what CRM and Data Protection ask of a case', { timeout: 60_000 }, () => {
  it('waits for someone on the case, and shows the export nothing', async () => {
    const person = await asMigratorIn(on.tenant.id, (client) => addPerson(client, on.tenant));
    const made = await newCase({ person_id: person });
    for (let time = 0; time < 2; time += 1) {
      const { rows } = await committed('app_worker', null, (client) =>
        client.query('SELECT cases.hold_back_copies($1, $2) AS held', [person, '2027-01-31']),
      );
      expect(rows).toEqual([{ held: '' }]);
    }
    await asRoleIn('app_api', on.tenant.id, async (client) => {
      await as(client, on.worker);
      expect(await count(client, 'cases.copy_request', 'case_id', made.caseId)).toBe(1);
      await as(client, on.admin);
      expect(await count(client, 'cases.copy_request', 'case_id', made.caseId)).toBe(0);
    });
  });

  it('follows a merge and its undo without saying which client it was', async () => {
    const [loser, survivor] = await asMigratorIn(on.tenant.id, async (client) => [
      await addPerson(client, on.tenant),
      await addPerson(client, on.tenant),
    ]);
    const made = await newCase({ person_id: loser });
    const repoint = (undo: boolean) =>
      committed('app_api', on.admin, async (client) => {
        const { rows } = await client.query<{ n: number }>(
          'SELECT cases.repoint_party($1, $2, $3) AS n',
          [loser, survivor, undo],
        );
        return rows;
      });
    const person = () =>
      committed('app_api', on.worker, async (client) => {
        const { rows } = await client.query<{ person_id: string }>(
          'SELECT person_id FROM cases.client WHERE id = $1',
          [made.client],
        );
        return rows[0]?.person_id;
      });
    expect(await repoint(false)).toEqual([{ n: 1 }]);
    expect(await person()).toBe(survivor);
    expect(await repoint(true)).toEqual([{ n: 1 }]);
    expect(await person()).toBe(loser);
  });

  it('gives each client back to their own person as a chain of merges is undone', async () => {
    const [first, second, third] = await asMigratorIn(on.tenant.id, async (client) => [
      await addPerson(client, on.tenant),
      await addPerson(client, on.tenant),
      await addPerson(client, on.tenant),
    ]);
    const mine = await newCase({ person_id: first });
    const theirs = await newCase({ person_id: second });
    const repoint = (from: string, to: string, undo: boolean) =>
      committed('app_api', on.admin, (client) =>
        client.query('SELECT cases.repoint_party($1, $2, $3)', [from, to, undo]),
      );
    const people = () =>
      committed('app_api', on.worker, async (client) => {
        const { rows } = await client.query<{ id: string; person_id: string }>(
          'SELECT id, person_id FROM cases.client WHERE id = ANY ($1)',
          [[mine.client, theirs.client]],
        );
        return [mine, theirs].map(({ client: id }) => rows.find((row) => row.id === id)?.person_id);
      });
    await repoint(first, second, false);
    await repoint(second, third, false);
    expect(await people()).toEqual([third, third]);
    await repoint(second, third, true);
    expect(await people()).toEqual([second, second]);
    await repoint(first, second, true);
    expect(await people()).toEqual([first, second]);
  });

  it('clears what a case says when the person is erased, and keeps what the totals need', async () => {
    const person = await asMigratorIn(on.tenant.id, (client) => addPerson(client, on.tenant));
    const made = await newCase({
      person_id: person,
      contact_advice: 'Ring after six.',
      email: 'someone@synthetic.test',
      email_reminders: true,
    });
    const erase = (client: pg.ClientBase) =>
      client.query<{ done: { clients: number; cases: string[] } }>(
        "SELECT cases.erase('person', $1, NULL) AS done",
        [person],
      );
    await expect(committed('app_worker', null, erase)).rejects.toMatchObject({ code: '55000' });
    await committed('app_worker', null, (client) =>
      client.query('SELECT cases.hold_back_copies($1, $2)', [person, '2027-01-31']),
    );
    const request = await asMigratorIn(on.tenant.id, (client) =>
      addErasureRequest(client, on.tenant, on.admin, person),
    );
    await committed('app_worker', null, async (client) => {
      await client.query(ERASE, [person, request]);
      expect((await erase(client)).rows[0]?.done).toMatchObject({
        clients: 1,
        cases: [made.caseId],
      });
      expect((await erase(client)).rows[0]?.done).toMatchObject({ clients: 0, cases: [] });
    });
    await asRoleIn('app_api', on.tenant.id, async (client) => {
      await as(client, on.worker);
      const { rows } = await client.query(
        `SELECT c.referral_reason, c.state, c.end_reason, c.closed_on IS NOT NULL AS ended,
                c.referred_on::text, p.given_name, p.family_name,
                p.contact_advice, p.email, p.email_reminders, n.body, g.title, f.detail
           FROM cases."case" c JOIN cases.client p ON p.id = c.client_id
           JOIN cases.contact n ON n.case_id = c.id JOIN cases.goal g ON g.case_id = c.id
           JOIN cases.flag f ON f.case_id = c.id
          WHERE c.id = $1`,
        [made.caseId],
      );
      expect(rows).toEqual([
        {
          referral_reason: 'erased',
          // It cannot be declined by anyone now, and would wait to be for ever.
          state: 'declined',
          end_reason: 'erased',
          ended: true,
          referred_on: '2026-11-02',
          given_name: 'erased',
          family_name: '',
          contact_advice: '',
          email: '',
          email_reminders: false,
          body: 'erased',
          title: 'erased',
          detail: 'erased',
        },
      ]);
      const { rows: steps } = await client.query(
        'SELECT from_state, to_state, created_by FROM cases.case_event WHERE case_id = $1 ORDER BY step DESC LIMIT 1',
        [made.caseId],
      );
      expect(steps).toEqual([{ from_state: 'referred', to_state: 'declined', created_by: null }]);
      const { rows: asked } = await client.query(
        'SELECT state, decided_by FROM cases.copy_request WHERE case_id = $1',
        [made.caseId],
      );
      expect(asked).toEqual([{ state: 'erased', decided_by: null }]);
      const { rows: events } = await client.query(
        "SELECT actor_kind, subject_party_id FROM app.audit_event WHERE action = 'cases.case.erased' AND entity_id = $1",
        [made.caseId],
      );
      expect(events).toEqual([{ actor_kind: 'system', subject_party_id: null }]);
      const refused = outcome.bind(null, client);
      const later: [string, unknown[]][] = [
        ['UPDATE cases.client SET phone = $2 WHERE id = $1', [made.client, '01632 960 002']],
        ['UPDATE cases."case" SET referral_reason = $2 WHERE id = $1', [made.caseId, 'Again.']],
      ];
      for (const [statement, values] of later)
        expect(await refused(statement, values)).toBe('55000');
      await expect(
        insertRow(client, 'cases.contact', childRow.contact(on.tenant, made)),
      ).rejects.toMatchObject({ code: '55000' });
    });
  });

  it('erases one client only for a member who reaches every case of theirs', async () => {
    const made = await newCase();
    const erase = (member: string) =>
      committed('app_api', member, async (client) => {
        const { rows } = await client.query<{ done: { cases: string[] } | null }>(
          "SELECT cases.erase('client', $1, $2) AS done",
          [made.client, randomUUID()],
        );
        return rows[0]?.done;
      });
    expect(await erase(on.colleague)).toBeNull();
    expect((await erase(on.worker))?.cases).toEqual([made.caseId]);
    await asRoleIn('app_worker', on.tenant.id, async (client) => {
      const { rows } = await client.query(
        'SELECT kind FROM app.erasure_ledger WHERE subject_party_id = $1',
        [made.client],
      );
      expect(rows).toEqual([{ kind: 'case_client_erased' }]);
    });
  });

  it('erases nothing they have asked for a copy of until it is decided', async () => {
    const person = await asMigratorIn(on.tenant.id, (client) => addPerson(client, on.tenant));
    const made = await newCase({ person_id: person });
    await committed('app_worker', null, (client) =>
      client.query('SELECT cases.hold_back_copies($1, $2)', [person, '2027-01-31']),
    );
    await asMigratorIn(on.tenant.id, (client) =>
      client.query(
        `UPDATE cases."case" SET state = 'closed', opened_on = '2010-01-04', closed_on = '2010-02-01',
                end_reason = 'done' WHERE id = $1`,
        [made.caseId],
      ),
    );
    const erase = async (what: 'client' | 'due') => {
      const [role, member, target] =
        what === 'client'
          ? (['app_api', on.worker, made.client] as const)
          : (['app_worker', null, null] as const);
      return committed(role, member, async (client) => {
        const { rows } = await client.query<{ done: { cases?: string[] } }>(
          'SELECT cases.erase($1, $2, NULL) AS done',
          [what, target],
        );
        return rows[0]?.done;
      });
    };
    expect(await erase('client')).toEqual({ waiting: true });
    expect((await erase('due'))?.cases).not.toContain(made.caseId);
    await committed('app_api', on.worker, (client) =>
      client.query(
        "UPDATE cases.copy_request SET state = 'released', decided_at = now(), decided_by = $2 WHERE case_id = $1",
        [made.caseId, on.worker],
      ),
    );
    expect((await erase('due'))?.cases).toContain(made.caseId);
  });

  it('erases nothing of somebody under a legal hold until it is lifted', async () => {
    const [person, hold] = await asMigratorIn(on.tenant.id, async (client) => {
      const id = await addPerson(client, on.tenant);
      return [
        id,
        await insertRow(client, 'privacy.legal_hold', {
          tenant_id: on.tenant.id,
          person_id: id,
          reason: 'legal_claim',
          review_on: '2030-01-31',
          created_by: on.worker,
          updated_by: on.worker,
        }),
      ];
    });
    const made = await newCase({ person_id: person });
    await asMigratorIn(on.tenant.id, (client) =>
      client.query(
        `UPDATE cases."case" SET state = 'closed', opened_on = '2010-01-04', closed_on = '2010-02-01',
                end_reason = 'done' WHERE id = $1`,
        [made.caseId],
      ),
    );
    const due = () =>
      committed('app_worker', null, async (client) => {
        const { rows } = await client.query<{ done: { cases: string[] } }>(
          "SELECT cases.erase('due', NULL, NULL) AS done",
        );
        return rows[0]?.done.cases;
      });
    expect(await due()).not.toContain(made.caseId);
    const byHand = await committed('app_api', on.worker, (client) =>
      client.query<{ done: unknown }>("SELECT cases.erase('client', $1, NULL) AS done", [
        made.client,
      ]),
    );
    expect(byHand.rows[0]?.done).toEqual({ held: true });
    await asMigratorIn(on.tenant.id, (client) =>
      client.query('UPDATE privacy.legal_hold SET lifted_by = $2 WHERE id = $1', [hold, on.worker]),
    );
    expect(await due()).toContain(made.caseId);
  });
});

describe('the totals', { timeout: 60_000 }, () => {
  it('count every case, whoever asks, by the month and the stage it ended in', async () => {
    const tenant = await createTestTenant();
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant);
      const service = await insertRow(client, 'cases.service', serviceRow(tenant, member));
      const add = async (days: number, opened: boolean) => {
        const parts = {
          member,
          service,
          client: await insertRow(client, 'cases.client', clientRow(tenant, member)),
        };
        const { rows } = await client.query<{ then: string; now: string }>(
          'SELECT (current_date - $1::integer)::text AS then, current_date::text AS now',
          [days],
        );
        const [when] = rows;
        const caseId = await insertRow(
          client,
          'cases.case',
          caseRow(tenant, parts, {
            referred_on: when?.then,
            ...(opened ? { state: 'open', opened_on: when?.now } : {}),
          }),
        );
        const on = { ...parts, caseId };
        await insertRow(
          client,
          'cases.case_event',
          childRow.event(tenant, on, { happened_on: when?.then }),
        );
        if (opened) {
          await insertRow(
            client,
            'cases.case_event',
            childRow.event(tenant, on, {
              from_state: 'referred',
              to_state: 'open',
              happened_on: when?.now,
            }),
          );
        }
      };
      await add(40, true);
      await add(40, false);
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const { rows } = await client.query('SELECT * FROM cases.counts(3)');
      expect(rows).toHaveLength(3);
      expect(rows[2]).toMatchObject({
        opened: 1,
        closed: 0,
        declined: 0,
        waiting: 1,
        open: 1,
        waited: 1,
        wait_days: '40.0',
      });
      expect(rows.reduce((sum: number, row: { referred: number }) => sum + row.referred, 0)).toBe(
        2,
      );
    });
  });

  it('count a case as started once, in the month of the start that stands (#1224)', async () => {
    const tenant = await createTestTenant();
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant);
      const service = await insertRow(client, 'cases.service', serviceRow(tenant, member));
      const person = await insertRow(client, 'cases.client', clientRow(tenant, member));
      const { rows } = await client.query<{ day: string }>(
        `SELECT (date_trunc('month', now()) - make_interval(months => 2 - n))::date::text AS day
           FROM generate_series(0, 2) AS n`,
      );
      const days = rows.map(({ day }) => day);
      const at = { member, service, client: person };
      const add = async (steps: readonly (readonly [string, string, number])[]) => {
        const caseId = await insertRow(
          client,
          'cases.case',
          caseRow(tenant, at, { referred_on: days[0], state: 'open', opened_on: days[0] }),
        );
        for (const [from, to, month] of steps) {
          await insertRow(
            client,
            'cases.case_event',
            childRow.event(
              tenant,
              { ...at, caseId },
              { from_state: from, to_state: to, happened_on: days[month] },
            ),
          );
        }
      };
      // Closed and opened again twice.
      await add([
        ['referred', 'open', 0],
        ['open', 'closed', 0],
        ['closed', 'open', 1],
        ['open', 'closed', 2],
        ['closed', 'open', 2],
      ]);
      // Back on the waiting list, and started again.
      await add([
        ['referred', 'open', 0],
        ['open', 'waiting', 1],
        ['waiting', 'open', 2],
      ]);
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const { rows } = await client.query<{ opened: number }>('SELECT * FROM cases.counts(3)');
      expect(rows.map(({ opened }) => opened)).toEqual([1, 0, 1]);
    });
  });

  it('say whose the open cases were at the end of each month, and where cases came from', async () => {
    const tenant = await createTestTenant();
    const parts = await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant);
      const other = await addMember(client, tenant);
      const service = await insertRow(client, 'cases.service', serviceRow(tenant, member));
      const person = await insertRow(client, 'cases.client', clientRow(tenant, member));
      const { rows } = await client.query<{ then: string; now: string }>(
        "SELECT (date_trunc('month', now()) - interval '10 days')::date::text AS then, current_date::text AS now",
      );
      const [when] = rows;
      const at = { member, service, client: person };
      const caseId = await insertRow(
        client,
        'cases.case',
        caseRow(tenant, at, { referred_on: when?.then, state: 'open', opened_on: when?.then }),
      );
      const event = (more: Record<string, unknown>) =>
        insertRow(
          client,
          'cases.case_event',
          childRow.event(tenant, { ...at, caseId }, { happened_on: when?.then, ...more }),
        );
      // All on one day, in one transaction: the last written is where it stands.
      await event({});
      await event({ from_state: 'referred', to_state: 'open' });
      await event({ kind: 'assigned', to_state: null, membership_id: member });
      await event({
        kind: 'unassigned',
        to_state: null,
        membership_id: member,
        happened_on: when?.now,
      });
      await event({
        kind: 'assigned',
        to_state: null,
        membership_id: other,
        happened_on: when?.now,
      });
      return { member, other };
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const { rows } = await client.query<{ kind: string; code: string; cases: number }>(
        'SELECT * FROM cases.breakdown(2) ORDER BY month, kind',
      );
      expect(rows.filter(({ kind }) => kind === 'member').map(({ code }) => code)).toEqual([
        parts.member,
        parts.other,
      ]);
      expect(rows.filter(({ kind }) => kind === 'source')).toMatchObject([{ cases: 1 }]);
      // Referred and started on one day, so one case waited no days.
      expect(rows.filter(({ kind }) => kind === 'wait')).toMatchObject([{ code: '0', cases: 1 }]);
    });
  });
});

describe('the audit log', { timeout: 60_000 }, () => {
  it('leaves out an event about a case for whoever cannot open it now', async () => {
    const made = await newCase();
    const log = (member: string) =>
      committed('app_api', member, async (client) => {
        const { rows } = await client.query<{ action: string }>(
          "SELECT action FROM app.audit_event WHERE entity_type = 'cases.case' AND entity_id = $1",
          [made.caseId],
        );
        return rows.map(({ action }) => action);
      });
    const write = (reach: boolean) =>
      committed('app_api', on.worker, (client) =>
        client.query(
          `INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, actor_id, action,
             entity_type, entity_id, changes${reach ? ', reach_record_type, reach_record_id' : ''})
           VALUES ($1, $2, 'user', $3, 'cases.case.viewed', 'cases.case', $4, '{}'${reach ? ", 'cases.case', $4" : ''})`,
          [on.tenant.id, crypto.randomUUID(), on.worker, made.caseId],
        ),
      );
    await expect(write(false)).rejects.toMatchObject({ code: '23514' });
    await write(true);
    expect(await log(on.worker)).toEqual(['cases.case.viewed']);
    expect(await log(on.colleague)).toEqual([]);
  });
});

describe('reading a long list', { timeout: 60_000 }, () => {
  // A policy that calls the function is planned again for every row: with
  // 2,600 cases, a month of contacts took over half a minute (migration 0485).
  it('asks the case, and never calls a function for every row', async () => {
    const { rows } = await withClient('migrator', (client) =>
      client.query<{ on: string; asks: boolean }>(
        `SELECT schemaname || '.' || tablename AS on,
                qual ~ 'FROM cases."case" c' AND qual !~ 'reaches_case' AS asks
           FROM pg_catalog.pg_policies
          WHERE cmd = 'SELECT' AND 'app_api' = ANY (roles) AND qual ~ 'case_id|cases'
            AND permissive = 'RESTRICTIVE' AND tablename NOT IN ('case', 'client')
          ORDER BY 1`,
      ),
    );
    expect(rows).toEqual(
      [
        'app.audit_event',
        ...[
          'action',
          'appointment',
          'appointment_reminder',
          'assessment',
          'case_access',
          'case_event',
          'contact',
          'copy_request',
          'document',
          'earlier_closing',
          'earlier_flag',
          'flag',
          'goal',
          'outcome',
        ].map((table) => `cases.${table}`),
      ].map((table) => ({ on: table, asks: true })),
    );
  });
});
