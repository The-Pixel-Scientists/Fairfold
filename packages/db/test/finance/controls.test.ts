// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The controls the database keeps on bank details and payment runs
// (migrations 0143 and 0144, ADR 0043): who may enter, verify, approve and
// release, the cooling-off period, and the separation of duties between
// those who change a payee's bank details and those who approve paying it.

import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMember, attempt, committedAs } from '../app/workflow-fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertStatement,
  type TestTenant,
} from '../tenants.ts';
import {
  addApprovedVersion,
  addPayee,
  addRequest,
  addRun,
  addStaff,
  addWorkflows,
  approve,
  ask,
  BANK_DETAILS,
  proposeVersion,
  RELEASE,
  requestRow,
  sealed,
  submitRun,
  verify,
  versionRow,
  type Member,
  type Workflows,
} from './fixtures.ts';

const VERSION = 'finance.bank_account_version';

let tenant: TestTenant;
let workflows: Workflows;
/** Enters bank details. */
let clerk: Member;
/** Approve bank details. */
let checkerA: Member;
let checkerB: Member;
/** Makes runs. */
let maker: Member;
/** Approves runs, and has approved no bank details. */
let signer: Member;
let releaser: Member;

beforeAll(async () => {
  tenant = await createTestTenant();
  [clerk, checkerA, checkerB, maker, signer, releaser] = await Promise.all([
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
  ]);
  workflows = await addWorkflows(tenant, clerk);
}, 60_000);

const as = <T>(member: Member, work: Parameters<typeof asMember<T>>[2]) =>
  asMember(tenant.id, member, work);

const read = async <T extends object>(table: string, id: string): Promise<T> =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<T>(`SELECT * FROM ${table} WHERE id = $1`, [id]);
    if (!rows[0]) throw new Error(`No row ${id} in ${table}.`);
    return rows[0];
  });

describe('finance.add_working_days', () => {
  it.each([
    // Monday plus three working days is Thursday.
    ['2027-03-01T10:00:00Z', 3, '2027-03-04T10:00:00.000Z'],
    // Thursday plus three skips the weekend to Tuesday.
    ['2027-03-04T16:30:00Z', 3, '2027-03-09T16:30:00.000Z'],
    // Saturday plus three is Wednesday.
    ['2027-03-06T09:00:00Z', 3, '2027-03-10T09:00:00.000Z'],
    ['2027-03-05T23:59:00Z', 0, '2027-03-05T23:59:00.000Z'],
  ])('%s plus %i', async (start, days, expected) => {
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query<{ at: Date }>('SELECT finance.add_working_days($1, $2) AS at', [start, days]),
    );
    expect(rows[0]?.at.toISOString()).toBe(expected);
  });
});

describe('finance.add_working_days and the days off a funder records (#1144)', () => {
  it('passes them as it passes a weekend, in the time zone the funder is in', async () => {
    const shut = await createTestTenant();
    await asMigratorIn(shut.id, (client) =>
      client.query(
        "UPDATE app.tenant SET days_off = '{2027-01-01}', timezone = 'Pacific/Auckland' WHERE id = $1",
        [shut.id],
      ),
    );
    const clerkThere = await addStaff(shut);
    const end = (start: string) =>
      asMember(shut.id, clerkThere, async (client) => {
        const { rows } = await client.query<{ at: Date }>(
          'SELECT finance.add_working_days($1, 3) AS at',
          [start],
        );
        return rows[0]?.at.toISOString();
      });
    // Thursday 31 December, with Friday 1 January off, runs on to Wednesday.
    expect(await end('2026-12-30T22:00:00Z')).toBe('2027-01-05T22:00:00.000Z');
    // An hour after midnight on Thursday in Auckland is still Wednesday in UTC.
    expect(await end('2026-12-30T12:00:00Z')).toBe('2027-01-05T12:00:00.000Z');
  });
});

describe('entering bank details', () => {
  it('needs the session member, signed in again in the last 5 minutes', async () => {
    const payee = await addPayee(tenant);
    const stale = await addStaff(tenant, { reauthenticated: '6 minutes' });
    const insert = (member: Member, by: Member) =>
      as(member, (client) => {
        const { text, values } = insertStatement(client, VERSION, versionRow(tenant, payee, by));
        return attempt(client, text, values);
      });
    expect(await insert(clerk, clerk)).toBe('ok');
    expect(await insert(clerk, checkerA)).toBe('42501 finance_actor');
    expect(await insert(stale, stale)).toBe('42501 finance_step_up');
  });

  it('keeps one change waiting for a payee at a time, and never changes the details', async () => {
    const payee = await addPayee(tenant);
    const { version } = await proposeVersion(tenant, workflows, clerk, payee);
    await as(clerk, async (client) => {
      const again = insertStatement(client, VERSION, versionRow(tenant, payee, clerk));
      expect(await attempt(client, again.text, again.values)).toBe(
        '23505 bank_account_version_one_proposed',
      );
      // app_api may write only the account number, and only to delete the details.
      expect(
        await attempt(client, `UPDATE ${VERSION} SET account_number = $2 WHERE id = $1`, [
          version,
          randomBytes(40),
        ]),
      ).toBe('23514 bank_account_version_fixed');
      expect(
        await attempt(client, `UPDATE ${VERSION} SET account_number = NULL WHERE id = $1`, [
          version,
        ]),
      ).toBe('23514 bank_account_version_details_kept');
      expect(
        await attempt(client, `UPDATE ${VERSION} SET account_last4 = '0000' WHERE id = $1`, [
          version,
        ]),
      ).toBe('42501');
    });
  });

  it('holds what each kind of account needs, and a name check for UK accounts alone', async () => {
    const payee = await addPayee(tenant);
    const iban = { kind: 'iban', country: 'DE', sort_code: null, bic: 'COBADEFFXXX' };
    const abroad = { kind: 'international', country: 'US', sort_code: null, bic: 'CHASUS33' };
    await as(clerk, async (client) => {
      const tries: [Record<string, unknown>, string][] = [
        [{ ...iban, sort_code: sealed() }, '23514 bank_account_version_details'],
        [{ ...iban, bank_code: sealed(), bic: null }, '23514 bank_account_version_details'],
        [{ ...abroad, bic: null }, '23514 bank_account_version_details'],
        [{ ...abroad, bic: 'NOT A BIC' }, '23514 bank_account_version_bic_check'],
        [{ ...abroad, country: 'usa' }, '23514 bank_account_version_country_check'],
        [{ kind: 'uk', country: 'FR' }, '23514 bank_account_version_details'],
        [{ kind: 'uk', bic: 'COBADEFF' }, '23514 bank_account_version_details'],
        [{ ...abroad, kind: 'elsewhere' }, '23514 bank_account_version_kind_check'],
      ];
      for (const [change, refused] of tries) {
        const row = insertStatement(client, VERSION, versionRow(tenant, payee, clerk, change));
        expect(await attempt(client, row.text, row.values)).toBe(refused);
      }
    });
    const { version } = await proposeVersion(tenant, workflows, clerk, payee, {
      ...abroad,
      bank_code: sealed(),
      account_last4: '89AB',
    });
    await as(clerk, async (client) => {
      expect(
        await attempt(client, `UPDATE ${VERSION} SET cop_result = 'match' WHERE id = $1`, [
          version,
        ]),
      ).toBe('23514 bank_account_version_cop_uk');
    });
    const stored = await read<{ kind: string; bic: string; country: string }>(VERSION, version);
    expect(stored).toMatchObject({ kind: 'international', bic: 'CHASUS33', country: 'US' });
  });

  it('takes its approval request only from whoever entered the details', async () => {
    const payee = await addPayee(tenant);
    const version = await committedAs(tenant.id, clerk, async (client) => {
      const { text, values } = insertStatement(client, VERSION, versionRow(tenant, payee, clerk));
      const { rows } = await client.query<{ id: string }>(`${text} RETURNING id`, values);
      return rows[0]?.id ?? '';
    });
    await as(checkerA, async (client) => {
      const request = await ask(client, tenant, workflows.bankDetails, BANK_DETAILS.step, checkerA);
      const link = insertStatement(client, 'finance.bank_account_version_approval', {
        tenant_id: tenant.id,
        version_id: version,
        approval_request_id: request,
      });
      expect(await attempt(client, link.text, link.values)).toBe(
        '23514 bank_account_version_approval_requester',
      );
    });
  });
});

describe('approving bank details', () => {
  it('needs the request approved and a verification from each approver', async () => {
    const payee = await addPayee(tenant);
    const { version, request } = await proposeVersion(tenant, workflows, clerk, payee);
    const approveVersion = (member: Member) =>
      as(member, (client) =>
        attempt(client, `UPDATE ${VERSION} SET status = 'approved' WHERE id = $1`, [version]),
      );
    expect(await approveVersion(checkerA)).toBe('23514 bank_account_version_approval_needed');

    // Whoever entered the details verifies nothing.
    await as(clerk, async (client) => {
      const own = insertStatement(client, 'finance.bank_account_verification', {
        tenant_id: tenant.id,
        version_id: version,
        verified_by: clerk.id,
        method: 'in_person',
      });
      expect(await attempt(client, own.text, own.values)).toBe(
        '23514 bank_account_verification_open',
      );
    });

    await verify(tenant, version, checkerA);
    await approve(tenant, request, checkerA);
    await approve(tenant, request, checkerB, true);
    // The request is approved, but checkerB recorded no verification.
    expect(await approveVersion(checkerB)).toBe('23514 bank_account_version_verification_needed');

    await verify(tenant, version, checkerB).catch(() => undefined);
    // A verification is of a waiting version, so one after the decision still counts here.
    expect(await approveVersion(checkerB)).toBe('ok');
  });

  it('starts a cooling-off period of three working days, in which the version can be stopped', async () => {
    const { payee, version } = await addApprovedVersion(
      tenant,
      workflows,
      clerk,
      [checkerA, checkerB],
      { coolingOff: true },
    );
    const row = await read<{ approved_at: Date; active_from: Date; status: string }>(
      VERSION,
      version,
    );
    expect(row.status).toBe('approved');
    const days = (row.active_from.getTime() - row.approved_at.getTime()) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(3);
    expect(days).toBeLessThanOrEqual(5);

    const active = (client: Parameters<Parameters<typeof as>[1]>[0]) =>
      client.query<{ id: string | null; payable: boolean }>(
        `SELECT finance.active_bank_account_version($1) AS id, finance.payee_payable($1) AS payable`,
        [payee],
      );
    await as(maker, async (client) => {
      expect((await active(client)).rows[0]).toEqual({ id: null, payable: false });
      expect(
        await attempt(
          client,
          `UPDATE ${VERSION} SET status = 'withdrawn', close_reason = 'suspected_fraud' WHERE id = $1`,
          [version],
        ),
      ).toBe('ok');
    });
  });

  it('leaves a payee with no details once those in use are stopped, whatever they replaced', async () => {
    const { payee } = await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB]);
    const { version: second } = await addApprovedVersion(
      tenant,
      workflows,
      clerk,
      [checkerA, checkerB],
      { payee },
    );
    const paidTo = () =>
      as(checkerA, async (client) => {
        const { rows } = await client.query<{ id: string | null; payable: boolean }>(
          `SELECT finance.active_bank_account_version($1) AS id, finance.payee_payable($1) AS payable`,
          [payee],
        );
        return rows[0];
      });
    expect(await paidTo()).toEqual({ id: second, payable: true });
    await committedAs(tenant.id, checkerA, (client) =>
      client.query(
        `UPDATE ${VERSION} SET status = 'withdrawn', close_reason = 'suspected_fraud' WHERE id = $1`,
        [second],
      ),
    );
    expect(await paidTo()).toEqual({ id: null, payable: false });

    // Rolling 0393 back would pay the account they replaced, so it refuses, whoever's they are.
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0393_finance_stop_details_in_use', 'down.sql'),
      'utf8',
    );
    await asRoleIn('migrator', (await createTestTenant()).id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0393 cannot be rolled back while bank details were stopped in use',
      );
    });

    // New details, once approved and past their waiting period, are paid as usual.
    const { version: third } = await addApprovedVersion(
      tenant,
      workflows,
      clerk,
      [checkerA, checkerB],
      { payee },
    );
    expect(await paidTo()).toEqual({ id: third, payable: true });
  });
});

describe('payment runs', () => {
  it('take only waiting requests for a payee who can be paid now, and pin the active version', async () => {
    const ready = await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB]);
    const cooling = await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB], {
      coolingOff: true,
    });
    const requestReady = await addRequest(tenant, ready.payee, maker);
    const requestCooling = await addRequest(tenant, cooling.payee, maker);
    const run = await addRun(tenant, maker, [requestReady]);

    const item = await asMigratorIn(tenant.id, (client) =>
      client.query(
        `SELECT bank_account_version_id, payee_party_id, amount_minor, currency, new_account
           FROM finance.payment_run_item WHERE run_id = $1`,
        [run],
      ),
    );
    expect(item.rows).toEqual([
      {
        bank_account_version_id: ready.version,
        payee_party_id: ready.payee,
        amount_minor: '250000',
        currency: 'GBP',
        new_account: true,
      },
    ]);

    await as(maker, async (client) => {
      const add = (request: string) => {
        const { text, values } = insertStatement(client, 'finance.payment_run_item', {
          tenant_id: tenant.id,
          run_id: run,
          request_id: request,
        });
        return attempt(client, text, values);
      };
      expect(await add(requestCooling)).toBe('23514 payment_run_item_payable');
      expect(await add(requestReady)).toBe('23505 payment_run_item_request_once');
    });
    // Only whoever made the run adds to it.
    await as(signer, async (client) => {
      const other = await addRequest(tenant, ready.payee, signer);
      const { text, values } = insertStatement(client, 'finance.payment_run_item', {
        tenant_id: tenant.id,
        run_id: run,
        request_id: other,
      });
      expect(await attempt(client, text, values)).toBe('23514 payment_run_item_draft');
    });
  });

  it('are released only once approved, by approvers apart from those who changed the bank details', async () => {
    const { payee } = await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB]);
    const hash = randomBytes(32);
    const release = (member: Member, run: string) =>
      as(member, (client) => attempt(client, RELEASE, [run, hash]));
    const runFor = async () => {
      const run = await addRun(tenant, maker, [await addRequest(tenant, payee, maker)]);
      return { run, request: await submitRun(tenant, workflows, maker, run) };
    };

    // Not yet approved.
    const first = await runFor();
    expect(await release(releaser, first.run)).toBe('23514 payment_run_approval_needed');

    // Approved by the two people who approved the bank details: not independent.
    await approve(tenant, first.request, checkerA);
    await approve(tenant, first.request, checkerB, true);
    expect(await release(releaser, first.run)).toBe('23514 payment_run_approvers_not_independent');
    await committedAs(tenant.id, maker, (client) =>
      client.query("UPDATE finance.payment_run SET status = 'cancelled' WHERE id = $1", [
        first.run,
      ]),
    );
    await committedAs(tenant.id, maker, (client) =>
      client.query('DELETE FROM finance.payment_run_item WHERE run_id = $1', [first.run]),
    );

    // Approved by whoever entered the bank details.
    const second = await runFor();
    await approve(tenant, second.request, clerk);
    await approve(tenant, second.request, signer, true);
    expect(await release(releaser, second.run)).toBe('23514 payment_run_approver_entered_details');

    // Approved by one who approved the details and one who did not.
    const third = await runFor();
    await approve(tenant, third.request, checkerA);
    await approve(tenant, third.request, signer, true);
    const stale = await addStaff(tenant, { reauthenticated: '6 minutes' });
    expect(await release(stale, third.run)).toBe('42501 finance_step_up');
    expect(
      await as(releaser, (client) =>
        attempt(
          client,
          "UPDATE finance.payment_run SET status = 'released', release_count = release_count + 1 WHERE id = $1",
          [third.run],
        ),
      ),
    ).toBe('23514 payment_run_file_hash');
    expect(await release(releaser, third.run)).toBe('ok');
  });

  it('refuse a release once the payee has a change to its bank details in cooling-off', async () => {
    const { payee } = await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB]);
    const run = await addRun(tenant, maker, [await addRequest(tenant, payee, maker)]);
    const request = await submitRun(tenant, workflows, maker, run);
    await approve(tenant, request, checkerA);
    await approve(tenant, request, signer, true);
    await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB], {
      payee,
      coolingOff: true,
    });
    expect(await as(releaser, (client) => attempt(client, RELEASE, [run, randomBytes(32)]))).toBe(
      '23514 payment_run_bank_details_changed',
    );
  });

  it('pay their requests on the date recorded, and a request is paid no other way', async () => {
    const { payee, version } = await addApprovedVersion(tenant, workflows, clerk, [
      checkerA,
      checkerB,
    ]);
    const asked = await addRequest(tenant, payee, maker);
    const loose = await addRequest(tenant, payee, maker);
    const run = await addRun(tenant, maker, [asked]);
    const request = await submitRun(tenant, workflows, maker, run);
    await approve(tenant, request, checkerA);
    await approve(tenant, request, signer, true);

    const pay = "UPDATE finance.payment_request SET status = 'paid' WHERE id = $1";
    await committedAs(tenant.id, releaser, async (client) => {
      expect(await attempt(client, pay, [asked])).toBe('23514 payment_request_paid_by_run');
      await client.query(RELEASE, [run, randomBytes(32)]);
      // Releasing again makes the file again, and counts it.
      await client.query(RELEASE, [run, randomBytes(32)]);
      expect(
        await attempt(
          client,
          "UPDATE finance.payment_run SET status = 'paid', paid_on = current_date + 30 WHERE id = $1",
          [run],
        ),
      ).toBe('23514 payment_run_paid_on');
      // Nor tomorrow, which on the last day of a year is next year (#1137).
      expect(
        await attempt(
          client,
          `UPDATE finance.payment_run SET status = 'paid',
                  paid_on = (now() AT TIME ZONE 'Europe/London')::date + 1 WHERE id = $1`,
          [run],
        ),
      ).toBe('23514 payment_run_paid_on');
      await client.query(
        "UPDATE finance.payment_run SET status = 'paid', paid_on = current_date WHERE id = $1",
        [run],
      );
      await client.query(pay, [asked]);
      expect(await attempt(client, pay, [loose])).toBe('23514 payment_request_paid_by_run');
      expect(
        await attempt(client, "UPDATE finance.payment_run SET status = 'cancelled' WHERE id = $1", [
          run,
        ]),
      ).toBe('23514 payment_run_final');
      expect(
        await attempt(client, 'DELETE FROM finance.payment_run_item WHERE run_id = $1', [run]),
      ).toBe('23514 payment_run_item_draft');
      // A version a run pays keeps its details, even once it could otherwise lose them.
      expect(
        await attempt(client, `UPDATE ${VERSION} SET account_number = NULL WHERE id = $1`, [
          version,
        ]),
      ).toBe('23514 bank_account_version_details_kept');
    });

    const paid = await read<{ status: string; release_count: number; paid_by: string }>(
      'finance.payment_run',
      run,
    );
    expect(paid).toMatchObject({ status: 'paid', release_count: 2, paid_by: releaser.id });
    const closed = await read<{ status: string; paid_on: Date }>('finance.payment_request', asked);
    expect(closed.status).toBe('paid');
    expect(closed.paid_on).not.toBeNull();
  });

  it('give their requests back when cancelled, and a request in a run cannot be cancelled', async () => {
    const { payee } = await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB]);
    const asked = await addRequest(tenant, payee, maker);
    const run = await addRun(tenant, maker, [asked]);
    const cancel = "UPDATE finance.payment_request SET status = 'cancelled' WHERE id = $1";
    await committedAs(tenant.id, maker, async (client) => {
      expect(await attempt(client, cancel, [asked])).toBe('23514 payment_request_in_run');
      await client.query("UPDATE finance.payment_run SET status = 'cancelled' WHERE id = $1", [
        run,
      ]);
      await client.query('DELETE FROM finance.payment_run_item WHERE run_id = $1', [run]);
      await client.query(cancel, [asked]);
    });
    // The source can be asked for again once its request is cancelled.
    const source = (await read<{ source_id: string }>('finance.payment_request', asked)).source_id;
    await as(maker, async (client) => {
      const again = insertStatement(
        client,
        'finance.payment_request',
        requestRow(tenant, payee, maker, { source_id: source }),
      );
      expect(await attempt(client, again.text, again.values, true)).toBe('ok');
      expect(await attempt(client, again.text, again.values)).toBe(
        '23505 payment_request_source_once',
      );
    });
  });
});
