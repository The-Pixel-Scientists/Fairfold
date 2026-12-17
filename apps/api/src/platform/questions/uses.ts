// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where the question bank's questions are asked (issue 196): application
// forms and progress report forms in grants, and surveys in forms. It reads
// form definitions for `bankQuestion` and, for one question, totals the
// answers each form has had. Only totals leave: never one answer, and for a
// question whose answers are seen only in totals or are special category,
// only how many answered. A tool that is switched off adds nothing.
//
// It runs in the request's transaction, so row-level security keeps it in
// the caller's tenant. Answers are counted in the database, so a round with
// any number of applications costs one small result per form version.

import type { Transaction } from '@pixel-scientists/db';
import type { DB as FormsDB } from '@pixel-scientists/db/generated/forms';
import type { DB as GrantsDB } from '@pixel-scientists/db/generated/grants';
import { classificationOf, parseDefinition, questionsOf } from '@pixel-scientists/domain/forms';
import type { Question } from '@pixel-scientists/domain/forms';
import { moduleOn } from '@pixel-scientists/domain/platform';
import type { QuestionUse, QuestionUseKind } from '@pixel-scientists/domain/platform/questions';

type Tx = Transaction<unknown>;

type Tables = Pick<
  GrantsDB,
  'grants.form_version' | 'grants.round' | 'grants.programme' | 'grants.application'
> &
  Pick<GrantsDB, 'grants.progress_report'> &
  Pick<FormsDB, 'forms.form' | 'forms.form_version' | 'forms.response'> & {
    'app.tenant_module': { module: string; enabled: boolean };
  };

const db = (tx: Tx) => tx.$extendTables<Tables>();

/** Every bankQuestion a definition names. */
const BANKED = '$.sections[*].fields[*].bankQuestion';

/** The tools switched on for the tenant, of the two that hold forms. */
async function toolsOn(tx: Tx): Promise<{ grants: boolean; forms: boolean }> {
  const rows = await db(tx)
    .selectFrom('app.tenant_module')
    .select(['module', 'enabled'])
    .where('module', 'in', ['grants', 'forms'])
    .execute();
  const stored = (id: string) => rows.find((row) => row.module === id)?.enabled;
  return {
    grants: moduleOn('grants', stored('grants')),
    forms: moduleOn('forms', stored('forms')),
  };
}

export interface UseCounts {
  applicationForms: number;
  reportForms: number;
  surveys: number;
}

/**
 * How many forms of each kind name each banked question, by the question's
 * id, and how many forms name any.
 */
export async function useCounts(
  tx: Tx,
): Promise<{ byQuestion: Map<string, UseCounts>; forms: number }> {
  const on = await toolsOn(tx);
  const found = new Map<string, Record<QuestionUseKind, Set<string>>>();
  const add = (kind: QuestionUseKind, form: string, bank: unknown) => {
    if (typeof bank !== 'string') return;
    const entry = found.get(bank) ?? {
      application: new Set<string>(),
      report: new Set<string>(),
      survey: new Set<string>(),
    };
    entry[kind].add(form);
    found.set(bank, entry);
  };
  if (on.grants) {
    const versions = await db(tx)
      .selectFrom('grants.form_version')
      .select((eb) => [
        'round_id',
        eb.fn<unknown>('jsonb_path_query', ['definition', eb.val(BANKED)]).as('bank'),
      ])
      .where('definition', 'is not', null)
      .execute();
    for (const row of versions) add('application', row.round_id, row.bank);
    const reports = await db(tx)
      .selectFrom('grants.round')
      .select((eb) => [
        'id',
        eb.fn<unknown>('jsonb_path_query', ['report_form', eb.val(BANKED)]).as('bank'),
      ])
      .where('report_form', 'is not', null)
      .execute();
    for (const row of reports) add('report', row.id, row.bank);
  }
  if (on.forms) {
    const surveys = await db(tx)
      .selectFrom('forms.form_version')
      .select((eb) => [
        'form_id',
        eb.fn<unknown>('jsonb_path_query', ['definition', eb.val(BANKED)]).as('bank'),
      ])
      .where('definition', 'is not', null)
      .execute();
    for (const row of surveys) add('survey', row.form_id, row.bank);
  }
  const forms = new Set(
    [...found.values()].flatMap((sets) =>
      (Object.keys(sets) as QuestionUseKind[]).flatMap((kind) =>
        [...sets[kind]].map((form) => `${kind}:${form}`),
      ),
    ),
  );
  const byQuestion = new Map(
    [...found].map(([bank, sets]) => [
      bank,
      {
        applicationForms: sets.application.size,
        reportForms: sets.report.size,
        surveys: sets.survey.size,
      },
    ]),
  );
  return { byQuestion, forms: forms.size };
}

/** The id of the question in a definition that was added from the bank's question, if any. */
function fieldFor(definition: unknown, bank: string): string | undefined {
  const parsed = parseDefinition(definition);
  if (!parsed.success) return undefined;
  return questionsOf(parsed.data).find((field) => field.bankQuestion === bank)?.id;
}

/** Finds definitions that hold the question: `{"sections":[{"fields":[{"bankQuestion":id}]}]}`. */
const holding = (bank: string) =>
  JSON.stringify({ sections: [{ fields: [{ bankQuestion: bank }] }] });

/** Totals answers of one kind of question, from rows that each hold an answer value. */
interface Totals {
  answered: number;
  counts: Map<string, number>;
  total: number;
}

const emptyTotals = (): Totals => ({ answered: 0, counts: new Map(), total: 0 });

/** Adds `count` rows that gave `value` (a JSON answer as stored) to the totals. */
function addValue(totals: Totals, question: Question, value: unknown, count: number) {
  if (value === null || value === undefined) return;
  if (!BY_VALUE.has(question.type)) {
    if (value !== 'null') totals.answered += count;
    return;
  }
  if (typeof value === 'string' && value.trim() === '') return;
  if (Array.isArray(value)) {
    if (value.length === 0) return;
    if (question.type === 'multiple_choice') {
      for (const item of value) {
        if (typeof item === 'string')
          totals.counts.set(item, (totals.counts.get(item) ?? 0) + count);
      }
    }
    totals.answered += count;
    return;
  }
  totals.answered += count;
  if (question.type === 'yes_no' && typeof value === 'boolean') {
    const key = value ? 'yes' : 'no';
    totals.counts.set(key, (totals.counts.get(key) ?? 0) + count);
  } else if (
    (question.type === 'single_choice' || question.type === 'dropdown') &&
    typeof value === 'string'
  ) {
    totals.counts.set(value, (totals.counts.get(value) ?? 0) + count);
  } else if (question.type === 'number' && typeof value === 'number') {
    totals.total += value * count;
  } else if (question.type === 'currency' && typeof value === 'object') {
    const amount = (value as { amountMinor?: unknown }).amountMinor;
    if (typeof amount === 'number') totals.total += amount * count;
  }
}

/** How the totals for a question show: its options counted, or the sum, or neither. */
function shaped(question: Question, totals: Totals) {
  const hidden =
    question.audiences === 'aggregate_only' || classificationOf(question) === 'special_category';
  const options = (() => {
    if (hidden) return null;
    if (question.type === 'yes_no') {
      return [
        { value: 'yes', label: 'Yes', count: totals.counts.get('yes') ?? 0 },
        { value: 'no', label: 'No', count: totals.counts.get('no') ?? 0 },
      ];
    }
    if (
      question.type === 'single_choice' ||
      question.type === 'dropdown' ||
      question.type === 'multiple_choice'
    ) {
      return question.options.map((option) => ({
        value: option.value,
        label: option.label,
        count: totals.counts.get(option.value) ?? 0,
      }));
    }
    return null;
  })();
  const total =
    !hidden && (question.type === 'number' || question.type === 'currency') ? totals.total : null;
  return { answered: totals.answered, options, total };
}

/**
 * The question types whose answers are counted by value. Any other is
 * counted by the JSON type of its answer alone, so no text leaves the
 * database: 'null' is no answer, anything else is one.
 */
const BY_VALUE = new Set<Question['type']>([
  'yes_no',
  'single_choice',
  'dropdown',
  'multiple_choice',
  'number',
  'currency',
]);

/** One row per distinct answer, with how many gave it. */
type Grouped = { value: unknown; count: number | string | bigint }[];

const addGrouped = (totals: Totals, question: Question, rows: Grouped) => {
  for (const row of rows) addValue(totals, question, row.value, Number(row.count));
};

/**
 * Every form that asks the banked question, with the totals of its answers.
 * `canRead` says which tools' answers the member may read: a form in another
 * is listed without figures.
 */
export async function questionUses(
  tx: Tx,
  bank: string,
  question: Question,
  canRead: { grants: boolean; forms: boolean },
): Promise<QuestionUse[]> {
  const on = await toolsOn(tx);
  const uses: QuestionUse[] = [];
  const contains = holding(bank);

  if (on.grants) {
    const versions = await db(tx)
      .selectFrom('grants.form_version as v')
      .innerJoin('grants.round as r', 'r.id', 'v.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select(['v.id', 'v.round_id', 'v.definition', 'r.title', 'p.title as programme'])
      .where((eb) => eb('v.definition', '@>', eb.val(contains)))
      .orderBy('r.opens_at', 'desc')
      .orderBy('v.version')
      .execute();
    const rounds = new Map<string, { title: string; programme: string; totals: Totals }>();
    for (const version of versions) {
      const field = fieldFor(version.definition, bank);
      if (field === undefined) continue;
      const round = rounds.get(version.round_id) ?? {
        title: version.title,
        programme: version.programme,
        totals: emptyTotals(),
      };
      rounds.set(version.round_id, round);
      if (!canRead.grants) continue;
      const rows = await db(tx)
        .selectFrom((eb) =>
          eb
            .selectFrom('grants.application')
            .select((inner) => {
              const value = inner.fn<unknown>('jsonb_extract_path', ['answers', inner.val(field)]);
              const kept = BY_VALUE.has(question.type) ? value : inner.fn('jsonb_typeof', [value]);
              return kept.as('value');
            })
            .where('form_version_id', '=', version.id)
            .where('submitted_at', 'is not', null)
            .as('a'),
        )
        .select((eb) => ['a.value', eb.fn.countAll<string>().as('count')])
        .groupBy('a.value')
        .execute();
      addGrouped(round.totals, question, rows);
    }
    for (const [id, round] of rounds) {
      uses.push({
        kind: 'application',
        id,
        title: round.title,
        programme: round.programme,
        figures: canRead.grants,
        ...shaped(question, round.totals),
      });
    }

    const reportRounds = await db(tx)
      .selectFrom('grants.round as r')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select(['r.id', 'r.title', 'r.report_form', 'p.title as programme'])
      .where((eb) => eb('r.report_form', '@>', eb.val(contains)))
      .orderBy('r.opens_at', 'desc')
      .execute();
    for (const round of reportRounds) {
      const field = fieldFor(round.report_form, bank);
      if (field === undefined) continue;
      const totals = emptyTotals();
      if (canRead.grants) {
        const rows = await db(tx)
          .selectFrom((eb) =>
            eb
              .selectFrom('grants.progress_report as pr')
              .innerJoin('grants.application as a', 'a.id', 'pr.application_id')
              .select((inner) => {
                const value = inner.fn<unknown>('jsonb_extract_path', [
                  'pr.answers',
                  inner.val(field),
                ]);
                const kept = BY_VALUE.has(question.type)
                  ? value
                  : inner.fn('jsonb_typeof', [value]);
                return kept.as('value');
              })
              .where('a.round_id', '=', round.id)
              .where('pr.submitted_at', 'is not', null)
              .as('a'),
          )
          .select((eb) => ['a.value', eb.fn.countAll<string>().as('count')])
          .groupBy('a.value')
          .execute();
        addGrouped(totals, question, rows);
      }
      uses.push({
        kind: 'report',
        id: round.id,
        title: round.title,
        programme: round.programme,
        figures: canRead.grants,
        ...shaped(question, totals),
      });
    }
  }

  if (on.forms) {
    const versions = await db(tx)
      .selectFrom('forms.form_version as v')
      .innerJoin('forms.form as f', 'f.id', 'v.form_id')
      .select(['v.id', 'v.form_id', 'v.definition', 'f.title'])
      .where((eb) => eb('v.definition', '@>', eb.val(contains)))
      .orderBy('f.created_at', 'desc')
      .orderBy('v.version')
      .execute();
    const forms = new Map<string, { title: string; totals: Totals }>();
    for (const version of versions) {
      const field = fieldFor(version.definition, bank);
      if (field === undefined) continue;
      const form = forms.get(version.form_id) ?? { title: version.title, totals: emptyTotals() };
      forms.set(version.form_id, form);
      if (!canRead.forms) continue;
      const rows = await db(tx)
        .selectFrom((eb) =>
          eb
            .selectFrom('forms.response')
            .select((inner) => {
              const value = inner.fn<unknown>('jsonb_extract_path', ['answers', inner.val(field)]);
              const kept = BY_VALUE.has(question.type) ? value : inner.fn('jsonb_typeof', [value]);
              return kept.as('value');
            })
            .where('form_version_id', '=', version.id)
            .where('status', '=', 'submitted')
            .where('spam_marked_at', 'is', null)
            .as('a'),
        )
        .select((eb) => ['a.value', eb.fn.countAll<string>().as('count')])
        .groupBy('a.value')
        .execute();
      addGrouped(form.totals, question, rows);
    }
    for (const [id, form] of forms) {
      uses.push({
        kind: 'survey',
        id,
        title: form.title,
        programme: null,
        figures: canRead.forms,
        ...shaped(question, form.totals),
      });
    }
  }
  return uses;
}
