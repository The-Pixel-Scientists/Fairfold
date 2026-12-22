// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a page of the map is looking at (ADR 0086): the years, the money, the
// sizes and the choices in its address, and open data narrowed to them. Every
// count on every page starts from `others()`, so two pages that show the
// same choice show the same figure. The rows come from row-level security's
// view of each source's current load.

import { currencyOf, formatMoney } from '@pixel-scientists/domain/platform';

import { defaultSettings, PLACE_UNKNOWN, type Credit, type MapQuery } from '../contracts/index.ts';
import { atlasDb, iso, num, type AtlasDependencies, type Tx } from './context.ts';

export interface View {
  readonly currency: string;
  /** The month, 1 to 12, a financial year starts in. */
  readonly yearStart: number;
  readonly from: number;
  readonly to: number;
  readonly firstDay: string;
  readonly lastDay: string;
  readonly sizeEdges: readonly number[];
  readonly few: number;
  readonly ownFunderId: string | null;
  readonly query: MapQuery;
  /** The chosen theme's words, or null for every grant. */
  readonly words: readonly string[] | null;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** The first day of the financial year that starts in `year`. */
export const firstDayOf = (year: number, start: number) => `${String(year)}-${pad(start)}-01`;

export function lastDayOf(year: number, start: number): string {
  return new Date(Date.UTC(year + 1, start - 1, 0)).toISOString().slice(0, 10);
}

/** The calendar year the financial year holding `day` starts in. */
export function yearOf(day: string, start: number): number {
  const year = Number(day.slice(0, 4));
  return Number(day.slice(5, 7)) >= start ? year : year - 1;
}

/** "2026" for a year that starts in January; "2025/26" for one that starts later in 2025. */
export const yearName = (year: number, start: number): string =>
  start === 1 ? String(year) : `${String(year)}/${pad((year + 1) % 100)}`;

export const named = (year: number, start: number) => ({ year, name: yearName(year, start) });

export async function readSettings(tx: Tx) {
  const row = await atlasDb(tx)
    .selectFrom('atlas.setting as s')
    .leftJoin('atlas.open_funder as f', 'f.id', 's.own_funder_id')
    .select(['s.id', 's.years', 's.few_grants', 's.size_edges', 's.own_funder_id', 'f.name'])
    .executeTakeFirst();
  return row === undefined
    ? {
        id: null,
        years: defaultSettings.years,
        fewGrants: defaultSettings.fewGrants,
        sizeEdges: [...defaultSettings.sizeEdges] as number[],
        ownFunder: null,
      }
    : {
        id: row.id,
        years: row.years,
        fewGrants: row.few_grants,
        sizeEdges: row.size_edges.map(Number),
        ownFunder:
          row.own_funder_id === null ? null : { id: row.own_funder_id, name: row.name ?? '' },
      };
}

/** The view a page asks for. A theme that is not here gives a view of nothing, as a missing one does. */
export async function viewOf(tx: Tx, deps: AtlasDependencies, query: MapQuery): Promise<View> {
  const { currency, yearStart } = await deps.books(tx);
  const settings = await readSettings(tx);
  const thisYear = yearOf(await deps.today(tx), yearStart);
  const to = query.to ?? Math.max(thisYear, query.from ?? 0);
  const from = query.from ?? to - settings.years + 1;
  const theme =
    query.theme === undefined
      ? undefined
      : await atlasDb(tx)
          .selectFrom('atlas.theme')
          .select('words')
          .where('id', '=', query.theme)
          .executeTakeFirst();
  if (query.theme !== undefined && theme === undefined) throw deps.notFound();
  return {
    currency,
    yearStart,
    from,
    to,
    firstDay: firstDayOf(from, yearStart),
    lastDay: lastDayOf(to, yearStart),
    sizeEdges: settings.sizeEdges,
    few: settings.fewGrants,
    ownFunderId: settings.ownFunder?.id ?? null,
    query,
    words: theme?.words ?? null,
  };
}

/** Every open grant once, with the place staff gave it where the lookup had none. */
export function openGrants(tx: Tx) {
  return atlasDb(tx)
    .selectFrom('atlas.open_grant as g')
    .leftJoin('atlas.place_choice as c', 'c.place_key', 'g.place_key')
    .where('g.counted', '=', true);
}

/** Others' grants inside a view: its years and every choice made. */
export function others(tx: Tx, view: View) {
  const { place, funder, size } = view.query;
  const { ownFunderId, words, sizeEdges, currency } = view;
  let grants = openGrants(tx).where((eb) =>
    eb.between(
      'g.awarded_on',
      eb.cast<Date>(eb.val(view.firstDay), 'date'),
      eb.cast<Date>(eb.val(view.lastDay), 'date'),
    ),
  );
  if (ownFunderId !== null && funder !== ownFunderId) {
    grants = grants.where('g.funder_id', '<>', ownFunderId);
  }
  if (funder !== undefined) grants = grants.where('g.funder_id', '=', funder);
  if (place !== undefined) {
    grants = grants.where((eb) => {
      const region = eb.fn.coalesce('g.region_code', 'c.region_code');
      return place === PLACE_UNKNOWN ? eb(region, 'is', null) : eb(region, '=', place);
    });
  }
  if (words !== null) {
    grants = grants.where((eb) =>
      eb('g.words', '@@', eb.fn<string>('atlas.theme_query', [eb.val([...words])])),
    );
  }
  if (size !== undefined) {
    grants = grants.where('g.currency', '=', currency);
    const [low, high] = [sizeEdges[size - 1], sizeEdges[size]];
    if (low !== undefined) grants = grants.where('g.amount_minor', '>=', String(low));
    if (high !== undefined) grants = grants.where('g.amount_minor', '<', String(high));
    // A size past the last there is holds nothing.
    if (size > sizeEdges.length) grants = grants.where((eb) => eb.lit(false));
  }
  return grants;
}

export async function totalOf(grants: ReturnType<typeof others>, currency: string) {
  const row = await grants
    .select((eb) => [
      eb.fn.countAll<string>().as('grants'),
      eb.fn.sum<string>('g.amount_minor').filterWhere('g.currency', '=', currency).as('amount'),
      eb.fn.countAll<string>().filterWhere('g.currency', '<>', currency).as('other_currency'),
    ])
    .executeTakeFirstOrThrow();
  return {
    grants: num(row.grants),
    amountMinor: num(row.amount),
    otherCurrency: num(row.other_currency),
  };
}

/** Which size an amount is, counted from 0. */
export function sizeOf(amountMinor: number, edges: readonly number[]): number {
  const index = edges.findIndex((edge) => amountMinor < edge);
  return index === -1 ? edges.length : index;
}

/** "Under £1,000", "£1,000 to £10,000" and "£1,000,000 or more". */
export function sizeName(size: number, edges: readonly number[], currency: string): string {
  const money = (amountMinor: number) =>
    formatMoney({ amountMinor, currency: currencyOf(currency) });
  const [low, high] = [edges[size - 1], edges[size]];
  if (high === undefined) return `${money(low ?? 0)} or more`;
  return low === undefined ? `Under ${money(high)}` : `${money(low)} to ${money(high)}`;
}

/** The credit each source showing something asks for, in the operator's order. */
export async function credits(tx: Tx): Promise<Credit[]> {
  const rows = await atlasDb(tx)
    .selectFrom('atlas.source as s')
    .innerJoin('atlas.source_load as l', 'l.id', 's.current_load_id')
    .select(['s.title', 's.credit', 's.licence', 's.licence_url', 'l.finished_at'])
    .orderBy('s.position')
    .execute();
  return rows.map((row) => ({
    title: row.title,
    credit: row.credit,
    licence: row.licence,
    licenceUrl: row.licence_url,
    loadedAt: iso(row.finished_at ?? new Date(0)),
  }));
}
