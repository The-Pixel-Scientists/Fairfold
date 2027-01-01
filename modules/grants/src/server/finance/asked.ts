// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each application asks for (#1119). A form can ask for an amount, a
// budget, both or neither, and the two need not agree. The amount is the
// answer to the question that asks for it, and the budget is what its planned
// lines add up to. No question is marked as the amount asked for, so it is
// found by its wording, or by a table whose total must equal it.

import { canSee, questionsOf, type FormDefinition } from '@pixel-scientists/domain/forms';

import { answersUnderChange } from '../applications/kept.ts';
import { definitionOf } from '../forms/read.ts';
import type { Tx } from '../programme/tables.ts';

type Tables = {
  'grants.application': { id: string; round_id: string; form_version_id: string; answers: unknown };
  'grants.round': { id: string; currency: string };
  'grants.form_version': { id: string; definition: unknown };
  'grants.budget_line': { application_id: string; planned_minor: string };
};

const ASKS =
  /\b(ask(ing)?( us)? for|request(ed|ing)?|apply(ing)? for|(like|want|need) from us|do you need)\b/i;

/** The question whose answer is the amount asked for, or null where the form has none that is plainly it. */
export function amountQuestion(definition: FormDefinition, currency: string): string | null {
  const questions = questionsOf(definition);
  const amounts = questions.filter(
    (field) => field.type === 'currency' && field.currency === currency && canSee(field, 'staff'),
  );
  const worded = amounts.filter(({ label }) => ASKS.test(label));
  if (worded.length === 1) return worded[0]?.id ?? null;
  const compared = new Set(
    questions.flatMap((field) =>
      field.type === 'table'
        ? field.columns.flatMap((column) =>
            'mustEqual' in column && column.mustEqual !== undefined ? [column.mustEqual] : [],
          )
        : [],
    ),
  );
  const matched = amounts.filter(({ id }) => compared.has(id));
  return matched.length === 1 ? (matched[0]?.id ?? null) : null;
}

/** In minor units of the round's currency. Each is null where the application gives none. */
export interface Asked {
  readonly amount: number | null;
  readonly budget: number | null;
}

/** What an application asks for: the amount it gives, or its budget where it gives none. */
export const askedFor = ({ amount, budget }: Asked): number | null => amount ?? budget;

/** Whether an application's budget comes to something other than the amount it asks for. */
export const budgetDiffers = ({ amount, budget }: Asked): boolean =>
  amount !== null && budget !== null && amount !== budget;

function amountIn(answer: unknown, currency: string): number | null {
  if (typeof answer !== 'object' || answer === null) return null;
  const money = answer as { amountMinor?: unknown; currency?: unknown };
  return typeof money.amountMinor === 'number' && money.currency === currency
    ? money.amountMinor
    : null;
}

/** What each of these applications asks for, as it was last submitted. */
export async function amountsAsked(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<ReadonlyMap<string, Asked>> {
  if (applicationIds.length === 0) return new Map();
  const db = tx.$extendTables<Tables>();
  const forms = await db
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.form_version as f', 'f.id', 'a.form_version_id')
    .select(['f.id', 'f.definition', 'r.currency'])
    .distinctOn('f.id')
    .where('a.id', 'in', applicationIds)
    .orderBy('f.id')
    .execute();
  const submitted = await answersUnderChange(tx, applicationIds);
  const amounts = new Map<string, number>();
  for (const { id: formId, definition: stored, currency } of forms) {
    const definition = definitionOf(stored);
    const question = definition === null ? null : amountQuestion(definition, currency);
    if (question === null) continue;
    // Only the one answer is read, as a round can hold thousands of long applications.
    const rows = await db
      .selectFrom('grants.application')
      .select((eb) => [
        'id',
        eb.fn<unknown>('jsonb_extract_path', ['answers', eb.val(question)]).as('answer'),
      ])
      .where('form_version_id', '=', formId)
      .where('id', 'in', applicationIds)
      .execute();
    for (const { id, answer } of rows) {
      const kept = submitted.get(id);
      const amount = amountIn(kept === undefined ? answer : kept[question], currency);
      if (amount !== null) amounts.set(id, amount);
    }
  }
  const budgets = await db
    .selectFrom('grants.budget_line')
    .select((eb) => ['application_id', eb.fn.sum<string>('planned_minor').as('planned')])
    .where('application_id', 'in', applicationIds)
    .groupBy('application_id')
    .execute();
  const planned = new Map(budgets.map((row) => [row.application_id, Number(row.planned)]));
  return new Map(
    applicationIds.map((id) => [
      id,
      { amount: amounts.get(id) ?? null, budget: planned.get(id) ?? null },
    ]),
  );
}
