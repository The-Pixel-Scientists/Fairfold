// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Supporters: whoever has given, promised, been asked, made a declaration
// or left something in a will. Their name and how to reach them come from
// the shared record, and what they agreed to be asked from its consent.
// Totals are in the organisation's own currency.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  financialYearOf,
  basicRateOn,
  monthsAfter,
  MAX_LIST_ROWS,
  SUPPORTERS_PAGE_SIZE,
  taxOn,
  type ContactChoice,
  type Supporter,
  type SupporterFilter,
  type SupporterList,
  type SupporterRow,
} from '../contracts/index.ts';
import { readAsks } from './asks.ts';
import {
  fundraisingDb,
  matches,
  pageOf,
  readTenant,
  supporterOf,
  type Args,
  type ConsentState,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { readDeclarations } from './declarations.ts';
import { filtered, latestGifts } from './gifts.ts';
import { readLegacies } from './legacies.ts';
import { latestLetters } from './letters.ts';
import { describePromises, isLive, readPromises } from './promises.ts';
import { readSettings } from './settings.ts';
import { giftsStanding, readAidFacts } from './standing.ts';

export interface SupporterParams {
  readonly params: { readonly supporterId: string };
}

/** The latest gifts and letters a supporter's page shows before its lists. */
const RECENT = 10;

interface Giving {
  gifts: number;
  givenMinor: number;
  thisYearMinor: number;
  firstOn: string | null;
  lastOn: string | null;
}

/** What each donor, or one, has given. */
export async function readGiving(
  tx: Tx,
  base: string,
  yearStart: string,
  only?: string,
): Promise<Map<string, Giving>> {
  let query = fundraisingDb(tx).selectFrom('fundraising.gift');
  if (only !== undefined) query = query.where('donor_party_id', '=', only);
  const rows = await query
    .select((eb) => [
      'donor_party_id',
      eb.fn.countAll<string>().as('gifts'),
      eb.fn.sum<string | null>('amount_minor').filterWhere('currency', '=', base).as('given'),
      eb.fn
        .sum<string | null>('amount_minor')
        .filterWhere('currency', '=', base)
        .filterWhere('received_on', '>=', yearStart)
        .as('this_year'),
      eb.cast<string>(eb.fn.min('received_on'), 'text').as('first'),
      eb.cast<string>(eb.fn.max('received_on'), 'text').as('last'),
    ])
    .where('status', '=', 'recorded')
    .where('donor_party_id', 'is not', null)
    .groupBy('donor_party_id')
    .execute();
  return new Map(
    rows.flatMap(({ donor_party_id: id, ...row }) =>
      id === null
        ? []
        : [
            [
              id,
              {
                gifts: Number(row.gifts),
                givenMinor: Number(row.given ?? 0),
                thisYearMinor: Number(row.this_year ?? 0),
                firstOn: row.first,
                lastOn: row.last,
              },
            ],
          ],
    ),
  );
}

/** Everyone named on any fundraising record, or the one asked for if they are on one. */
async function everyone(tx: Tx, only?: string): Promise<string[]> {
  const db = fundraisingDb(tx);
  const named = db
    .selectFrom('fundraising.gift')
    .select('donor_party_id as id')
    .where('donor_party_id', 'is not', null)
    .union(db.selectFrom('fundraising.promise').select('donor_party_id as id'))
    .union(db.selectFrom('fundraising.ask').select('party_id as id'))
    .union(db.selectFrom('fundraising.declaration').select('donor_party_id as id'))
    .union(
      db
        .selectFrom('fundraising.legacy')
        .select('donor_party_id as id')
        .where('donor_party_id', 'is not', null),
    );
  let query = db.selectFrom(named.as('named')).select('named.id');
  if (only !== undefined) query = query.where('named.id', '=', only);
  return (await query.execute()).flatMap(({ id }) => (id === null ? [] : [id]));
}

/** Donors with a declaration that covers what they give next. */
async function declaredDonors(tx: Tx): Promise<ReadonlySet<string>> {
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.declaration')
    .select('donor_party_id')
    .distinct()
    .where('from_on', 'is not', null)
    .where('ended_on', 'is', null)
    .where('emptied_at', 'is', null)
    .where((eb) => eb.or([eb('way', '<>', 'spoken'), eb('confirmed_on', 'is not', null)]))
    .execute();
  return new Set(rows.map(({ donor_party_id: id }) => id));
}

const mayEmail = (
  states: readonly ConsentState[],
  personId: string,
  purposes: readonly string[],
): boolean | null =>
  purposes.length === 0
    ? null
    : states.some(
        ({ personId: id, channel, allowed }) => id === personId && channel === 'email' && allowed,
      );

export function supporterHandlers(deps: FundraisingDependencies) {
  async function listSupporters({
    tx,
    input,
  }: Args<{ query: SupporterFilter }>): Promise<SupporterList> {
    const { q, show, sort, supporter, page, all } = input.query;
    const pageSize = all === 'yes' ? MAX_LIST_ROWS : SUPPORTERS_PAGE_SIZE;
    const settings = await readSettings(tx);
    const { base, startMonth } = await readTenant(tx);
    const today = await deps.today(tx);
    const year = financialYearOf(today, startMonth);
    const lapsedBefore = monthsAfter(today, -settings.lapseMonths);
    const giving = await readGiving(tx, base, year.startsOn, supporter);
    const ids = await everyone(tx, supporter);
    const names = await deps.supporters(tx, ids);
    const declared = await declaredDonors(tx);
    const regular = new Set(
      (await readPromises(tx, today, settings.lateDays))
        .filter((work) => work.facts.kind === 'regular' && isLive(work))
        .map(({ donorId }) => donorId),
    );
    const found = ids
      .map((id) => ({
        id,
        name: supporterOf(names, id),
        given: giving.get(id),
        regular: regular.has(id),
        declared: declared.has(id),
      }))
      // Someone the shared record no longer names is in the totals of a report, and not in this list.
      .filter(({ id }) => names.has(id))
      .filter(({ name, given, ...row }) => {
        if (q !== '' && !matches(q, name.name)) return false;
        if (show === 'regular') return row.regular;
        if (show === 'new') return (given?.firstOn ?? '') >= year.startsOn;
        if (show === 'lapsed') {
          return !row.regular && given !== undefined && (given.lastOn ?? '') < lapsedBefore;
        }
        if (show === 'undeclared') {
          return name.kind === 'person' && given !== undefined && !row.declared;
        }
        if (show === 'organisations') return name.kind === 'organisation';
        return show === 'all' || name.kind === 'person';
      })
      .toSorted((a, b) => {
        const byName = a.name.name.localeCompare(b.name.name, LANGUAGE) || a.id.localeCompare(b.id);
        if (sort === 'name') return byName;
        return sort === 'recent'
          ? (b.given?.lastOn ?? '').localeCompare(a.given?.lastOn ?? '') || byName
          : (b.given?.givenMinor ?? 0) - (a.given?.givenMinor ?? 0) || byName;
      });
    const { rows, page: shown } = pageOf(found, page, pageSize);
    const people = rows.filter(({ name }) => name.kind === 'person').map(({ id }) => id);
    const states =
      settings.contactPurposes.length === 0 || people.length === 0
        ? []
        : await deps.consents(tx, people, settings.contactPurposes);
    return {
      supporters: rows.map(({ id, name, given, ...row }): SupporterRow => ({
        supporter: name,
        gifts: given?.gifts ?? 0,
        givenMinor: given?.givenMinor ?? 0,
        thisYearMinor: given?.thisYearMinor ?? 0,
        lastGiftOn: given?.lastOn ?? null,
        regular: row.regular,
        declared: row.declared,
        mayEmail: name.kind === 'person' ? mayEmail(states, id, settings.contactPurposes) : null,
      })),
      total: found.length,
      page: shown,
      pageSize,
      currency: base,
      givenMinor: found.reduce((sum, { given }) => sum + (given?.givenMinor ?? 0), 0),
    };
  }

  /** What each person agreed to, for each purpose that covers asking for money. */
  async function contactChoices(
    tx: Tx,
    supporterId: string,
    chosen: readonly string[],
  ): Promise<ContactChoice[] | null> {
    if (chosen.length === 0) return null;
    const people = (await deps.people(tx, [supporterId])).get(supporterId) ?? [];
    if (people.length === 0) return [];
    const purposes = (await deps.purposes(tx)).filter(({ key }) => chosen.includes(key));
    const states = await deps.consents(
      tx,
      people.map(({ id }) => id),
      chosen,
    );
    return people.flatMap(({ id, name }) =>
      purposes.map(({ key, label }) => {
        const may = (channel: ConsentState['channel']) =>
          states.some(
            (state) =>
              state.personId === id &&
              state.purpose === key &&
              state.channel === channel &&
              state.allowed,
          );
        return {
          personId: id,
          name,
          purpose: label,
          email: may('email'),
          post: may('post'),
          phone: may('phone'),
          sms: may('sms'),
        };
      }),
    );
  }

  async function getSupporter({ tx, input }: Args<SupporterParams>): Promise<Supporter> {
    const { supporterId } = input.params;
    const name = (await deps.supporters(tx, [supporterId])).get(supporterId);
    // Someone on the shared record with no fundraising history has no page here.
    if (name === undefined || (await everyone(tx, supporterId)).length === 0) {
      throw deps.notFound();
    }
    const db = fundraisingDb(tx);
    const settings = await readSettings(tx);
    const { base, startMonth } = await readTenant(tx);
    const today = await deps.today(tx);
    const { startsOn } = financialYearOf(today, startMonth);
    const given = (await readGiving(tx, base, startsOn, supporterId)).get(supporterId);
    const months = await db
      .selectFrom('fundraising.gift')
      .select((eb) => [
        eb.fn<string>('left', [eb.cast<string>('received_on', 'text'), eb.val(7)]).as('month'),
        eb.fn.sum<string>('amount_minor').as('amount'),
        eb.fn.countAll<string>().as('gifts'),
      ])
      .where('donor_party_id', '=', supporterId)
      .where('status', '=', 'recorded')
      .where('currency', '=', base)
      .groupBy('month')
      .orderBy('month')
      .execute();
    const years = new Map<string, { amountMinor: number; gifts: number }>();
    for (const { month, amount, gifts } of months) {
      const year = financialYearOf(`${month}-01`, startMonth).startsOn;
      const had = years.get(year) ?? { amountMinor: 0, gifts: 0 };
      years.set(year, {
        amountMinor: had.amountMinor + Number(amount),
        gifts: had.gifts + Number(gifts),
      });
    }
    const facts = await readAidFacts(deps, tx);
    const { undeclared } = await giftsStanding(tx, facts)
      .select((eb) => eb.fn.sum<string | null>('gift.amount_minor').as('undeclared'))
      .where('gift.donor_party_id', '=', supporterId)
      .where('gift.standing', '=', 'undeclared')
      .executeTakeFirstOrThrow();
    const promises = await readPromises(tx, today, settings.lateDays, { donor: supporterId });
    const declarations = await readDeclarations(tx, supporterId);
    const contact = await contactChoices(tx, supporterId, settings.contactPurposes);
    return {
      supporter: name,
      gifts: given?.gifts ?? 0,
      givenMinor: given?.givenMinor ?? 0,
      thisYearMinor: given?.thisYearMinor ?? 0,
      firstGiftOn: given?.firstOn ?? null,
      lastGiftOn: given?.lastOn ?? null,
      regular: promises.some((work) => work.facts.kind === 'regular' && isLive(work)),
      declared: (await declaredDonors(tx)).has(supporterId),
      mayEmail:
        settings.contactPurposes.length === 0 || name.kind !== 'person'
          ? null
          : (contact ?? []).some(({ email }) => email),
      currency: base,
      years: [...years].map(([start, year]) => ({ startsOn: start, ...year })),
      recentGifts: await latestGifts(
        deps,
        tx,
        filtered(
          tx,
          facts,
          { q: '', show: 'all', aid: '', method: '', donor: supporterId, page: 1 },
          null,
        ),
        RECENT,
      ),
      promises: await describePromises(tx, settings, new Map([[supporterId, name]]), promises),
      asks: (await readAsks(deps, tx, settings, { party: supporterId })).map(({ row }) => row),
      legacies: await readLegacies(deps, tx, settings, { donor: supporterId }),
      declarations,
      letters: await latestLetters(deps, tx, supporterId, RECENT),
      contact,
      undeclaredTaxMinor: taxOn(Number(undeclared ?? 0), basicRateOn(today)),
    };
  }

  return { listSupporters, getSupporter };
}
