// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The map's figures and the table's, which are one answer (ADR 0086): what
// others give, broken down one way, beside the workspace's own. Themes
// overlap, so their rows do not add up to the total; every other breakdown
// does. A file of the same table carries the credits.

import {
  mapPlaceCodes,
  PLACE_UNKNOWN,
  regionCodes,
  regionName,
  type FactRow,
  type Facts,
  type FactsFile,
  type FactsQuery,
  type GapGrid,
  type YearsQuery,
  sizeName,
} from '../contracts/index.ts';
import { atlasDb, num, type Args, type AtlasDependencies, type Tx } from './context.ts';
import { csvOf } from './csv.ts';
import { addUp, ownFacts, type OwnFact } from './own.ts';
import { credits, named, others, totalOf, viewOf, yearName, type View } from './view.ts';

const MOST_FUNDERS = 100;

export const liveThemes = (tx: Tx) =>
  atlasDb(tx)
    .selectFrom('atlas.theme')
    .select(['id', 'name', 'words'])
    .where('archived_at', 'is', null)
    .orderBy('position')
    .orderBy('name')
    .execute();

interface Counted<K> {
  readonly key: K;
  readonly grants: string;
  readonly amount: string | null;
}

export const byPlace = (tx: Tx, view: View): Promise<Counted<string | null>[]> =>
  others(tx, view)
    .select((eb) => [
      eb.fn.coalesce('g.region_code', 'c.region_code').as('key'),
      eb.fn.countAll<string>().as('grants'),
      eb.fn
        .sum<string>('g.amount_minor')
        .filterWhere('g.currency', '=', view.currency)
        .as('amount'),
    ])
    .groupBy((eb) => eb.fn.coalesce('g.region_code', 'c.region_code'))
    .execute();

export const byYear = (tx: Tx, view: View): Promise<Counted<number>[]> =>
  others(tx, view)
    .select((eb) => [
      eb.fn<number>('atlas.year_of', ['g.awarded_on', eb.val(view.yearStart)]).as('key'),
      eb.fn.countAll<string>().as('grants'),
      eb.fn
        .sum<string>('g.amount_minor')
        .filterWhere('g.currency', '=', view.currency)
        .as('amount'),
    ])
    .groupBy('key')
    .execute();

export const bySize = (tx: Tx, view: View): Promise<Counted<number>[]> =>
  others(tx, view)
    .select((eb) => [
      eb
        .fn<number>('atlas.size_of', ['g.amount_minor', eb.val(view.sizeEdges.map(String))])
        .as('key'),
      eb.fn.countAll<string>().as('grants'),
      eb.fn.sum<string>('g.amount_minor').as('amount'),
    ])
    .where('g.currency', '=', view.currency)
    .groupBy('key')
    .execute();

/** Each place's figures for a theme, over the places a view allows. */
export const themeByPlace = (tx: Tx, view: View, words: readonly string[]) =>
  byPlace(tx, { ...view, words });

function row(
  key: string,
  label: string,
  counted: Omit<Counted<unknown>, 'key'> | undefined,
  own: readonly OwnFact[] | null,
): FactRow {
  return {
    key,
    label,
    grants: num(counted?.grants),
    amountMinor: num(counted?.amount),
    ...addUp(own),
  };
}

async function rowsBy(
  tx: Tx,
  view: View,
  by: FactsQuery['by'],
  own: readonly OwnFact[] | null,
): Promise<{ rows: FactRow[]; moreRows: number }> {
  const ownWhere = (test: (fact: OwnFact) => boolean) => own?.filter(test) ?? null;
  const all = (rows: FactRow[]) => ({ rows, moreRows: 0 });
  switch (by) {
    case 'place': {
      const found = new Map((await byPlace(tx, view)).map((counted) => [counted.key, counted]));
      const places = [...regionCodes, null].map((place) =>
        row(
          place ?? PLACE_UNKNOWN,
          regionName(place),
          found.get(place),
          ownWhere((fact) => fact.place === place),
        ),
      );
      // Every tile on the map is there, empty or not; a wider place only when it holds something.
      return all(
        places.filter(
          ({ key, grants, ownGrants }) =>
            (mapPlaceCodes as readonly string[]).includes(key) || grants + ownGrants > 0,
        ),
      );
    }
    case 'theme': {
      const rows: FactRow[] = [];
      const themes = await liveThemes(tx);
      for (const theme of themes) {
        if (view.query.theme !== undefined && view.query.theme !== theme.id) continue;
        const found = await totalOf(others(tx, { ...view, words: theme.words }), view.currency);
        rows.push({
          key: theme.id,
          label: theme.name,
          grants: found.grants,
          amountMinor: found.amountMinor,
          ...addUp(ownWhere(({ themes: has }) => has.has(theme.id))),
        });
      }
      return all(rows);
    }
    case 'size': {
      const found = new Map((await bySize(tx, view)).map((counted) => [counted.key, counted]));
      return all(
        Array.from({ length: view.sizeEdges.length + 1 }, (_, size) =>
          row(
            String(size),
            sizeName(size, view.sizeEdges, view.currency, view.formats),
            found.get(size),
            ownWhere((fact) => fact.size === size),
          ),
        ),
      );
    }
    case 'year': {
      const found = new Map((await byYear(tx, view)).map((counted) => [counted.key, counted]));
      return all(
        Array.from({ length: view.to - view.from + 1 }, (_, index) => {
          const year = view.from + index;
          return row(
            String(year),
            yearName(year, view.yearStart),
            found.get(year),
            ownWhere((fact) => fact.year === year),
          );
        }),
      );
    }
    case 'funder': {
      const found = await others(tx, view)
        .innerJoin('atlas.open_funder as f', 'f.id', 'g.funder_id')
        .select((eb) => [
          'f.id as key',
          'f.name',
          eb.fn.countAll<string>().as('grants'),
          eb.fn
            .sum<string>('g.amount_minor')
            .filterWhere('g.currency', '=', view.currency)
            .as('amount'),
          eb.fn.countAll<string>().over().as('funders'),
        ])
        .groupBy(['f.id', 'f.name'])
        .orderBy('amount', (order) => order.desc().nullsLast())
        .orderBy('f.name')
        .orderBy('f.id')
        .limit(MOST_FUNDERS)
        .execute();
      return {
        rows: found.map((counted) => row(counted.key, counted.name, counted, null)),
        moreRows: Math.max(num(found[0]?.funders) - found.length, 0),
      };
    }
  }
}

export function factsHandlers(deps: AtlasDependencies) {
  const getFacts = async ({
    tx,
    input,
  }: Pick<Args<{ query: FactsQuery }>, 'tx' | 'input'>): Promise<Facts> => {
    const { by, ...query } = input.query;
    const view = await viewOf(tx, deps, query);
    const own = await ownFacts(tx, deps, view);
    const { rows, moreRows } = await rowsBy(tx, view, by, own);
    const { otherCurrency, ...total } = await totalOf(others(tx, view), view.currency);
    return {
      by,
      rows,
      moreRows,
      total: { ...total, ...addUp(own) },
      currency: view.currency,
      from: named(view.from, view.yearStart),
      to: named(view.to, view.yearStart),
      otherCurrency,
      ownOtherCurrency: own?.filter(({ counted }) => !counted).length ?? 0,
      hasOwn: own !== null,
      credits: await credits(tx),
    };
  };

  return {
    getFacts,
    getFactsFile: async (args: Args<{ query: FactsQuery }>): Promise<FactsFile> =>
      csvOf(await getFacts(args)),
    getGapGrid: async ({ tx, input }: Args<{ query: YearsQuery }>): Promise<GapGrid> => {
      const view = await viewOf(tx, deps, input.query);
      const themes = await liveThemes(tx);
      const own = await ownFacts(tx, deps, view);
      const noted = await atlasDb(tx)
        .selectFrom('atlas.gap')
        .select(['id', 'region_code', 'theme_id'])
        .where('closed_at', 'is', null)
        .orderBy('created_at')
        .execute();
      const cells: GapGrid['cells'] = [];
      for (const theme of themes) {
        const found = new Map(
          (await themeByPlace(tx, view, theme.words)).map((counted) => [counted.key, counted]),
        );
        for (const place of mapPlaceCodes) {
          const counted = found.get(place);
          cells.push({
            place,
            themeId: theme.id,
            grants: num(counted?.grants),
            amountMinor: num(counted?.amount),
            ownGrants:
              own?.filter((fact) => fact.place === place && fact.themes.has(theme.id)).length ?? 0,
            gapId:
              noted.find((gap) => gap.region_code === place && gap.theme_id === theme.id)?.id ??
              null,
          });
        }
      }
      return {
        themes: themes.map(({ id, name }) => ({ id, name })),
        cells,
        few: view.few,
        currency: view.currency,
        from: named(view.from, view.yearStart),
        to: named(view.to, view.yearStart),
        hasOwn: own !== null,
        credits: await credits(tx),
      };
    },
  };
}
