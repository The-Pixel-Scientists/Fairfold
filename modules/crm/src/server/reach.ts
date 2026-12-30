// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who the funder knows, and how well (contracts/reach.ts). The figures and
// the lists behind them come from the same rows, so they always agree. A
// contact recorded with a person counts for each organisation they are a
// contact for, or have an open link to, today. Only organisations are named,
// so reading this names nobody and writes no read of a person.

import { addDays, addMonths, todayIn } from '@pixel-scientists/domain/platform';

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
  type CrmContext,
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

/** Calls, meetings and emails up to now. One email kept with several records is one email. */
const spoken = (tx: Tx, until: Date) =>
  db(tx)
    .selectFrom('crm.interaction')
    .where('source_module', '=', 'crm')
    .where('kind', 'in', [...spokenKinds])
    .where('occurred_at', '<=', until);

/**
 * How many of each kind there were in each of the twelve months up to this one. It reads from a day
 * early, since no time zone is a whole day from UTC, and leaves out what falls in the month before.
 */
async function monthsTo(tx: Tx, now: Date, zone: string, today: string): Promise<Reach['months']> {
  const first = addMonths(`${today.slice(0, 7)}-01`, -11);
  const counts = await db(tx)
    .selectFrom(
      spoken(tx, now)
        .where('occurred_at', '>=', new Date(`${addDays(first, -1)}T00:00:00Z`))
        .select((eb) => [
          eb
            .fn<string>('to_char', [
              eb.fn<Date>('timezone', [eb.val(zone), 'occurred_at']),
              eb.val('YYYY-MM'),
            ])
            .as('month'),
          'kind',
          eb.fn.coalesce('logged_email_id', 'id').as('contact_id'),
        ])
        .as('c'),
    )
    .select(({ fn }) => ['c.month', 'c.kind', fn.count('c.contact_id').distinct().as('contacts')])
    .groupBy(['c.month', 'c.kind'])
    .execute();
  return Array.from({ length: 12 }, (_, at) => {
    const month = addMonths(first, at).slice(0, 7);
    const of = (kind: SpokenKind) =>
      Number(counts.find((row) => row.month === month && row.kind === kind)?.contacts ?? 0);
    return { month, call: of('call'), meeting: of('meeting'), email: of('email') };
  });
}

/**
 * The last contact with each person and organisation, one row for each. The database finds it, so
 * a mail log with years of emails in it is never read into memory (#898).
 */
const lastWith = (tx: Tx, until: Date, zone: string) =>
  spoken(tx, until)
    .distinctOn('party_id')
    .select((eb) => [
      'party_id',
      'kind',
      'occurred_at',
      eb
        .fn<string>('to_char', [
          eb.fn<Date>('timezone', [eb.val(zone), 'occurred_at']),
          eb.val('YYYY-MM-DD'),
        ])
        .as('on'),
    ])
    .orderBy('party_id')
    .orderBy('occurred_at', 'desc')
    .execute();

const readsApplications = ({ membership }: CrmContext) =>
  membership.permissions?.has('grants.applications.read') === true;

/**
 * Every active organisation with its standing, its last contact and its links. A standing says how
 * a decision went, so only somebody who may read applications is given one (#897).
 */
async function read(tx: Tx, deps: CrmDependencies, context: CrmContext) {
  const now = deps.now === undefined ? new Date() : new Date(deps.now() * 1000);
  const tenant = await db(tx).selectFrom('app.tenant').select('timezone').executeTakeFirst();
  const zone = tenant?.timezone ?? 'Europe/London';
  const today = todayIn(zone, now);

  // One after another: they share the request's one connection.
  const organisations = await deps.parties.activeOrganisations(tx);
  const contactFor = await deps.parties.currentContacts(tx);
  const contacts = await lastWith(tx, now, zone);
  const links = await openLinks(tx, today);
  const standings = readsApplications(context) ? await deps.standings(tx) : null;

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

  const last = new Map<string, { at: Date; on: string; kind: SpokenKind }>();
  for (const { party_id: party, kind, occurred_at: at, on } of contacts) {
    const places = names.has(party) ? [party] : (placesOf.get(party) ?? []);
    for (const id of places) {
      const before = last.get(id);
      if (before === undefined || before.at < at)
        last.set(id, { at, on, kind: kind as SpokenKind });
    }
  }

  const known = organisations.map(({ id, name }): Known => {
    const contact = last.get(id);
    const lastSpoken = contact === undefined ? null : { on: contact.on, kind: contact.kind };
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
  return { now, zone, today, grants: standings !== null, known, links, names };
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
  async function getReach({ tx, context }: Args<unknown>): Promise<Reach> {
    const { now, zone, today, grants, known, links, names } = await read(tx, deps, context);
    const months = await monthsTo(tx, now, zone, today);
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
      months,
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
    context,
    input: { query },
  }: Args<{ query: ReachQuery & { cursor?: string | undefined } }>): Promise<ReachedPage> {
    const offset = readCursor(query.cursor, deps);
    const { known } = await read(tx, deps, context);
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
