// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every console and portal route, called by another funder's people against a
// funder's real records (ADR 0004, issue 406). The routes come from the
// running API and each request from the route's own contract, so a new route
// is walked without being listed. What a new route may need is a line in
// places.ts for a new kind of id in its path, a row in missing.ts where the
// demo has none, and an entry in by-hand.ts where its schema cannot say what
// it accepts. The first test names whichever is missing.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../../../../packages/db/test/connect.ts';
import { asMigratorIn } from '../../../../packages/db/test/tenants.ts';
import { digests, tenantTables, uuidsIn, uuidsOf } from './contents.ts';
import { ownRefused } from './own-refused.ts';
import { builtIn, paramsOf, recordsOf, type Prepared } from './walk.ts';
import {
  everyConsoleRole,
  keyOf,
  openWorld,
  type Caller,
  type MemberContract,
  type World,
} from './world.ts';

const MINUTES = 60_000;

let world: World;
let contracts: readonly MemberContract[];

/**
 * Tables that keep a list's filters as the member set them, ids included. A
 * filter only narrows what its own funder's rows would show.
 */
const keepsFilters = ['app.job_request', 'atlas.saved_view', 'crm.segment', 'grants.saved_view'];

const order = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/** Whether a route's path names a record of one funder's. */
const namesRecord = ({ path }: MemberContract): boolean =>
  paramsOf(path).length > 0 && !builtIn.some((start) => path.startsWith(start));

beforeAll(async () => {
  world = await openWorld('41199');
  contracts = world.routes
    .map(({ contract }) => contract)
    // Within a method the portal goes first, while the few records of someone who signs in are
    // there, then what is deepest, so a record is deleted after what it holds.
    .sort(
      (a, b) =>
        order.indexOf(a.method) - order.indexOf(b.method) ||
        Number(b.audience === 'portal') - Number(a.audience === 'portal') ||
        b.path.length - a.path.length,
    );
}, 3 * MINUTES);

afterAll(() => world.close());

describe('every console and portal route', () => {
  const prepared = new Map<string, Prepared>();
  const requestOf = (contract: MemberContract): Prepared => {
    const made = prepared.get(keyOf(contract));
    if (made === undefined) throw new Error(`${keyOf(contract)} has no request.`);
    return made;
  };

  it(
    'has a request its contract accepts, naming real records of the first funder',
    async () => {
      const problems: string[] = [];
      await withClient('migrator', async (client) => {
        const records = recordsOf(client, world.first, world.order);
        for (const contract of contracts) {
          const request = await records.prepare(contract);
          prepared.set(keyOf(contract), request);
          if (request.problem !== null) problems.push(`${keyOf(contract)}: ${request.problem}`);
        }
      });
      expect(contracts.length).toBeGreaterThan(700);
      expect(problems).toEqual([]);
    },
    MINUTES,
  );

  it('answers 401 to someone signed out', { timeout: 2 * MINUTES }, async () => {
    const answered: string[] = [];
    for (const contract of contracts) {
      const { path, made } = requestOf(contract);
      const { statusCode } = await world.send(contract, path, made);
      if (statusCode !== 401) answered.push(`${String(statusCode)} ${keyOf(contract)}`);
    }
    expect(answered).toEqual([]);
  });

  it(
    "gives another funder's people nothing of the first funder's, and changes nothing there",
    { timeout: 5 * MINUTES },
    async () => {
      const { first, second, secondStaff, secondApplicant } = world;
      await withClient('migrator', async (client) => {
        const tables = await tenantTables(client);
        const before = await digests(client, first, tables);
        const theirs = new Set([first.id]);
        for (const uuids of (await uuidsOf(client, first, tables)).values()) {
          for (const uuid of uuids) theirs.add(uuid);
        }
        // The two funders share the ids of what the product ships.
        for (const uuids of (await uuidsOf(client, second, tables)).values()) {
          for (const uuid of uuids) theirs.delete(uuid);
        }
        const { rows } = await asMigratorIn(first.id, (inFirst) =>
          inFirst.query<{ name: string }>('SELECT name FROM app.tenant WHERE id = $1', [first.id]),
        );
        const names = [first.slug, rows[0]?.name ?? first.slug];

        const wrong: string[] = [];
        for (const contract of contracts) {
          const { path, made } = requestOf(contract);
          const caller = contract.audience === 'console' ? secondStaff : secondApplicant;
          const { statusCode, body } = await world.send(contract, path, made, caller);
          if (statusCode < 300 && contract.method !== 'GET') await world.restore(second);
          const answer = `${String(statusCode)} ${keyOf(contract)}`;
          if (namesRecord(contract) ? statusCode !== 404 : statusCode >= 500) wrong.push(answer);
          const sent = new Set(uuidsIn(`${path} ${JSON.stringify(made)}`));
          const leaked = uuidsIn(body).filter((uuid) => theirs.has(uuid) && !sent.has(uuid));
          if (leaked.length > 0 || names.some((name) => body.includes(name))) {
            wrong.push(`${answer} answered with something of the first funder's`);
          }
        }
        expect(wrong).toEqual([]);

        const after = await digests(client, first, tables);
        expect(tables.filter((table) => before.get(table) !== after.get(table))).toEqual([]);
        // An id that was refused may not be kept as a reference either.
        const kept = [...(await uuidsOf(client, second, tables))]
          .filter(([, uuids]) => [...uuids].some((uuid) => theirs.has(uuid)))
          .map(([table]) => table);
        expect(kept.filter((table) => !keepsFilters.includes(table))).toEqual([]);
      });
    },
  );

  it(
    "gives the funder's own people the records those requests named",
    { timeout: 5 * MINUTES },
    async () => {
      const anyone = {
        console: await world.join(world.first, 'console', everyConsoleRole),
        portal: await world.join(world.first, 'portal', ['applicant']),
      };
      const holders = new Map<string, Caller>();
      const holderOf = async (membershipId: string, app: 'console' | 'portal') => {
        const known = holders.get(membershipId);
        if (known !== undefined) return known;
        // Staff get every role, so a refusal is about the record and not their role.
        const { rows } = await asMigratorIn(world.first.id, (client) =>
          client.query<{ user_id: string }>(
            `UPDATE app.membership SET roles = CASE WHEN $2 THEN $3 ELSE roles END
              WHERE id = $1 RETURNING user_id`,
            [membershipId, app === 'console', everyConsoleRole],
          ),
        );
        const holder = await world.signIn(world.first, app, {
          userId: rows[0]?.user_id ?? '',
          membershipId,
        });
        holders.set(membershipId, holder);
        return holder;
      };

      const refused: string[] = [];
      await withClient('migrator', async (client) => {
        const records = recordsOf(client, world.first, world.order);
        for (const contract of contracts.filter(namesRecord)) {
          const { path, made, membershipId } = await records.prepare(contract);
          const caller =
            membershipId === null
              ? anyone[contract.audience]
              : await holderOf(membershipId, contract.audience);
          const { statusCode } = await world.send(contract, path, made, caller);
          if (statusCode === 403 || statusCode === 404 || statusCode >= 500) {
            refused.push(`${String(statusCode)} ${keyOf(contract)}`);
          }
          if (contract.method !== 'GET') {
            records.forget();
            if (statusCode < 300) await world.restore(world.first);
          }
        }
      });
      expect(refused.filter((answer) => !(answer.slice(4) in ownRefused))).toEqual([]);
    },
  );
});
