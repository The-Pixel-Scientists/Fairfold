// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who else funds an organisation (issue 877, ADR 0132). Its record's numbers
// are compared with published grants here, on this server, and go nowhere
// else. Row-level security lets an index serve only a plain comparison of a
// stored column, so every way a number is written is listed out and compared
// for equality. A recipient with the same name is read apart from these, and
// is in no figure until somebody has said it is the same.

import { LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  isSharedRef,
  nameKey,
  type FactsFile,
  type OrganisationFunding,
  type OrganisationGrants,
  type OrganisationGrantsQuery,
  type RecipientAnswer,
  type RecipientMatch,
  type RecipientSuggestion,
} from '../contracts/index.ts';
import {
  atlasDb,
  iso,
  NEVER,
  num,
  type Args,
  type AtlasContext,
  type AtlasDependencies,
  type OrganisationRecord,
  type Tx,
} from './context.ts';
import { grantsFile } from './csv.ts';
import { summaries, summaryOf } from './grants.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';
import { credits, openGrants, readSettings, totalOf, yearName, yearOf } from './view.ts';

const MOST_YEARS = 10;
const MOST_FUNDERS = 10;
const MOST_NAMES = 5;
const MOST_SUGGESTIONS = 10;
const RECENT = 10;
/** More names than any one name is shared by, and few enough to sort here. */
const MOST_NAMESAKES = 1000;
/** Past any organisation there is, and small enough for one answer. */
const MOST_IN_FILE = 20_000;

/** Every way a funder may have written the numbers on an organisation's record. */
interface Known {
  readonly refs: readonly string[];
  readonly charities: readonly string[];
  readonly companies: readonly string[];
}

const CHARITY_LISTS = ['GB-CHC', 'GB-SC', 'GB-NIC'];

export function knownBy(identifiers: OrganisationRecord['identifiers']): Known {
  const ids = identifiers.map(({ scheme, identifier }) => ({
    scheme,
    identifier,
    id: `${scheme}-${identifier}`,
  }));
  return {
    refs: ids.flatMap(({ scheme, identifier, id }) => {
      // ror.org writes its ids in lower case, and a record keeps them in capitals.
      if (scheme === 'XI-ROR') return [id, `${scheme}-${identifier.toLowerCase()}`];
      // Until a source has been read again, a grant has only the id it was published with.
      if (scheme === 'GB-NIC') return [id, `${scheme}-NIC${identifier}`];
      if (scheme === 'GB-COH' && identifier.startsWith('0')) {
        return [id, `${scheme}-${identifier.replace(/^0+/, '')}`];
      }
      return [id];
    }),
    charities: ids.filter(({ scheme }) => CHARITY_LISTS.includes(scheme)).map(({ id }) => id),
    companies: ids.filter(({ scheme }) => scheme === 'GB-COH').map(({ id }) => id),
  };
}

interface Answer {
  readonly id: string;
  readonly recipient_ref: string | null;
  readonly recipient_key: string | null;
  readonly recipient_name: string;
  readonly same: boolean;
  readonly updated_by: string;
  readonly updated_at: Date;
}

const answersFor = (tx: Tx, organisationId: string): Promise<Answer[]> =>
  atlasDb(tx)
    .selectFrom('atlas.recipient_match')
    .select([
      'id',
      'recipient_ref',
      'recipient_key',
      'recipient_name',
      'same',
      'updated_by',
      'updated_at',
    ])
    .where('organisation_id', '=', organisationId)
    .orderBy('updated_at', 'desc')
    .orderBy('id')
    .execute();

interface Published {
  readonly recipient_ref: string | null;
  readonly recipient_charity: string | null;
  readonly recipient_company: string | null;
}

/** The id a grant names its recipient by, or the number beside the name where it has no id. */
const refOf = (grant: Published): string | null =>
  grant.recipient_ref ?? grant.recipient_charity ?? grant.recipient_company;

/** How an answer names a recipient: by an id nobody else could use, or by its name as well. */
const answerKey = (ref: string | null, key: string | null) => ({
  recipient_ref: ref,
  recipient_key: ref !== null && isSharedRef(ref) ? null : key,
});

/** Who a published grant went to, or null for a person or nobody, as there is nobody to say it is. */
async function recipientOf(tx: Tx, grantId: string) {
  const grant = await openGrants(tx)
    .select([
      'g.recipient_ref',
      'g.recipient_charity',
      'g.recipient_company',
      'g.recipient_key',
      'g.recipient_name',
    ])
    .where('g.id', '=', grantId)
    .executeTakeFirst();
  if (grant === undefined || grant.recipient_name === null) return null;
  const named = answerKey(refOf(grant), grant.recipient_key ?? nameKey(grant.recipient_name));
  if (named.recipient_ref === null && named.recipient_key === null) return null;
  return { named, name: grant.recipient_name };
}

/** What a colleague has already said about a recipient and an organisation, held for the save. */
const answerFor = (tx: Tx, organisationId: string, named: ReturnType<typeof answerKey>) =>
  atlasDb(tx)
    .selectFrom('atlas.recipient_match')
    .select(['same', 'updated_at'])
    .where('organisation_id', '=', organisationId)
    .where('recipient_ref', 'is not distinct from', named.recipient_ref)
    .where('recipient_key', 'is not distinct from', named.recipient_key)
    .forUpdate()
    .executeTakeFirst();

/** When somebody last said whether the recipient the body names is the organisation (ADR 0089). */
export async function recipientAnswerChange(
  tx: Tx,
  { organisationId = '' }: Readonly<Record<string, string>>,
  body: unknown,
): Promise<Date | null> {
  const recipient = await recipientOf(tx, (body as RecipientAnswer).grantId);
  if (recipient === null) return null;
  return (await answerFor(tx, organisationId, recipient.named))?.updated_at ?? NEVER;
}

/** The grants published to an organisation, from everybody, each counted once. */
function theirs(tx: Tx, known: Known, answers: readonly Answer[]) {
  const same = answers.filter((answer) => answer.same);
  const refs = [
    ...known.refs,
    ...same.flatMap(({ recipient_ref: ref, recipient_key: key }) =>
      ref !== null && key === null ? [ref] : [],
    ),
  ];
  const lists = [
    ['g.recipient_ref', refs],
    ['g.recipient_charity', known.charities],
    ['g.recipient_company', known.companies],
  ] as const;
  // An answer about a number holds for the grants that give it beside the name, with no id.
  const said = refs.slice(known.refs.length);
  return openGrants(tx).where((eb) =>
    eb.or([
      ...lists.flatMap(([column, ids]) => (ids.length > 0 ? [eb(column, 'in', ids)] : [])),
      ...(said.length > 0
        ? (['g.recipient_charity', 'g.recipient_company'] as const).map((column) =>
            eb.and([eb(column, 'in', said), eb('g.recipient_ref', 'is', null)]),
          )
        : []),
      ...same.flatMap(({ recipient_ref: ref, recipient_key: key }) =>
        key === null
          ? []
          : [
              eb.and([
                eb('g.recipient_key', '=', key),
                ...(ref === null
                  ? lists.map(([column]) => eb(column, 'is', null))
                  : [eb('g.recipient_ref', '=', ref)]),
              ]),
            ],
      ),
      // With nothing to match by, there is nothing.
      eb.lit(false),
    ]),
  );
}

type Grants = ReturnType<typeof theirs>;

const fromOthers = (grants: Grants, ownFunderId: string | null): Grants =>
  ownFunderId === null ? grants : grants.where('g.funder_id', '<>', ownFunderId);

/** Recipients with this organisation's name that neither a number nor an answer settles. */
async function namesakes(
  tx: Tx,
  record: OrganisationRecord,
  known: Known,
  answers: readonly Answer[],
  ownFunderId: string | null,
  currency: string,
): Promise<{ suggestions: RecipientSuggestion[]; more: number }> {
  const key = nameKey(record.name);
  if (key === null) return { suggestions: [], more: 0 };
  const rows = await fromOthers(openGrants(tx).where('g.recipient_key', '=', key), ownFunderId)
    .innerJoin('atlas.open_funder as f', 'f.id', 'g.funder_id')
    .select((eb) => [
      'g.recipient_ref',
      'g.recipient_charity',
      'g.recipient_company',
      eb.fn.min<string>(eb.cast<string>('g.id', 'text')).as('grant_id'),
      eb.fn.min<string>('g.recipient_name').as('name'),
      eb.fn.countAll<string>().as('grants'),
      eb.fn.sum<string>('g.amount_minor').filterWhere('g.currency', '=', currency).as('amount'),
      eb.fn.countAll<string>().filterWhere('g.currency', '<>', currency).as('other_currency'),
      eb.fn.agg<string[]>('array_agg', ['f.name']).distinct().as('funders'),
      eb.fn
        .agg<(string | null)[]>('array_agg', [eb.fn.coalesce('g.region_code', 'c.region_code')])
        .distinct()
        .as('places'),
      eb.cast<string>(eb.fn.min('g.awarded_on'), 'text').as('first'),
      eb.cast<string>(eb.fn.max('g.awarded_on'), 'text').as('last'),
    ])
    .groupBy(['g.recipient_ref', 'g.recipient_charity', 'g.recipient_company'])
    .limit(MOST_NAMESAKES)
    .execute();

  const answered = new Set(
    answers.map(({ recipient_ref, recipient_key }) =>
      JSON.stringify({ recipient_ref, recipient_key }),
    ),
  );
  // One id can be published with a number by one funder and without by the next.
  const found = new Map<string, RecipientSuggestion>();
  const funders = new Map<string, Set<string>>();
  for (const row of rows) {
    const { recipient_charity: charity, recipient_company: company } = row;
    const ref = refOf(row);
    const isKnown =
      (ref !== null && known.refs.includes(ref)) ||
      (charity !== null && known.charities.includes(charity)) ||
      (company !== null && known.companies.includes(company));
    const id = JSON.stringify(answerKey(ref, key));
    if (isKnown || answered.has(id)) continue;
    const before = found.get(id);
    const all = new Set([...(funders.get(id) ?? []), ...row.funders]);
    funders.set(id, all);
    found.set(id, {
      grantId: before?.grantId ?? row.grant_id,
      name: before?.name ?? row.name,
      reference: ref,
      number: before?.number ?? charity ?? company,
      grants: (before?.grants ?? 0) + num(row.grants),
      amountMinor: (before?.amountMinor ?? 0) + num(row.amount),
      otherCurrency: (before?.otherCurrency ?? 0) + num(row.other_currency),
      funders: [...all].sort((a, b) => a.localeCompare(b, LANGUAGE)).slice(0, 3),
      funderCount: all.size,
      firstAwardedOn:
        before !== undefined && before.firstAwardedOn < row.first
          ? before.firstAwardedOn
          : row.first,
      lastAwardedOn:
        before !== undefined && before.lastAwardedOn > row.last ? before.lastAwardedOn : row.last,
      places: [
        ...new Set([...(before?.places ?? []), ...row.places.filter((place) => place !== null)]),
      ].sort(),
      updatedAt: iso(NEVER),
    });
  }
  const sorted = [...found.values()].sort(
    (a, b) => b.grants - a.grants || a.grantId.localeCompare(b.grantId),
  );
  return {
    suggestions: sorted.slice(0, MOST_SUGGESTIONS),
    more: Math.max(sorted.length - MOST_SUGGESTIONS, 0),
  };
}

export function recipientHandlers(deps: AtlasDependencies) {
  /** The organisation, for a member who may see organisations somewhere else too. */
  async function organisation(
    tx: Tx,
    context: AtlasContext,
    organisationId: string,
  ): Promise<OrganisationRecord> {
    const { permissions } = context.membership;
    const may =
      permissions.has('party.records.read') || permissions.has('grants.applications.read');
    const record = may ? await deps.organisation(tx, organisationId) : null;
    if (record === null) throw deps.notFound();
    return record;
  }

  async function read(tx: Tx, context: AtlasContext, organisationId: string) {
    const record = await organisation(tx, context, organisationId);
    const answers = await answersFor(tx, organisationId);
    const { ownFunder } = await readSettings(tx);
    const known = knownBy(record.identifiers);
    return {
      record,
      answers,
      known,
      ownFunderId: ownFunder?.id ?? null,
      everybody: theirs(tx, known, answers),
    };
  }

  async function funding(
    tx: Tx,
    context: AtlasContext,
    organisationId: string,
  ): Promise<OrganisationFunding> {
    const { record, answers, known, ownFunderId, everybody } = await read(
      tx,
      context,
      organisationId,
    );
    const { currency, yearStart, name: workspace } = await deps.books(tx);
    const others = fromOthers(everybody, ownFunderId);
    const total = await totalOf(others, currency);
    const own =
      ownFunderId === null
        ? { grants: 0, amountMinor: 0 }
        : await totalOf(everybody.where('g.funder_id', '=', ownFunderId), currency);
    const funders = await others
      .innerJoin('atlas.open_funder as f', 'f.id', 'g.funder_id')
      .select((eb) => [
        'f.id',
        'f.name',
        eb.fn.countAll<string>().as('grants'),
        eb.fn.sum<string>('g.amount_minor').filterWhere('g.currency', '=', currency).as('amount'),
        eb.cast<string>(eb.fn.min('g.awarded_on'), 'text').as('first'),
        eb.cast<string>(eb.fn.max('g.awarded_on'), 'text').as('last'),
      ])
      .groupBy(['f.id', 'f.name'])
      .orderBy('amount', (by) => by.desc().nullsLast())
      .orderBy('f.name')
      .orderBy('f.id')
      .execute();
    const firstOn = funders.reduce<string | null>(
      (first, row) => (first === null || row.first < first ? row.first : first),
      null,
    );
    const lastOn = funders.reduce<string | null>(
      (last, row) => (last === null || row.last > last ? row.last : last),
      null,
    );
    const years = new Map(
      (
        await others
          .select((eb) => [
            eb.fn<number>('atlas.year_of', ['g.awarded_on', eb.val(yearStart)]).as('year'),
            eb.fn.countAll<string>().as('grants'),
            eb.fn
              .sum<string>('g.amount_minor')
              .filterWhere('g.currency', '=', currency)
              .as('amount'),
          ])
          .groupBy('year')
          .execute()
      ).map((row) => [row.year, row]),
    );
    const newest = lastOn === null ? 0 : yearOf(lastOn, yearStart);
    const oldest =
      firstOn === null ? 1 : Math.max(yearOf(firstOn, yearStart), newest - MOST_YEARS + 1);
    const names = await others
      .select((eb) => [
        eb.fn.min<string>('g.recipient_name').as('name'),
        eb.fn.countAll<string>().as('grants'),
      ])
      .where('g.recipient_key', 'is not', null)
      .where('g.recipient_key', '<>', nameKey(record.name) ?? '')
      .groupBy('g.recipient_key')
      .orderBy('grants', 'desc')
      .orderBy('name')
      .limit(MOST_NAMES)
      .execute();
    const licences = await others
      .innerJoin('atlas.source_load as l', 'l.id', 'g.load_id')
      .innerJoin('atlas.source as s', 's.id', 'l.source_id')
      .select(['g.licence', 'g.licence_url'])
      .distinct()
      .where('g.licence', 'is not', null)
      .whereRef('g.licence', '<>', 's.licence')
      .orderBy('g.licence')
      .orderBy('g.licence_url')
      .limit(20)
      .execute();
    const { suggestions, more } = await namesakes(
      tx,
      record,
      known,
      answers,
      ownFunderId,
      currency,
    );
    const usKey = ownFunderId === null ? nameKey(workspace) : null;
    const perhapsUs =
      usKey === null ? undefined : funders.find((funder) => nameKey(funder.name) === usKey);
    const members = await deps.members(tx, [...new Set(answers.map((row) => row.updated_by))]);
    const sources = await credits(tx);
    return {
      organisationId,
      name: record.name,
      hasData: sources.length > 0,
      currency,
      numbers: record.identifiers.map(({ scheme, identifier, verified }) => ({
        scheme,
        number: identifier,
        verified,
      })),
      ...total,
      funderCount: funders.length,
      firstAwardedOn: firstOn,
      lastAwardedOn: lastOn,
      own: { grants: own.grants, amountMinor: own.amountMinor },
      perhapsUs: perhapsUs === undefined ? null : { id: perhapsUs.id, name: perhapsUs.name },
      years: Array.from({ length: Math.max(newest - oldest + 1, 0) }, (_, index) => {
        const year = oldest + index;
        return {
          year,
          name: yearName(year, yearStart),
          grants: num(years.get(year)?.grants),
          amountMinor: num(years.get(year)?.amount),
        };
      }),
      funders: funders.slice(0, MOST_FUNDERS).map((row) => ({
        id: row.id,
        name: row.name,
        grants: num(row.grants),
        amountMinor: num(row.amount),
        lastAwardedOn: row.last,
      })),
      alsoKnownAs: names.map(({ name, grants }) => ({ name, grants: num(grants) })),
      recent: (await summaries(others).limit(RECENT).execute()).map(summaryOf),
      suggestions,
      moreSuggestions: more,
      answers: answers.map((row): RecipientMatch => ({
        id: row.id,
        name: row.recipient_name,
        reference: row.recipient_ref,
        same: row.same,
        by: members.get(row.updated_by) ?? null,
        at: iso(row.updated_at),
      })),
      licences: licences.flatMap(({ licence, licence_url: licenceUrl }) =>
        licence === null ? [] : [{ licence, licenceUrl }],
      ),
      credits: sources,
    };
  }

  return {
    getOrganisationFunding: ({
      tx,
      context,
      input,
    }: Args<{ params: { organisationId: string } }>): Promise<OrganisationFunding> =>
      funding(tx, context, input.params.organisationId),

    listOrganisationGrants: async ({
      tx,
      context,
      input,
    }: Args<{
      params: { organisationId: string };
      query: OrganisationGrantsQuery;
    }>): Promise<OrganisationGrants> => {
      const offset = decodeCursor(input.query.cursor);
      if (offset === null) throw deps.notFound();
      const { everybody, ownFunderId } = await read(tx, context, input.params.organisationId);
      const rows = await summaries(fromOthers(everybody, ownFunderId))
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      const { items, nextCursor } = toPage(rows.map(summaryOf), offset);
      return { grants: items, nextCursor };
    },

    getOrganisationGrantsFile: async ({
      tx,
      context,
      input,
    }: Args<{ params: { organisationId: string } }>): Promise<FactsFile> => {
      const { record, everybody, ownFunderId } = await read(
        tx,
        context,
        input.params.organisationId,
      );
      const rows = await summaries(fromOthers(everybody, ownFunderId))
        .innerJoin('atlas.source_load as l', 'l.id', 'g.load_id')
        .innerJoin('atlas.source as s', 's.id', 'l.source_id')
        .select((eb) => [
          'g.grant_ref',
          'g.recipient_ref',
          's.title as source',
          eb.fn.coalesce('g.licence', 's.licence').as('licence'),
          eb
            .case()
            .when('g.licence', 'is', null)
            .then(eb.ref('s.licence_url'))
            .else(eb.ref('g.licence_url'))
            .end()
            .as('licence_url'),
        ])
        .limit(MOST_IN_FILE + 1)
        .execute();
      return grantsFile(
        record.name,
        rows.slice(0, MOST_IN_FILE).map((row) => ({
          ...summaryOf(row),
          reference: row.grant_ref,
          recipientReference: row.recipient_ref,
          source: row.source,
          licence: row.licence,
          licenceUrl: row.licence_url,
        })),
        rows.length > MOST_IN_FILE,
        await credits(tx),
      );
    },

    answerRecipient: async ({
      tx,
      context,
      input,
    }: Args<{
      params: { organisationId: string };
      body: RecipientAnswer;
    }>): Promise<OrganisationFunding> => {
      const { organisationId } = input.params;
      const { grantId, same } = input.body;
      await organisation(tx, context, organisationId);
      const recipient = await recipientOf(tx, grantId);
      if (recipient === null) throw deps.notFound();
      const before = await answerFor(tx, organisationId, recipient.named);
      const { id: by } = context.membership;
      const { id } = await atlasDb(tx)
        .insertInto('atlas.recipient_match')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          organisation_id: organisationId,
          ...recipient.named,
          recipient_name: recipient.name,
          same,
          created_by: by,
          updated_by: by,
        }))
        .onConflict((conflict) =>
          conflict.constraint('recipient_match_once').doUpdateSet({ same, updated_by: by }),
        )
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'atlas.recipient_match.made',
        entityId: id,
        changes: {
          'atlas.recipient_match.organisation_id': { after: organisationId },
          'atlas.recipient_match.same': {
            ...(before === undefined ? {} : { before: before.same }),
            after: same,
          },
        },
      });
      return funding(tx, context, organisationId);
    },

    removeRecipientAnswer: async ({
      tx,
      context,
      input,
    }: Args<{ params: { organisationId: string; matchId: string } }>): Promise<undefined> => {
      const { organisationId, matchId } = input.params;
      await organisation(tx, context, organisationId);
      const removed = await atlasDb(tx)
        .deleteFrom('atlas.recipient_match')
        .where('id', '=', matchId)
        .where('organisation_id', '=', organisationId)
        .returning(['id', 'same'])
        .executeTakeFirst();
      if (removed === undefined) throw deps.notFound();
      await context.audit.record({
        action: 'atlas.recipient_match.removed',
        entityId: removed.id,
        changes: {
          'atlas.recipient_match.organisation_id': { before: organisationId },
          'atlas.recipient_match.same': { before: removed.same },
        },
      });
      return undefined;
    },
  };
}
