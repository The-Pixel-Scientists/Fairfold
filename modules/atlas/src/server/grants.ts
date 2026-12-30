// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Open grants one by one, and the funders who made them (ADR 0086). A grant
// to an individual says so and names nobody. A list is newest first, in
// pages, and a funder's page covers every year held.

import type { ExpressionBuilder, StringReference } from '@pixel-scientists/db';
import { likeContaining, searchKey, searchPattern } from '@pixel-scientists/domain/platform';
import {
  PLACE_UNKNOWN,
  regionName,
  type Funder,
  type FunderList,
  type FundersQuery,
  type GrantList,
  type GrantsQuery,
  type OpenGrant,
  type OpenGrantSummary,
  sizeName,
} from '../contracts/index.ts';
import { atlasDb, iso, num, type Args, type AtlasDependencies, type Tx } from './context.ts';
import { byPlace, bySize, byYear, liveThemes } from './facts.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';
import {
  credits,
  named,
  openGrants,
  others,
  readSettings,
  totalOf,
  viewOf,
  yearName,
  yearOf,
  type View,
} from './view.ts';

/**
 * Whether a column holds the words, whatever their accents. The pattern that
 * knows accents is slow over a million grants, so only a text that could hold
 * one is given to it: any other is matched without. Row-level security keeps
 * every index out of this search, so it reads the whole table either way.
 */
const holds = <Tables, Table extends keyof Tables>(
  eb: ExpressionBuilder<Tables, Table>,
  column: StringReference<Tables, Table>,
  words: string,
) =>
  eb.or([
    eb(eb.fn<string>('lower', [column]), 'like', likeContaining(searchKey(words))),
    eb.and([
      eb(eb.fn<number>('octet_length', [column]), '<>', eb.fn<number>('char_length', [column])),
      eb(eb.cast<string>(eb.ref(column), 'text'), '~*', searchPattern(words)),
    ]),
  ]);

/** Grants as a list shows them, newest first. */
export const summaries = (grants: ReturnType<typeof openGrants>) =>
  grants
    .innerJoin('atlas.open_funder as f', 'f.id', 'g.funder_id')
    .select((eb) => [
      'g.id',
      'g.title',
      'g.funder_id',
      'f.name as funder',
      'g.recipient_name',
      'g.recipient_kind',
      'g.amount_minor',
      'g.currency',
      eb.cast<string>('g.awarded_on', 'text').as('awarded_on'),
      eb.fn.coalesce('g.region_code', 'c.region_code').as('place'),
      'g.place_name',
    ])
    .orderBy('g.awarded_on', 'desc')
    .orderBy('g.id');

type SummaryRow = Awaited<ReturnType<ReturnType<typeof summaries>['execute']>>[number];

export const summaryOf = (row: SummaryRow): OpenGrantSummary => ({
  id: row.id,
  title: row.title,
  funderId: row.funder_id,
  funder: row.funder,
  recipient: row.recipient_name,
  toIndividual: row.recipient_kind === 'individual',
  amountMinor: num(row.amount_minor),
  currency: row.currency,
  awardedOn: row.awarded_on,
  place: row.place,
  placeName: row.place_name,
});

const share = (key: string, label: string, grants: unknown, amount: unknown) => ({
  key,
  label,
  grants: Number(grants ?? 0),
  amountMinor: Number(amount ?? 0),
});

export function grantHandlers(deps: AtlasDependencies) {
  const offsetOf = (cursor: string | undefined): number => {
    const offset = decodeCursor(cursor);
    if (offset === null) throw deps.notFound();
    return offset;
  };

  /** The view of one funder over every year it has a grant in, and the span of its grants. */
  async function funderView(
    tx: Tx,
    funderId: string,
  ): Promise<View & { span: [string, string] | null }> {
    const span = await openGrants(tx)
      .select((eb) => [
        eb.cast<string | null>(eb.fn.min('g.awarded_on'), 'text').as('first'),
        eb.cast<string | null>(eb.fn.max('g.awarded_on'), 'text').as('last'),
      ])
      .where('g.funder_id', '=', funderId)
      .executeTakeFirstOrThrow();
    const { yearStart } = await deps.books(tx);
    if (span.first === null || span.last === null) {
      return { ...(await viewOf(tx, deps, { funder: funderId })), span: null };
    }
    return {
      ...(await viewOf(tx, deps, {
        funder: funderId,
        from: yearOf(span.first, yearStart),
        to: yearOf(span.last, yearStart),
      })),
      span: [span.first, span.last],
    };
  }

  return {
    listOpenGrants: async ({ tx, input }: Args<{ query: GrantsQuery }>): Promise<GrantList> => {
      const { search, cursor, ...query } = input.query;
      const offset = offsetOf(cursor);
      const view = await viewOf(tx, deps, query);
      let grants = others(tx, view);
      if (search !== undefined && search !== '') {
        grants = grants.where((eb) =>
          eb.or([
            holds(eb, 'g.recipient_name', search),
            holds(eb, 'g.title', search),
            eb('g.words', '@@', eb.fn<string>('atlas.theme_query', [eb.val([search])])),
          ]),
        );
      }
      const rows = await summaries(grants)
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      const { items, nextCursor } = toPage(rows.map(summaryOf), offset);
      return {
        grants: items,
        nextCursor,
        from: named(view.from, view.yearStart),
        to: named(view.to, view.yearStart),
        credits: await credits(tx),
      };
    },

    getOpenGrant: async ({
      tx,
      input,
    }: Args<{ params: { grantId: string } }>): Promise<OpenGrant> => {
      const { grantId } = input.params;
      const found = await summaries(openGrants(tx))
        .innerJoin('atlas.source_load as l', 'l.id', 'g.load_id')
        .innerJoin('atlas.source as s', 's.id', 'l.source_id')
        .select([
          'g.grant_ref',
          'g.recipient_ref',
          'g.description',
          'g.programme',
          'g.subjects',
          'g.placed_by',
          'g.region_code',
          'g.licence',
          'g.licence_url',
          'g.publisher',
          's.title as source_title',
          's.credit',
          's.licence as source_licence',
          's.licence_url as source_licence_url',
          'l.finished_at',
        ])
        .where('g.id', '=', grantId)
        .executeTakeFirst();
      if (found === undefined) throw deps.notFound();
      const themes = await atlasDb(tx)
        .selectFrom('atlas.theme as t')
        .select(['t.id', 't.name'])
        .where('t.archived_at', 'is', null)
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('atlas.open_grant as o')
              .select('o.id')
              .where('o.id', '=', grantId)
              .where((where) =>
                where('o.words', '@@', where.fn<string>('atlas.theme_query', ['t.words'])),
              ),
          ),
        )
        .orderBy('t.position')
        .orderBy('t.name')
        .execute();
      const more =
        found.recipient_ref === null
          ? []
          : await summaries(openGrants(tx))
              .where('g.recipient_ref', '=', found.recipient_ref)
              .where('g.id', '<>', grantId)
              .limit(10)
              .execute();
      return {
        ...summaryOf(found),
        reference: found.grant_ref,
        description: found.description,
        programme: found.programme,
        subjects: found.subjects,
        placedBy:
          found.region_code === null && found.place !== null
            ? 'staff'
            : (found.placed_by as OpenGrant['placedBy']),
        themes,
        source: {
          title: found.source_title,
          credit: found.credit,
          licence: found.licence ?? found.source_licence,
          licenceUrl:
            found.licence === null
              ? found.source_licence_url
              : (found.licence_url ?? found.source_licence_url),
          loadedAt: iso(found.finished_at ?? new Date(0)),
        },
        publisher: found.publisher,
        others: more.map(summaryOf),
      };
    },

    listFunders: async ({ tx, input }: Args<{ query: FundersQuery }>): Promise<FunderList> => {
      const { search, sort = 'amount', cursor, ...query } = input.query;
      const offset = offsetOf(cursor);
      const view = await viewOf(tx, deps, query);
      // The workspace itself is a funder too, and the list says which one it is.
      let grants = others(tx, { ...view, ownFunderId: null }).innerJoin(
        'atlas.open_funder as f',
        'f.id',
        'g.funder_id',
      );
      if (search !== undefined && search !== '') {
        grants = grants.where((eb) => holds(eb, 'f.name', search));
      }
      let sorted = grants
        .select((eb) => [
          'f.id',
          'f.name',
          eb.fn.countAll<string>().as('grants'),
          eb.fn
            .sum<string>('g.amount_minor')
            .filterWhere('g.currency', '=', view.currency)
            .as('amount'),
          eb.cast<string>(eb.fn.max('g.awarded_on'), 'text').as('last'),
        ])
        .groupBy(['f.id', 'f.name']);
      if (sort === 'amount') sorted = sorted.orderBy('amount', (by) => by.desc().nullsLast());
      if (sort === 'grants') sorted = sorted.orderBy('grants', 'desc');
      const rows = await sorted
        .orderBy('f.name')
        .orderBy('f.id')
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      const { items, nextCursor } = toPage(rows, offset);
      return {
        funders: items.map((row) => ({
          id: row.id,
          name: row.name,
          grants: num(row.grants),
          amountMinor: num(row.amount),
          lastAwardedOn: row.last,
          isOwn: row.id === view.ownFunderId,
        })),
        nextCursor,
        currency: view.currency,
        from: named(view.from, view.yearStart),
        to: named(view.to, view.yearStart),
        credits: await credits(tx),
      };
    },

    getFunder: async ({ tx, input }: Args<{ params: { funderId: string } }>): Promise<Funder> => {
      const { funderId } = input.params;
      const funder = await atlasDb(tx)
        .selectFrom('atlas.open_funder')
        .select(['name', 'ref'])
        .where('id', '=', funderId)
        .executeTakeFirst();
      if (funder === undefined) throw deps.notFound();
      const view = await funderView(tx, funderId);
      const total = await totalOf(others(tx, view), view.currency);
      const middle = await others(tx, view)
        .select((eb) => eb.fn.countAll<string>().as('grants'))
        .where('g.currency', '=', view.currency)
        .executeTakeFirstOrThrow();
      const typical =
        num(middle.grants) === 0
          ? null
          : await others(tx, view)
              .select('g.amount_minor')
              .where('g.currency', '=', view.currency)
              .orderBy('g.amount_minor')
              .offset(Math.floor((num(middle.grants) - 1) / 2))
              .limit(1)
              .executeTakeFirst();
      const years = new Map((await byYear(tx, view)).map((row) => [row.key, row]));
      const places = (await byPlace(tx, view)).sort((a, b) => num(b.grants) - num(a.grants));
      const sizes = await bySize(tx, view);
      const themes: Funder['themes'] = [];
      for (const theme of await liveThemes(tx)) {
        const found = await totalOf(others(tx, { ...view, words: theme.words }), view.currency);
        if (found.grants > 0) {
          themes.push(share(theme.id, theme.name, found.grants, found.amountMinor));
        }
      }
      const recent = await summaries(others(tx, view)).limit(10).execute();
      const settings = await readSettings(tx);
      return {
        id: funderId,
        name: funder.name,
        reference: funder.ref,
        isOwn: settings.ownFunder?.id === funderId,
        currency: view.currency,
        grants: total.grants,
        amountMinor: total.amountMinor,
        otherCurrency: total.otherCurrency,
        typicalMinor: typical === null ? null : num(typical?.amount_minor),
        firstAwardedOn: view.span?.[0] ?? null,
        lastAwardedOn: view.span?.[1] ?? null,
        years:
          view.span === null
            ? []
            : Array.from({ length: view.to - view.from + 1 }, (_, index) => {
                const year = view.from + index;
                const row = years.get(year);
                return share(
                  String(year),
                  yearName(year, view.yearStart),
                  row?.grants,
                  row?.amount,
                );
              }),
        places: places.map((row) =>
          share(row.key ?? PLACE_UNKNOWN, regionName(row.key), row.grants, row.amount),
        ),
        themes: themes.sort((a, b) => b.grants - a.grants),
        sizes: view.sizeEdges.concat(0).map((_, size) => {
          const row = sizes.find(({ key }) => key === size);
          return share(
            String(size),
            sizeName(size, view.sizeEdges, view.currency, view.formats),
            row?.grants,
            row?.amount,
          );
        }),
        recent: recent.map(summaryOf),
        credits: await credits(tx),
      };
    },
  };
}

/** What Bid Manager asks: who has funded this kind of work, in these places, lately. */
export interface FunderSuggestion {
  readonly funderId: string;
  readonly name: string;
  readonly grants: number;
  /** The average of those grants. */
  readonly averageMinor: number;
  readonly lastAwardedOn: string;
}

/**
 * Funders who have given at least twice for work these words describe, in one
 * of these places or across a wider area, since a day; most grants first.
 */
export async function suggestFunders(
  tx: Tx,
  about: {
    readonly words: readonly string[];
    readonly places: readonly string[];
    readonly since: string;
    readonly currency: string;
    readonly limit: number;
  },
): Promise<readonly FunderSuggestion[]> {
  if (about.words.length === 0) return [];
  let grants = openGrants(tx)
    .innerJoin('atlas.open_funder as f', 'f.id', 'g.funder_id')
    .where((eb) => eb('g.awarded_on', '>=', eb.cast<Date>(eb.val(about.since), 'date')))
    .where('g.currency', '=', about.currency)
    .where((eb) =>
      eb('g.words', '@@', eb.fn<string>('atlas.theme_query', [eb.val([...about.words])])),
    );
  if (about.places.length > 0) {
    grants = grants.where((eb) =>
      eb(eb.fn.coalesce('g.region_code', 'c.region_code'), 'in', [...about.places, 'UK']),
    );
  }
  const rows = await grants
    .select((eb) => [
      'f.id',
      'f.name',
      eb.fn.countAll<string>().as('grants'),
      eb.fn.avg<string>('g.amount_minor').as('average'),
      eb.cast<string>(eb.fn.max('g.awarded_on'), 'text').as('last'),
    ])
    .groupBy(['f.id', 'f.name'])
    .having((eb) => eb.fn.countAll(), '>=', 2)
    .orderBy('grants', 'desc')
    .orderBy('f.name')
    .limit(about.limit)
    .execute();
  return rows.map((row) => ({
    funderId: row.id,
    name: row.name,
    grants: num(row.grants),
    averageMinor: Math.round(Number(row.average)),
    lastAwardedOn: row.last,
  }));
}

/** Whether open data holds a funder, for a tool that keeps a link to one. */
export async function openFunderKnown(tx: Tx, funderId: string): Promise<boolean> {
  const row = await atlasDb(tx)
    .selectFrom('atlas.open_funder')
    .select('id')
    .where('id', '=', funderId)
    .executeTakeFirst();
  return row !== undefined;
}
