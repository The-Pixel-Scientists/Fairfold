// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who the funder knows, and how well (contracts/reach.ts). The figures and
// the lists behind them come from the same rows, so they always agree. A
// contact recorded with a person counts for each organisation they are a
// contact for, or have an open link to, today. Only organisations are named,
// so reading this names nobody and writes no read of a person.

import { addMonths, todayIn } from '@pixel-scientists/domain/platform';

import {
  REACH_LISTED,
  relationshipKinds,
  spokenBands,
  spokenKeys,
  spokenKinds,
  standingKeys,
  type Reach,
  type ReachedOrganisation,
  type ReachedPage,
  type ReachQuery,
  type ShippedRelationshipKind,
  type SpokenBand,
  type SpokenKind,
  type Standing,
} from '../contracts/index.ts';
import {
  crmDb,
  nextCursor,
  PAGE,
  readCursor,
  type Args,
  type CrmDependencies,
  type Tx,
} from './context.ts';

type ReachTables = {
  'app.tenant': { id: string; timezone: string };
  'crm.relationship': {
    id: string;
    kind: string;
    custom_kind_id: string | null;
    from_kind: 'person' | 'organisation';
    from_party_id: string;
    to_party_id: string;
    starts_on: string | null;
    ends_on: string | null;
  };
  'crm.relationship_kind': { id: string; label: string };
};

const db = (tx: Tx) => crmDb(tx).$extendTables<ReachTables>();

interface Named {
  readonly id: string;
  readonly name: string;
}

interface Known extends ReachedOrganisation {
  readonly band: SpokenBand;
}

const byName = (a: Named, b: Named) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** Which band a day falls in, counting whole months back from today. */
export function bandOf(on: string | null, today: string): SpokenBand {
  if (on === null) return 'never';
  const band = spokenKeys.find((key) => {
    const { months } = spokenBands[key];
    return months !== null && on > addMonths(today, -months);
  });
  return band ?? 'older';
}

/** Links open on `today`, with each kind's name. */
async function openLinks(tx: Tx, today: string) {
  const rows = await db(tx)
    .selectFrom('crm.relationship as r')
    .leftJoin('crm.relationship_kind as k', 'k.id', 'r.custom_kind_id')
    .select(['r.kind', 'k.label', 'r.from_kind', 'r.from_party_id', 'r.to_party_id'])
    .where((eb) => eb.or([eb('r.starts_on', 'is', null), eb('r.starts_on', '<=', today)]))
    .where((eb) => eb.or([eb('r.ends_on', 'is', null), eb('r.ends_on', '>=', today)]))
    .execute();
  return rows.map((row) => ({
    label: row.label ?? relationshipKinds[row.kind as ShippedRelationshipKind].label,
    from: row.from_kind,
    fromId: row.from_party_id,
    toId: row.to_party_id,
  }));
}

/** Every call, meeting and email up to now. One email kept with several records is one email. */
async function spoken(tx: Tx, until: Date) {
  return db(tx)
    .selectFrom('crm.interaction')
    .select((eb) => [
      'party_id',
      'kind',
      'occurred_at',
      eb.fn.coalesce('logged_email_id', 'id').as('contact_id'),
    ])
    .where('source_module', '=', 'crm')
    .where('kind', 'in', [...spokenKinds])
    .where('occurred_at', '<=', until)
    .execute();
}

/** Every active organisation with its standing, its last contact and its links. */
async function read(tx: Tx, deps: CrmDependencies) {
  const now = deps.now === undefined ? new Date() : new Date(deps.now() * 1000);
  const tenant = await db(tx).selectFrom('app.tenant').select('timezone').executeTakeFirst();
  const dayOf = (instant: Date) => todayIn(tenant?.timezone ?? 'Europe/London', instant);
  const today = dayOf(now);

  // One after another: they share the request's one connection.
  const organisations = await deps.parties.activeOrganisations(tx);
  const contactFor = await deps.parties.currentContacts(tx);
  const contacts = await spoken(tx, now);
  const links = await openLinks(tx, today);
  const standings = await deps.standings(tx);

  const names = new Map(organisations.map(({ id, name }) => [id, name]));
  const placesOf = new Map<string, Set<string>>();
  const linkedTo = new Map<string, Set<string>>();
  const put = (map: Map<string, Set<string>>, key: string, value: string) => {
    const set = map.get(key);
    if (set === undefined) map.set(key, new Set([value]));
    else set.add(value);
  };
  for (const { personId, organisationId } of contactFor) put(placesOf, personId, organisationId);
  for (const { from, fromId, toId } of links) {
    if (from === 'person') put(placesOf, fromId, toId);
    else if (names.has(fromId) && names.has(toId)) {
      put(linkedTo, fromId, toId);
      put(linkedTo, toId, fromId);
    }
  }

  const last = new Map<string, { at: Date; kind: SpokenKind }>();
  const months = new Map<string, Record<SpokenKind, number>>();
  for (let back = 11; back >= 0; back -= 1) {
    const month = addMonths(`${today.slice(0, 7)}-01`, -back).slice(0, 7);
    months.set(month, { call: 0, meeting: 0, email: 0 });
  }
  const counted = new Set<string>();
  for (const row of contacts) {
    const kind = row.kind as SpokenKind;
    if (!counted.has(row.contact_id)) {
      counted.add(row.contact_id);
      const month = months.get(dayOf(row.occurred_at).slice(0, 7));
      if (month !== undefined) month[kind] += 1;
    }
    const places = names.has(row.party_id) ? [row.party_id] : (placesOf.get(row.party_id) ?? []);
    for (const id of places) {
      const before = last.get(id);
      if (before === undefined || before.at < row.occurred_at) {
        last.set(id, { at: row.occurred_at, kind });
      }
    }
  }

  const known = organisations.map(({ id, name }): Known => {
    const contact = last.get(id);
    const lastSpoken = contact === undefined ? null : { on: dayOf(contact.at), kind: contact.kind };
    return {
      id,
      name,
      standing: standings === null ? null : (standings.get(id) ?? 'never'),
      lastSpoken,
      band: bandOf(lastSpoken?.on ?? null, today),
      linkedTo: [...(linkedTo.get(id) ?? [])]
        .map((other) => ({ id: other, name: names.get(other) ?? '' }))
        .sort(byName),
    };
  });
  return { today, grants: standings !== null, known, links, months, names };
}

const awarded = (standing: Standing | null | undefined) =>
  standing === 'live' || standing === 'funded';

/** The linked organisations that were awarded a grant, for one that never was. */
function introducers(one: Known, standingOf: ReadonlyMap<string, Standing | null>) {
  if (one.standing === null || awarded(one.standing)) return [];
  return one.linkedTo.filter(({ id }) => awarded(standingOf.get(id)));
}

const standingsOf = (known: readonly Known[]) =>
  new Map(known.map(({ id, standing }) => [id, standing]));

const isQuiet = (band: SpokenBand) => band === 'older' || band === 'never';

function matching(known: readonly Known[], { standing, spoken: band, linked }: ReachQuery) {
  const standingOf = standingsOf(known);
  const standingFits = (one: Known) =>
    standing === undefined ||
    (standing === 'unfunded'
      ? one.standing !== null && !awarded(one.standing)
      : one.standing === standing);
  const bandFits = (one: Known) => {
    if (band === undefined) return true;
    if (band === 'quiet') return isQuiet(one.band);
    return band === 'recent' ? !isQuiet(one.band) : one.band === band;
  };
  const linkFits = (one: Known) =>
    linked === undefined ||
    (linked === 'any' ? one.linkedTo.length > 0 : introducers(one, standingOf).length > 0);
  return known.filter((one) => standingFits(one) && bandFits(one) && linkFits(one));
}

export function reachHandlers(deps: CrmDependencies) {
  async function getReach({ tx }: Args<unknown>): Promise<Reach> {
    const { today, grants, known, links, months, names } = await read(tx, deps);
    const group = (standing: Standing | null) => {
      const own = known.filter((one) => one.standing === standing);
      const inBand = (band: SpokenBand) => own.filter((one) => one.band === band).length;
      return {
        standing,
        organisations: own.length,
        spoken: Object.fromEntries(spokenKeys.map((band) => [band, inBand(band)])) as Record<
          SpokenBand,
          number
        >,
      };
    };

    const kinds = new Map<
      string,
      { label: string; from: 'person' | 'organisation'; links: number; ends: Set<string> }
    >();
    for (const { label, from, fromId, toId } of links) {
      const ends = [toId, ...(from === 'organisation' ? [fromId] : [])];
      if (!ends.every((id) => names.has(id))) continue;
      const key = `${from} ${label}`;
      const kind = kinds.get(key) ?? { label, from, links: 0, ends: new Set<string>() };
      kind.links += 1;
      for (const id of ends) kind.ends.add(id);
      kinds.set(key, kind);
    }

    const standingOf = standingsOf(known);
    const introductions = matching(known, { linked: 'funded' }).sort(byName);
    return {
      today,
      grants,
      groups: grants ? standingKeys.map(group) : [group(null)],
      months: [...months].map(([month, counts]) => ({ month, ...counts })),
      links: [...kinds.values()]
        .map(({ ends, ...kind }) => ({ ...kind, organisations: ends.size }))
        .sort((a, b) => b.links - a.links || a.label.localeCompare(b.label)),
      linked: matching(known, { linked: 'any' }).length,
      introductions: {
        organisations: introductions.length,
        first: introductions.slice(0, REACH_LISTED).map((one) => ({
          id: one.id,
          name: one.name,
          standing: one.standing === 'applied' ? 'applied' : 'never',
          through: introducers(one, standingOf),
        })),
      },
    };
  }

  /** The organisations behind a figure: never spoken to first, then the longest ago. */
  async function listReachedOrganisations({
    tx,
    input: { query },
  }: Args<{ query: ReachQuery & { cursor?: string | undefined } }>): Promise<ReachedPage> {
    const offset = readCursor(query.cursor, deps);
    const { known } = await read(tx, deps);
    const found = matching(known, query).sort(
      (a, b) => (a.lastSpoken?.on ?? '').localeCompare(b.lastSpoken?.on ?? '') || byName(a, b),
    );
    const rows = found.slice(offset, offset + PAGE + 1);
    return {
      total: found.length,
      organisations: rows.slice(0, PAGE).map(({ id, name, standing, lastSpoken, linkedTo }) => ({
        id,
        name,
        standing,
        lastSpoken,
        linkedTo,
      })),
      nextCursor: nextCursor(offset, rows.length),
    };
  }

  return { getReach, listReachedOrganisations };
}
