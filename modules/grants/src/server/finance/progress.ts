// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What needs somebody on each live grant, and one answer from its latest
// report (contracts/finance/progress.ts). The register (register.ts) builds
// each grant; this adds what only this page reads, one query for each table,
// so the cost grows with the number of grants and not with round trips.

import {
  answerWords,
  canSee,
  classificationOf,
  projectAnswers,
  questionsOf,
  type Answers,
  type FormDefinition,
  type Question,
} from '@pixel-scientists/domain/forms';

import {
  grantChecks,
  MAX_PROGRESS_QUESTION,
  reportedAnswerSchema,
  riskBand,
} from '../../contracts/index.ts';
import type {
  GrantCheckCounts,
  GrantProgressRow,
  GrantRow,
  ReportedAnswer,
} from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { definitionOf } from '../reports/rows.ts';

type ProgressTables = {
  'grants.award_condition': { application_id: string; payment_id: string | null; state: string };
  'grants.risk': { id: string; application_id: string };
  'grants.risk_review': {
    id: string;
    risk_id: string;
    likelihood: number;
    impact: number;
    status: string;
    created_at: Date;
  };
  'grants.progress_report': {
    id: string;
    application_id: string;
    title: string;
    state: string;
    due_on: string;
    submitted_at: Date | null;
    reviewed_at: Date | null;
    reminders: number;
    definition: FormDefinition | null;
    answers: Answers;
  };
};

const progressDb = (tx: Tx) => tx.$extendTables<ProgressTables>();

/** A live grant as the register builds it, with what the checks need. */
export interface GrantToCheck {
  readonly row: Pick<GrantRow, 'id' | 'reportsLate' | 'terms'>;
  /** Instalments neither paid nor sent to Payments. */
  readonly unsent: readonly { readonly id: string; readonly dueOn: string }[];
}

/**
 * Each grant's checks, by its id, on `day`. A payment is late as the grant's
 * page says it is: past its date, not with Payments, and not held back by a
 * condition.
 */
export async function checksOf(
  tx: Tx,
  grants: readonly GrantToCheck[],
  day: string,
): Promise<ReadonlyMap<string, GrantCheckCounts>> {
  if (grants.length === 0) return new Map();
  const db = progressDb(tx);
  const ids = grants.map(({ row }) => row.id);
  const [conditions, risks, waiting] = await Promise.all([
    db
      .selectFrom('grants.award_condition')
      .select(['application_id', 'payment_id'])
      .where('application_id', 'in', ids)
      .where('state', '=', 'open')
      .execute(),
    db
      .selectFrom('grants.risk as k')
      .innerJoin('grants.risk_review as v', 'v.risk_id', 'k.id')
      .distinctOn('k.id')
      .select(['k.id', 'k.application_id', 'v.likelihood', 'v.impact', 'v.status'])
      .where('k.application_id', 'in', ids)
      .orderBy('k.id')
      .orderBy('v.created_at', 'desc')
      .orderBy('v.id', 'desc')
      .execute(),
    db
      .selectFrom('grants.progress_report')
      .select((eb) => ['application_id', eb.fn.countAll<string>().as('reports')])
      .where('application_id', 'in', ids)
      .where('state', '=', 'submitted')
      .groupBy('application_id')
      .execute(),
  ]);
  const reportsWaiting = new Map(waiting.map((row) => [row.application_id, Number(row.reports)]));
  return new Map(
    grants.map(({ row, unsent }) => {
      const open = conditions.filter((condition) => condition.application_id === row.id);
      const due = unsent.filter(({ dueOn }) => dueOn < day);
      const heldBy = (condition: (typeof open)[number], paymentId: string) =>
        condition.payment_id === null || condition.payment_id === paymentId;
      const endsOn = row.terms?.endsOn ?? null;
      const checks: GrantCheckCounts = {
        reports_late: row.reportsLate,
        payments_late: due.filter(({ id }) => !open.some((condition) => heldBy(condition, id)))
          .length,
        conditions_late: open.filter((condition) => due.some(({ id }) => heldBy(condition, id)))
          .length,
        risks_high: risks.filter(
          (risk) =>
            risk.application_id === row.id &&
            risk.status === 'open' &&
            ['high', 'severe'].includes(riskBand(risk.likelihood * risk.impact)),
        ).length,
        past_end: endsOn !== null && endsOn < day ? 1 : 0,
        reports_to_read: reportsWaiting.get(row.id) ?? 0,
      };
      return [row.id, checks];
    }),
  );
}

/** How many of a grant's checks have anything in them. */
export const checksRaised = (checks: GrantCheckCounts): number =>
  (Object.keys(grantChecks) as (keyof GrantCheckCounts)[]).filter((key) => checks[key] > 0).length;

/** The kinds of answer that can be compared down a column. */
const COMPARED: ReadonlySet<Question['type']> = new Set([
  'single_choice',
  'dropdown',
  'multiple_choice',
  'yes_no',
  'number',
  'currency',
  'date',
]);

/** What a question is called on the page. */
const nameOf = (question: Question) => question.label.trim();

/** The questions of a report form that one answer can be shown for. */
export const comparedQuestions = (definition: FormDefinition): Question[] =>
  questionsOf(definition).filter(
    (question) =>
      COMPARED.has(question.type) &&
      canSee(question, 'staff') &&
      classificationOf(question) !== 'special_category' &&
      nameOf(question).length <= MAX_PROGRESS_QUESTION,
  );

/** An answer as the page has it, or null where it does not fit its question, as one from an older form may not. */
function reportedAnswer(question: Question, value: unknown): ReportedAnswer | null {
  const read = (() => {
    switch (question.type) {
      case 'yes_no':
        return { kind: 'yes_no', yes: value };
      case 'number':
        return { kind: 'number', number: value };
      case 'currency':
        return { kind: 'amount', ...(value as object) };
      case 'date':
        return { kind: 'date', on: value };
      default:
        return { kind: 'chosen', words: [answerWords(question, value)].flat() };
    }
  })();
  const answer = reportedAnswerSchema.safeParse(read);
  if (!answer.success) return null;
  return answer.data.kind === 'chosen' && answer.data.words.length === 0 ? null : answer.data;
}

/** A form's answer to the question of this name, or null where it has none. */
export function answerTo(
  definition: FormDefinition,
  answers: Answers,
  question: string,
): ReportedAnswer | null {
  const shown = projectAnswers(definition, answers, 'staff');
  // A form may ask the same thing twice, for two kinds of applicant: the one answered counts.
  const field = comparedQuestions(definition).find(
    (each) => nameOf(each) === question && Object.hasOwn(shown, each.id),
  );
  return field === undefined ? null : reportedAnswer(field, shown[field.id]);
}

export interface LatestReport {
  readonly title: string;
  readonly sentAt: string;
  readonly asked: boolean;
  readonly answer: ReportedAnswer | null;
}

/**
 * The latest report each grant has sent, with its answer to `question`, and
 * the questions they ask. A report sent back is left out while the grantee
 * puts it right, as is one not sent yet: what those hold is unfinished.
 */
export async function latestReports(
  tx: Tx,
  applicationIds: readonly string[],
  question: string | undefined,
): Promise<{ reports: ReadonlyMap<string, LatestReport>; questions: string[] }> {
  if (applicationIds.length === 0) return { reports: new Map(), questions: [] };
  const rows = await progressDb(tx)
    .selectFrom('grants.progress_report')
    .distinctOn('application_id')
    .select(['application_id', 'title', 'submitted_at', 'definition', 'answers'])
    .where('application_id', 'in', applicationIds)
    .where('state', 'in', ['submitted', 'accepted'])
    .where('submitted_at', 'is not', null)
    .orderBy('application_id')
    .orderBy('submitted_at', 'desc')
    .orderBy('id')
    .execute();
  // Grants of one round mostly share a report form, so each is read once.
  const read = new Map<string, FormDefinition>();
  const formOf = (row: (typeof rows)[number]) => {
    const key = JSON.stringify(row.definition);
    const definition = read.get(key) ?? definitionOf(row);
    read.set(key, definition);
    return definition;
  };
  const questions = new Set<string>();
  const reports = new Map<string, LatestReport>();
  for (const row of rows) {
    if (row.submitted_at === null) continue;
    const definition = formOf(row);
    const asks = comparedQuestions(definition).map(nameOf);
    for (const each of asks) questions.add(each);
    reports.set(row.application_id, {
      title: row.title,
      sentAt: row.submitted_at.toISOString(),
      asked: question !== undefined && asks.includes(question),
      answer: question === undefined ? null : answerTo(definition, row.answers, question),
    });
  }
  return { reports, questions: [...questions] };
}

export type OwedReports = Pick<GrantProgressRow, 'lateReport' | 'sentBack'>;

/** What each grantee still has to send: the report late the longest on `day`, and the last one sent back. */
export async function owedReports(
  tx: Tx,
  applicationIds: readonly string[],
  day: string,
): Promise<ReadonlyMap<string, OwedReports>> {
  if (applicationIds.length === 0) return new Map();
  const rows = await progressDb(tx)
    .selectFrom('grants.progress_report')
    .select((eb) => [
      'application_id',
      'title',
      eb.cast<string>('due_on', 'text').as('due_on'),
      'state',
      'reviewed_at',
      'reminders',
    ])
    .where('application_id', 'in', applicationIds)
    .where('state', 'in', ['due', 'returned'])
    .orderBy('due_on')
    .orderBy('id')
    .execute();
  const owed = new Map<string, OwedReports>();
  for (const row of rows) {
    const at = row.state === 'returned' ? (row.reviewed_at?.toISOString() ?? null) : null;
    const { lateReport, sentBack } = owed.get(row.application_id) ?? {
      lateReport: null,
      sentBack: null,
    };
    owed.set(row.application_id, {
      // They come longest due first.
      lateReport:
        lateReport ??
        (row.due_on < day
          ? { title: row.title, dueOn: row.due_on, sentBackAt: at, reminders: row.reminders }
          : null),
      sentBack:
        at !== null && (sentBack === null || at > sentBack.at)
          ? { title: row.title, at }
          : sentBack,
    });
  }
  return owed;
}
