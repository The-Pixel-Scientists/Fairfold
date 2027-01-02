// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One bid with everything on it, and what stands between it and being sent.

import { countCharacters, countWords } from '@pixel-scientists/domain/forms';

import type {
  Bid,
  BidFile,
  BidGap,
  BidNote,
  BidQuestion,
  BidReport,
  BudgetLine,
  Limit,
  StageKind,
} from '../contracts/index.ts';
import { bidRows, summaryOf } from './bid-rows.ts';
import {
  daysBetween,
  finderDb,
  iso,
  num,
  numOrNull,
  type FinderContext,
  type FinderDependencies,
  type Tx,
} from './context.ts';
import { fileViews } from './files.ts';
import { budgetTime } from './last-changes.ts';
import { readSettings } from './setup.ts';
import { readSignOff, signOffRequired, type PutForward } from './sign-off.ts';

/** Whether an answer is longer than the funder allows. */
export const tooLong = (answer: string | null, limit: Limit): boolean =>
  answer !== null &&
  limit !== null &&
  (limit.kind === 'words' ? countWords(answer) : countCharacters(answer)) > limit.count;

export async function readQuestions(tx: Tx, bidId: string): Promise<BidQuestion[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.bid_question as q')
    .leftJoin('finder.answer_version as v', 'v.id', 'q.answer_version_id')
    .leftJoin('finder.answer as a', 'a.id', 'v.answer_id')
    .select((eb) => [
      'q.id',
      'q.question',
      'q.limit_kind',
      'q.limit_count',
      'q.answer',
      'q.ready',
      'q.updated_at',
      'a.id as from_id',
      'a.title as from_title',
      'v.id as version_id',
      'v.number',
      eb
        .selectFrom('finder.answer_version as n')
        .select((of) => of.fn.max('n.number').as('newest'))
        .whereRef('n.answer_id', '=', 'v.answer_id')
        .as('newest'),
    ])
    .where('q.bid_id', '=', bidId)
    .orderBy('q.position')
    .orderBy('q.created_at')
    .orderBy('q.id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    question: row.question,
    limit:
      row.limit_kind === null || row.limit_count === null
        ? null
        : { kind: row.limit_kind as NonNullable<Limit>['kind'], count: row.limit_count },
    answer: row.answer,
    ready: row.ready,
    updatedAt: iso(row.updated_at),
    from:
      row.from_id === null || row.version_id === null || row.number === null
        ? null
        : {
            id: row.from_id,
            name: row.from_title ?? '',
            versionId: row.version_id,
            version: row.number,
            newer: num(row.newest) > row.number,
          },
  }));
}

export async function readBudget(tx: Tx, bidId: string): Promise<BudgetLine[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.budget_line as l')
    .leftJoin('finder.choice as h', 'h.id', 'l.heading_id')
    .select([
      'l.heading_id',
      'h.name as heading',
      'l.what',
      'l.year',
      'l.paid_by',
      'l.amount_minor',
    ])
    .where('l.bid_id', '=', bidId)
    .orderBy('l.position')
    .execute();
  return rows.map((row) => ({
    heading: row.heading_id === null ? null : { id: row.heading_id, name: row.heading ?? '' },
    what: row.what,
    year: row.year,
    paidBy: row.paid_by as BudgetLine['paidBy'],
    amountMinor: num(row.amount_minor),
  }));
}

/** What a bid says now, to put forward or to hold against what was. Null while it asks for no amount. */
export function putForward(
  bid: Pick<Bid, 'currency' | 'askedMinor' | 'funder' | 'fund'>,
  questions: readonly BidQuestion[],
  budget: readonly BudgetLine[],
): PutForward | null {
  const { currency, askedMinor, funder, fund } = bid;
  if (askedMinor === null) return null;
  return {
    funderId: funder.id,
    fundId: fund?.id ?? null,
    currency,
    askedMinor,
    questions: questions.map(({ question, answer }) => ({ question, answer })),
    budget: budget.map(({ what, year, paidBy, amountMinor }) => ({
      what,
      year,
      paidBy,
      amountMinor,
    })),
  };
}

function gapsOf(
  bid: Pick<Bid, 'currency' | 'askedMinor' | 'deadlineOn' | 'questions' | 'budget' | 'signOff'> & {
    state: StageKind;
  },
  fund: { currency: string | null; largestMinor: number | null; closesOn: string | null },
): BidGap[] {
  if (bid.state !== 'preparing') return [];
  const gaps: BidGap[] = [];
  if (bid.askedMinor === null) gaps.push('no_amount');
  // Amounts in two currencies are not held against each other: no rate here is the funder's.
  if (
    bid.askedMinor !== null &&
    fund.largestMinor !== null &&
    bid.currency === fund.currency &&
    bid.askedMinor > fund.largestMinor
  ) {
    gaps.push('over_fund_limit');
  }
  if (bid.deadlineOn !== null && fund.closesOn !== null && bid.deadlineOn > fund.closesOn) {
    gaps.push('after_fund_closes');
  }
  if (bid.questions.some(({ ready }) => !ready)) gaps.push('questions_not_ready');
  if (bid.questions.some(({ answer, limit }) => tooLong(answer, limit))) {
    gaps.push('answer_too_long');
  }
  const asked = bid.budget
    .filter(({ paidBy }) => paidBy === 'funder')
    .reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  if (bid.budget.length > 0 && bid.askedMinor !== null && asked !== bid.askedMinor) {
    gaps.push('budget_differs');
  }
  if (bid.signOff.required && bid.signOff.state !== 'signed_off') gaps.push('sign_off');
  return gaps;
}

export async function readBid(
  tx: Tx,
  deps: FinderDependencies,
  member: FinderContext['membership'],
  bidId: string,
): Promise<Bid> {
  const row = await bidRows(tx)
    .leftJoin('finder.choice as c', 'c.id', 'b.reason_id')
    .select((eb) => [
      'b.summary',
      eb.cast<string | null>('b.starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('b.ends_on', 'text').as('ends_on'),
      'b.created_at',
      'b.updated_at',
      'b.questions_changed_at',
      'f.currency as fund_currency',
      'f.largest_minor as fund_largest',
      eb.cast<string | null>('f.closes_on', 'text').as('fund_closes_on'),
      'b.reason_id',
      'c.name as reason',
      'b.feedback',
      'b.learned',
    ])
    .where('b.id', '=', bidId)
    .executeTakeFirst();
  if (row === undefined) throw deps.notFound();
  const db = finderDb(tx);
  const today = await deps.today(tx);
  const notes = await db
    .selectFrom('finder.bid_note')
    .select(['id', 'body', 'created_by', 'created_at'])
    .where('bid_id', '=', bidId)
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .limit(200)
    .execute();
  const files = await db
    .selectFrom('finder.bid_file')
    .select(['id', 'file_id', 'what', 'created_by'])
    .where('bid_id', '=', bidId)
    .where('removed_at', 'is', null)
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute();
  const reports = await db
    .selectFrom('finder.bid_report')
    .select((eb) => [
      'id',
      'updated_at',
      'name',
      eb.cast<string>('due_on', 'text').as('due_on'),
      eb.cast<string | null>('sent_on', 'text').as('sent_on'),
    ])
    .where('bid_id', '=', bidId)
    .orderBy('due_on')
    .orderBy('name')
    .execute();
  const names = await deps.members(tx, [
    ...new Set([row.owner_id, ...[...notes, ...files].map((part) => part.created_by)]),
  ]);
  const views = await fileViews(
    tx,
    files.map((file) => file.file_id),
  );
  const summary = summaryOf(row, today, names);
  const questions = await readQuestions(tx, bidId);
  const budget = await readBudget(tx, bidId);
  const state = row.state as StageKind;
  const required = signOffRequired(
    await readSettings(tx),
    summary,
    (await deps.books(tx)).currency,
  );
  const signOff = await readSignOff(
    tx,
    deps,
    member,
    { id: bidId, state },
    putForward(summary, questions, budget),
    required,
  );
  return {
    ...summary,
    summary: row.summary,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    questions,
    questionsUpdatedAt: iso(row.questions_changed_at),
    budget,
    budgetUpdatedAt: iso(await budgetTime(tx, bidId)),
    signOff,
    gaps: gapsOf(
      { ...summary, state, questions, budget, signOff },
      {
        currency: row.fund_currency,
        largestMinor: numOrNull(row.fund_largest),
        closesOn: row.fund_closes_on,
      },
    ),
    reason: row.reason_id === null ? null : { id: row.reason_id, name: row.reason ?? '' },
    feedback: row.feedback,
    learned: row.learned,
    reports: reports.map((report): BidReport => ({
      id: report.id,
      updatedAt: iso(report.updated_at),
      name: report.name,
      dueOn: report.due_on,
      sentOn: report.sent_on,
      daysLeft: report.sent_on === null ? daysBetween(today, report.due_on) : null,
    })),
    files: files.flatMap((file): BidFile[] => {
      const view = views.get(file.file_id);
      return view === undefined
        ? []
        : [{ id: file.id, what: file.what, file: view, by: names.get(file.created_by) ?? null }];
    }),
    notes: notes.map((note): BidNote => ({
      id: note.id,
      body: note.body,
      by: names.get(note.created_by) ?? null,
      at: iso(note.created_at),
    })),
  };
}
