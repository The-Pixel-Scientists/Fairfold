// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A project budget as its page holds it, and the request it becomes. A year
// is held as typed and an amount as the amount box gives it: an amount in
// pence, what was typed when it is not an amount, or null when the box is
// empty. A problem is named by the id of its box: `line-2-plannedMinor`.

import { ProblemError } from '@pixel-scientists/domain/api';
import { fieldForIssue, messageForIssue, messages } from '@pixel-scientists/domain/platform';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import { applicantBudgetInputSchema, financeMessages } from '@pixel-scientists/grants/contracts';
import type { ApplicantBudget, ApplicantBudgetInput } from '@pixel-scientists/grants/contracts';

export interface LineDraft {
  /** Keeps a row's place while its text changes. */
  key: string;
  category: string;
  year: string;
  /** '' for the whole year. */
  quarter: string;
  plannedMinor: unknown;
}

export const LINE_BOXES = ['category', 'year', 'quarter', 'plannedMinor'] as const;

export const lineBox = (index: number, box: string) => `line-${String(index)}-${box}`;

export const lineDraftsOf = (lines: ApplicantBudget['lines'], currency: string): LineDraft[] =>
  lines.map((line, index) => ({
    key: `saved-${String(index)}`,
    category: line.category,
    year: String(line.year),
    quarter: line.quarter === null ? '' : String(line.quarter),
    plannedMinor: { amountMinor: line.plannedMinor, currency },
  }));

/** `body.lines.2.plannedMinor` is the box for the third line's amount. */
export function lineBoxFor(field: string): string {
  const [, index, box = 'category'] = /^body\.lines\.(\d+)\.?(\w+)?/.exec(field) ?? [];
  return index === undefined ? 'add-line' : lineBox(Number(index), box);
}

/** "Q1 2027", or "2027" for the whole year. */
export const periodOf = ({ year, quarter }: { year: number; quarter: number | null }) =>
  quarter === null ? String(year) : `Quarter ${String(quarter)}, ${String(year)}`;

/** The pence an amount box holds, or undefined when it holds no amount. */
function penceOf(value: unknown): number | undefined {
  if (typeof value === 'object' && value !== null && 'amountMinor' in value) {
    const { amountMinor } = value;
    if (typeof amountMinor === 'number') return amountMinor;
  }
  return undefined;
}

/** What the lines typed so far add up to, leaving out any box that holds no amount. */
export const totalOf = (drafts: readonly LineDraft[]): number =>
  drafts.reduce((total, draft) => total + (penceOf(draft.plannedMinor) ?? 0), 0);

/**
 * The request for a budget, or a refusal naming everything wrong with it:
 * each box that cannot become part of one, in words about that box, then
 * what the contract's own checks find in the rest, which the API would find
 * too. Problems are in the order of the page.
 */
export function budgetBody(drafts: readonly LineDraft[]): ApplicantBudgetInput {
  const problems: FieldProblem[] = [];
  const lines = drafts.map((draft, index) => {
    const at = (box: string) => `body.lines.${String(index)}.${box}`;
    const year = /^\d{4}$/.test(draft.year.trim()) ? Number(draft.year) : undefined;
    if (year === undefined) problems.push({ field: at('year'), message: financeMessages.year });
    const plannedMinor = penceOf(draft.plannedMinor);
    if (plannedMinor === undefined) {
      problems.push({ field: at('plannedMinor'), message: financeMessages.amount });
    }
    return {
      category: draft.category,
      year: year ?? 2000,
      quarter: draft.quarter === '' ? null : Number(draft.quarter),
      plannedMinor: plannedMinor ?? 0,
    };
  });
  const body = { lines };
  const covered = new Set(problems.map(({ field }) => field));
  for (const issue of applicantBudgetInputSchema.safeParse(body).error?.issues ?? []) {
    const field = fieldForIssue('body', issue);
    if (!covered.has(field)) problems.push({ field, message: messageForIssue(issue) });
  }
  if (problems.length > 0) {
    const rank = (field: string) => {
      const [, index = '0', box = ''] = /^body\.lines\.(\d+)\.(\w+)/.exec(field) ?? [];
      return Number(index) * 10 + Math.max(LINE_BOXES.indexOf(box as 'category'), 0);
    };
    throw new ProblemError(400, messages.fixFields, {
      errors: problems
        .sort((a, b) => rank(a.field) - rank(b.field))
        .map(({ field, message }) => ({ field: lineBoxFor(field), message })),
    });
  }
  return body;
}
