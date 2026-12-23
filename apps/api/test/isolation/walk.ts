// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fills each route's path, query and body with the first funder's records.

import { randomUUID } from 'node:crypto';

import { committedIn, type TestTenant } from '../../../../packages/db/test/tenants.ts';
import { requestsByHand } from './by-hand.ts';
import { alsoCalled, named, places, type Place } from './places.ts';
import type { Order } from './order.ts';
import { requestFor, type IdFor, type MadeRequest } from './requests.ts';
import { keyOf, type MemberContract } from './world.ts';

type Client = Parameters<typeof committedIn>[0];

/** One of the first funder's records: the ids that name it, and who may reach it. */
export interface Found {
  readonly ids: Readonly<Record<string, string>>;
  /** Null where any member with the permission may. */
  readonly membershipId: string | null;
}

export interface Prepared {
  readonly path: string;
  readonly made: MadeRequest;
  readonly membershipId: string | null;
  /** What stops this request proving anything, such as a body its own schema refuses. */
  readonly problem: string | null;
}

export const paramsOf = (path: string): string[] =>
  [...path.matchAll(/:(\w+)/g)].map(([, name]) => name ?? '');

/** Paths that name something every funder shares: what the product ships, and open grants data. */
export const builtIn: readonly string[] = [
  '/console/feedback-templates/:templateId',
  '/console/funding-map/funders/:funderId',
  '/console/funding-map/grants/:grantId',
];

/** The place that names the most of a route's path. */
export function placeOf(path: string): Place | undefined {
  const [closest] = Object.keys(places)
    .filter((start) => path === start || path.startsWith(`${start}/`))
    .sort((a, b) => b.length - a.length);
  return closest === undefined ? undefined : places[closest];
}

async function find(
  client: Client,
  tenant: TestTenant,
  order: Order,
  place: Place,
): Promise<Found | null> {
  const [, table, alias] = /^([\w.]+)(?:\s+(?!JOIN)(\w+))?/.exec(place.from) ?? [];
  const columns = Object.entries(place.ids).map(([name, column]) => `${column}::text AS "${name}"`);
  const membership =
    place.person === undefined
      ? (place.membership ?? 'NULL')
      : `(SELECT m.id FROM party.person p JOIN app.membership m ON m.user_id = p.user_id
           WHERE p.id = ${place.person})`;
  const { rows } = await committedIn(client, tenant.id, (inTenant) =>
    inTenant.query<Record<string, string> & { reached_by: string | null }>(
      `SELECT * FROM (SELECT ${columns.join(', ')}, ${membership} AS reached_by,
              row_number() OVER (${table === undefined ? '' : `ORDER BY ${order(table, alias, place.last === true ? 'DESC' : 'ASC')}`}) AS age
         FROM ${place.from}${place.where === undefined ? '' : ` WHERE ${place.where}`}) AS found
        ORDER BY reached_by IS NULL, age LIMIT 1`,
    ),
  );
  const [row] = rows;
  if (row === undefined) return null;
  const ids = Object.fromEntries(Object.keys(place.ids).map((name) => [name, row[name] ?? '']));
  return { ids, membershipId: row.reached_by };
}

/**
 * Finds and remembers the first funder's records, as migrator on `client`: the
 * first of each in `order`, so every run of the walk names the same ones.
 * `forget` them when a request may have changed one.
 */
export function recordsOf(client: Client, tenant: TestTenant, order: Order) {
  const found = new Map<Place, Found | null>();
  const at = async (place: Place): Promise<Found | null> => {
    const known = found.get(place);
    if (known !== undefined) return known;
    const record = await find(client, tenant, order, place);
    found.set(place, record);
    return record;
  };

  let everyKnown: Map<string, string> | undefined;

  /** Every id by name, for bodies and queries. */
  async function everyId(): Promise<Map<string, string>> {
    if (everyKnown !== undefined) return everyKnown;
    const ids = new Map<string, string>();
    for (const place of [...Object.values(named), ...Object.values(places)]) {
      for (const [name, id] of Object.entries((await at(place))?.ids ?? {})) {
        if (!ids.has(name)) ids.set(name, id);
      }
    }
    everyKnown = ids;
    return ids;
  }

  return {
    at,
    /** Looks again for everything a path names, after a request that may have changed or removed it. */
    forget: () => {
      found.clear();
    },

    async prepare(contract: MemberContract): Promise<Prepared> {
      const params = paramsOf(contract.path);
      const place = placeOf(contract.path);
      const record = place === undefined ? null : await at(place);
      const problems: string[] = [];
      const path = contract.path.replace(/:(\w+)/g, (_, name: string) => {
        const id = record?.ids[name];
        if (id !== undefined) return encodeURIComponent(id);
        if (builtIn.some((start) => contract.path.startsWith(start))) return randomUUID();
        problems.push(
          place?.ids[name] === undefined
            ? `places.ts does not say where a ${name} is kept`
            : `the first funder has no ${name}`,
        );
        return randomUUID();
      });
      const ids = await everyId();
      const unknown = new Map<string, string>();
      const idFor: IdFor = (name) => {
        const known = record?.ids[name] ?? ids.get(name) ?? ids.get(alsoCalled[name] ?? '');
        if (known !== undefined) return known;
        const id = randomUUID();
        unknown.set(id, name);
        return id;
      };
      const { made, problem } = requestFor(contract, idFor, requestsByHand[keyOf(contract)]);
      if (problem !== null) problems.push(problem);
      const sent = JSON.stringify(made);
      for (const [id, name] of unknown) {
        // A new row's own id is whatever the sender says. requestsByHand names an existing one.
        if (name !== 'id' && sent.includes(id)) problems.push(`places.ts has no ${name}`);
      }
      return {
        path: params.length === 0 ? contract.path : path,
        made,
        membershipId: record?.membershipId ?? null,
        problem: problems.length === 0 ? null : problems.join('; '),
      };
    },
  };
}
