// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Funding Map's first page (ADR 0086): what needs somebody, then the
// headline figures for the years the workspace looks at. Its figures come
// from the same questions as the map's, so the two never differ.

import {
  mapPlaceCodes,
  type AtlasTodo,
  type LoadFailure,
  type Overview,
} from '../contracts/index.ts';
import { atlasDb, num, type Args, type AtlasDependencies, type Tx } from './context.ts';
import { byPlace, byYear, liveThemes, themeByPlace } from './facts.ts';
import { addUp, ownFacts } from './own.ts';
import { credits, named, openGrants, others, totalOf, viewOf, yearName } from './view.ts';
import { isSetUp } from './workspace.ts';

const STALE_AFTER_MS = 3 * 86_400_000;
const THINNEST = 8;

/** Gaps to look at again, open ones, and places nobody has put on the map. */
async function atlasTodo(tx: Tx, today: string, membershipId: string): Promise<AtlasTodo> {
  const db = atlasDb(tx);
  const sources = await db
    .selectFrom('atlas.source as s')
    .leftJoin('atlas.source_load as l', 'l.id', 's.current_load_id')
    .select(['s.id', 's.title', 's.last_failure', 's.last_checked_at', 'l.finished_at'])
    .where('s.withdrawn_at', 'is', null)
    .orderBy('s.position')
    .execute();
  const gaps = await db
    .selectFrom('atlas.gap')
    .select((eb) => {
      const due = eb('review_on', '<=', eb.cast<Date>(eb.val(today), 'date'));
      return [
        eb.fn.countAll<string>().as('open'),
        eb.fn.countAll<string>().filterWhere(due).as('due'),
        eb.fn
          .countAll<string>()
          .filterWhere(eb.and([due, eb('owner_id', '=', membershipId)]))
          .as('mine'),
      ];
    })
    .where('closed_at', 'is', null)
    .executeTakeFirstOrThrow();
  const unplaced = await openGrants(tx)
    .select((eb) => [
      eb.fn.countAll<string>().as('grants'),
      eb.fn.count<string>('g.place_key').distinct().as('places'),
    ])
    .where('g.place_key', 'is not', null)
    .where('c.id', 'is', null)
    .executeTakeFirstOrThrow();
  return {
    failing: sources.flatMap(({ id, title, last_failure: reason }) =>
      reason === null ? [] : [{ id, title, reason: reason as LoadFailure }],
    ),
    // One checked lately whose file had not changed is not stale.
    stale: sources.filter(({ finished_at: loaded, last_checked_at: checked, last_failure }) => {
      const good = last_failure === null ? checked : loaded;
      return good === null || Date.now() - good.getTime() > STALE_AFTER_MS;
    }).length,
    unplaced: num(unplaced.places),
    unplacedGrants: num(unplaced.grants),
    gapsDue: num(gaps.due),
    myGapsDue: num(gaps.mine),
    openGaps: num(gaps.open),
  };
}

export function overviewHandlers(deps: AtlasDependencies) {
  return {
    getAtlasTodo: async ({ tx, context }: Pick<Args<unknown>, 'tx' | 'context'>) =>
      atlasTodo(tx, await deps.today(tx), context.membership.id),
    getOverview: async ({
      tx,
      context,
    }: Pick<Args<unknown>, 'tx' | 'context'>): Promise<Overview> => {
      const view = await viewOf(tx, deps, {});
      const own = await ownFacts(tx, deps, view);
      const total = await totalOf(others(tx, view), view.currency);
      const { funders } = await others(tx, view)
        .select((eb) => eb.fn.count<string>('g.funder_id').distinct().as('funders'))
        .executeTakeFirstOrThrow();
      const years = new Map((await byYear(tx, view)).map((row) => [row.key, row]));
      const places = new Map((await byPlace(tx, view)).map((row) => [row.key, row]));
      const thinnest: Overview['thinnest'] = [];
      for (const theme of await liveThemes(tx)) {
        const found = new Map(
          (await themeByPlace(tx, view, theme.words)).map((row) => [row.key, row]),
        );
        for (const place of mapPlaceCodes) {
          thinnest.push({
            place,
            themeId: theme.id,
            theme: theme.name,
            grants: num(found.get(place)?.grants),
          });
        }
      }
      const hasSources =
        (await atlasDb(tx)
          .selectFrom('atlas.source')
          .select('id')
          .where('withdrawn_at', 'is', null)
          .executeTakeFirst()) !== undefined;
      return {
        isSetUp: await isSetUp(tx),
        hasSources,
        currency: view.currency,
        from: named(view.from, view.yearStart),
        to: named(view.to, view.yearStart),
        grants: total.grants,
        amountMinor: total.amountMinor,
        funders: num(funders),
        hasOwn: own !== null,
        ...addUp(own),
        todo: await atlasTodo(tx, await deps.today(tx), context.membership.id),
        years: Array.from({ length: view.to - view.from + 1 }, (_, index) => {
          const year = view.from + index;
          return {
            year,
            name: yearName(year, view.yearStart),
            grants: num(years.get(year)?.grants),
            amountMinor: num(years.get(year)?.amount),
            ownAmountMinor: addUp(own?.filter((fact) => fact.year === year) ?? null).ownAmountMinor,
          };
        }),
        places: mapPlaceCodes
          .map((place) => ({
            place,
            grants: num(places.get(place)?.grants),
            amountMinor: num(places.get(place)?.amount),
            ownAmountMinor: addUp(own?.filter((fact) => fact.place === place) ?? null)
              .ownAmountMinor,
          }))
          .sort((a, b) => b.amountMinor - a.amountMinor),
        // With no open data every pair is empty, which says nothing about funding.
        thinnest:
          total.grants === 0 ? [] : thinnest.sort((a, b) => a.grants - b.grants).slice(0, THINNEST),
        credits: await credits(tx),
      };
    },
  };
}
