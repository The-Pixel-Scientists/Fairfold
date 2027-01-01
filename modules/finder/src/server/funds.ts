// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funds a funder runs, and the organisation's own fit check on each. A
// fund's state is worked out from its dates today, so nobody has to close
// one. A fit check keeps the questions as they read that day. Its score adds
// the answers up and nothing more: what to do is a person's decision.

import {
  finderMessages,
  type FitAnswer,
  type FitCheck,
  type FitCheckInput,
  type Fund,
  type FundInput,
  type FundList,
  type FundsQuery,
  type FundState,
  type FundSummary,
  type FundUpdate,
} from '../contracts/index.ts';
import { bidRows, summaries } from './bid-rows.ts';
import {
  addDays,
  blank,
  changesBetween,
  containing,
  earlierWords,
  fieldProblem,
  finderDb,
  iso,
  num,
  numOrNull,
  takenBy,
  type Args,
  type FinderDependencies,
  type Tx,
} from './context.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';
import { readFitQuestions, readSettings } from './setup.ts';

const worth: Readonly<Record<FitAnswer, number | null>> = {
  yes: 1,
  partly: 0.5,
  no: 0,
  unsure: null,
};

/** What share of the weight said yes, out of 100. An answer nobody is sure of counts for nothing either way. */
export function fitScore(
  answers: readonly { readonly answer: FitAnswer; readonly weight: number }[],
): number | null {
  let known = 0;
  let yes = 0;
  for (const { answer, weight } of answers) {
    const share = worth[answer];
    if (share === null) continue;
    known += weight;
    yes += weight * share;
  }
  return known === 0 ? null : Math.round((yes / known) * 100);
}

/** Where a fund is in its dates on a day. */
export function fundState(
  fund: { readonly opensOn: string | null; readonly closesOn: string | null },
  today: string,
  closingDays: number,
): FundState {
  if (fund.closesOn !== null && fund.closesOn < today) return 'closed';
  if (fund.opensOn !== null && fund.opensOn > today) return 'later';
  if (fund.closesOn === null) return 'all_year';
  return fund.closesOn <= addDays(today, closingDays) ? 'closing' : 'open';
}

const fundRows = (tx: Tx) =>
  finderDb(tx)
    .selectFrom('finder.fund as f')
    .innerJoin('finder.funder as r', 'r.id', 'f.funder_id')
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('finder.fit_check as c')
          .select(['c.score', 'c.ruled_out', 'c.decision', 'c.created_at'])
          .whereRef('c.fund_id', '=', 'f.id')
          .orderBy('c.created_at', 'desc')
          .orderBy('c.id', 'desc')
          .limit(1)
          .as('fit'),
      (join) => join.onTrue(),
    )
    .select((eb) => [
      'f.id',
      'f.funder_id',
      'r.name as funder',
      'f.name',
      'f.about',
      'f.link',
      'f.currency',
      'f.smallest_minor',
      'f.largest_minor',
      eb.cast<string | null>('f.opens_on', 'text').as('opens_on'),
      eb.cast<string | null>('f.closes_on', 'text').as('closes_on'),
      eb.cast<string | null>('f.decision_on', 'text').as('decision_on'),
      'f.archived_at',
      'f.updated_at',
      'fit.score',
      'fit.ruled_out',
      'fit.decision',
      'fit.created_at as checked_at',
      eb
        .selectFrom('finder.bid as b')
        .select((of) => of.fn.countAll<string>().as('bids'))
        .whereRef('b.fund_id', '=', 'f.id')
        .where('b.state', 'in', ['preparing', 'sent'])
        .as('open_bids'),
    ]);
type FundRow = Awaited<ReturnType<ReturnType<typeof fundRows>['execute']>>[number];

const summaryOf =
  (today: string, closingDays: number) =>
  (row: FundRow): FundSummary => ({
    id: row.id,
    funder: { id: row.funder_id, name: row.funder },
    name: row.name,
    currency: row.currency,
    smallestMinor: numOrNull(row.smallest_minor),
    largestMinor: numOrNull(row.largest_minor),
    opensOn: row.opens_on,
    closesOn: row.closes_on,
    decisionOn: row.decision_on,
    state: fundState({ opensOn: row.opens_on, closesOn: row.closes_on }, today, closingDays),
    archived: row.archived_at !== null,
    fit:
      row.checked_at === null
        ? null
        : {
            score: row.score,
            ruledOut: row.ruled_out ?? false,
            decision: row.decision as FitCheck['decision'],
            at: iso(row.checked_at),
          },
    openBids: num(row.open_bids),
  });

/** A funder's funds, the ones still followed first, soonest closing first. */
export async function fundsOf(
  tx: Tx,
  deps: FinderDependencies,
  funderId: string,
): Promise<FundSummary[]> {
  const rows = await fundRows(tx)
    .where('f.funder_id', '=', funderId)
    .orderBy((eb) => eb('f.archived_at', 'is not', null))
    .orderBy('f.closes_on', (order) => order.asc().nullsLast())
    .orderBy('f.name')
    .limit(200)
    .execute();
  const { closingDays } = await readSettings(tx);
  return rows.map(summaryOf(await deps.today(tx), closingDays));
}

export function fundHandlers(deps: FinderDependencies) {
  const problem = fieldProblem(deps);

  const naming = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (takenBy(error) !== 'fund_name') throw error;
      throw deps.refuse(409, finderMessages.nameTaken, [
        { field: 'body.name', message: finderMessages.nameTaken },
      ]);
    }
  };

  const columnsOf = (fund: Omit<FundInput, 'funderId'>) => ({
    name: fund.name,
    about: blank(fund.about),
    link: blank(fund.link),
    currency: fund.currency,
    smallest_minor: fund.smallestMinor,
    largest_minor: fund.largestMinor,
    opens_on: fund.opensOn,
    closes_on: fund.closesOn,
    decision_on: fund.decisionOn,
  });

  const checksOf = async (tx: Tx, fundId: string): Promise<FitCheck[]> => {
    const rows = await finderDb(tx)
      .selectFrom('finder.fit_check')
      .select([
        'id',
        'answers',
        'score',
        'ruled_out',
        'decision',
        'note',
        'created_at',
        'created_by',
      ])
      .where('fund_id', '=', fundId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(50)
      .execute();
    const names = await deps.members(tx, [...new Set(rows.map((row) => row.created_by))]);
    return rows.map((row) => ({
      id: row.id,
      score: row.score,
      ruledOut: row.ruled_out,
      decision: row.decision as FitCheck['decision'],
      at: iso(row.created_at),
      by: names.get(row.created_by) ?? null,
      note: row.note,
      // Written by checkFit() below, in this shape and no other.
      answers: row.answers as unknown as FitCheck['answers'],
    }));
  };

  const readFund = async (tx: Tx, fundId: string): Promise<Fund> => {
    const row = await fundRows(tx).where('f.id', '=', fundId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const { closingDays } = await readSettings(tx);
    const bids = await bidRows(tx)
      .where('b.fund_id', '=', fundId)
      .orderBy('b.created_at', 'desc')
      .limit(50)
      .execute();
    return {
      ...summaryOf(await deps.today(tx), closingDays)(row),
      updatedAt: iso(row.updated_at),
      about: row.about,
      link: row.link,
      checks: await checksOf(tx, fundId),
      bids: await summaries(tx, deps, bids),
    };
  };

  return {
    readFund,

    listFunds: async ({ tx, input }: Args<{ query: FundsQuery }>): Promise<FundList> => {
      const { search, show = 'open', decision, funder, cursor } = input.query;
      const offset = decodeCursor(cursor);
      if (offset === null) throw problem('cursor', finderMessages.choice);
      const today = await deps.today(tx);
      const { closingDays } = await readSettings(tx);
      const matching = fundRows(tx).where((eb) => {
        const day = (value: string) => eb.cast<Date>(eb.val(value), 'date');
        const started = eb.or([eb('f.opens_on', 'is', null), eb('f.opens_on', '<=', day(today))]);
        const going = eb.or([eb('f.closes_on', 'is', null), eb('f.closes_on', '>=', day(today))]);
        const shown = {
          open: [started, going],
          closing: [
            started,
            eb('f.closes_on', '>=', day(today)),
            eb('f.closes_on', '<=', day(addDays(today, closingDays))),
          ],
          later: [eb('f.opens_on', '>', day(today))],
          closed: [eb('f.closes_on', '<', day(today))],
          archived: [],
        }[show];
        return eb.and([
          show === 'archived'
            ? eb.or([eb('f.archived_at', 'is not', null), eb('r.archived_at', 'is not', null)])
            : eb.and([eb('f.archived_at', 'is', null), eb('r.archived_at', 'is', null)]),
          ...shown,
          ...(funder === undefined ? [] : [eb('f.funder_id', '=', funder)]),
          ...(decision === undefined
            ? []
            : [
                decision === 'none'
                  ? eb('fit.decision', 'is', null)
                  : eb('fit.decision', '=', decision),
              ]),
          ...(search === undefined || search === ''
            ? []
            : [
                eb.or([
                  eb('f.name', '~*', containing(search)),
                  eb('r.name', '~*', containing(search)),
                ]),
              ]),
        ]);
      });
      const { total } = await matching
        .clearSelect()
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow();
      const rows = await matching
        .orderBy('f.closes_on', (order) =>
          show === 'closed' ? order.desc() : order.asc().nullsLast(),
        )
        .orderBy('f.name')
        .orderBy('f.id')
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      return { ...toPage(rows.map(summaryOf(today, closingDays)), offset), total: num(total) };
    },

    getFund: ({ tx, input }: Args<{ params: { fundId: string } }>) =>
      readFund(tx, input.params.fundId),

    addFund: async ({ tx, context, input }: Args<{ body: FundInput }>): Promise<Fund> => {
      const { funderId, ...fund } = input.body;
      const funder = await finderDb(tx)
        .selectFrom('finder.funder')
        .select('id')
        .where('id', '=', funderId)
        .executeTakeFirst();
      if (funder === undefined) throw problem('funderId', finderMessages.funder);
      const by = context.membership.id;
      const { id } = await naming(() =>
        finderDb(tx)
          .insertInto('finder.fund')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            funder_id: funderId,
            ...columnsOf(fund),
            created_by: by,
            updated_by: by,
          }))
          .returning('id')
          .executeTakeFirstOrThrow(),
      );
      await context.audit.record({ action: 'finder.fund.added', entityId: id });
      return readFund(tx, id);
    },

    updateFund: async ({
      tx,
      context,
      input,
    }: Args<{ params: { fundId: string }; body: FundUpdate }>): Promise<Fund> => {
      const { fundId } = input.params;
      const { archived, ...fund } = input.body;
      const before = await readFund(tx, fundId);
      const after = columnsOf(fund);
      await naming(() =>
        finderDb(tx)
          .updateTable('finder.fund')
          .set((eb) => ({
            ...after,
            archived_at: archived ? eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])) : null,
            updated_by: context.membership.id,
          }))
          .where('id', '=', fundId)
          .execute(),
      );
      const changes = changesBetween(
        'finder.fund',
        {
          ...columnsOf({ ...before, about: before.about ?? '', link: before.link ?? '' }),
          archived_at: before.archived,
        },
        { ...after, archived_at: archived },
        [
          'name',
          'link',
          'currency',
          'smallest_minor',
          'largest_minor',
          'opens_on',
          'closes_on',
          'decision_on',
        ],
      );
      if (Object.keys(changes).length > 0) {
        await context.audit.record({
          action: 'finder.fund.changed',
          entityId: fundId,
          changes,
          earlier: earlierWords('finder.fund', before, after, ['about']),
        });
      }
      return readFund(tx, fundId);
    },

    checkFit: async ({
      tx,
      context,
      input,
    }: Args<{ params: { fundId: string }; body: FitCheckInput }>): Promise<Fund> => {
      const { fundId } = input.params;
      const { answers, decision, note } = input.body;
      await readFund(tx, fundId);
      const asked = (await readFitQuestions(tx)).filter(({ archived }) => !archived);
      const given = new Map(answers.map((answer) => [answer.questionId, answer]));
      if (
        given.size !== answers.length ||
        given.size !== asked.length ||
        asked.some(({ id }) => !given.has(id))
      ) {
        throw deps.refuse(409, finderMessages.fitAnswers);
      }
      const kept: FitCheck['answers'] = asked.map(({ id, question, weight, must }) => ({
        questionId: id,
        question,
        weight,
        must,
        answer: given.get(id)?.answer ?? 'unsure',
        note: blank(given.get(id)?.note ?? ''),
      }));
      const score = fitScore(kept);
      const ruledOut = kept.some(({ must, answer }) => must && answer === 'no');
      await finderDb(tx)
        .insertInto('finder.fit_check')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          fund_id: fundId,
          answers: JSON.stringify(kept),
          score,
          ruled_out: ruledOut,
          decision,
          note: blank(note),
          created_by: context.membership.id,
        }))
        .execute();
      await context.audit.record({
        action: 'finder.fund.checked',
        entityId: fundId,
        changes: {
          'finder.fit_check.decision': { after: decision },
          'finder.fit_check.score': { after: score },
        },
      });
      return readFund(tx, fundId);
    },
  };
}
