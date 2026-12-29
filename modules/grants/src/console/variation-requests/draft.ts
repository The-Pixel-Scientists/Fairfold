// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a member fills in as they write down what a message asks for, and the
// changes it makes. Each kind keeps its own boxes, so unticking one and
// ticking it again loses nothing.

import { fieldForIssue, messageForIssue } from '@pixel-scientists/domain/platform';
import type { FieldProblem } from '@pixel-scientists/domain/platform';

import { loggedChangeInputSchema, variationRequestMessages } from '../../contracts/index.ts';
import type {
  ChangeOptions,
  LoggedChangeInput,
  VariationRequestKind,
} from '../../contracts/index.ts';

export interface MoveDraft {
  readonly key: string;
  /** Places in the grant's budget lines, or '' while nothing is chosen. */
  readonly from: string;
  readonly to: string;
  readonly amount: unknown;
}

export interface ChangeDraft {
  readonly ticked: readonly VariationRequestKind[];
  readonly reportId: string;
  readonly dueOn: unknown;
  readonly endsOn: unknown;
  readonly moves: readonly MoveDraft[];
  readonly movesInWords: string;
  readonly award: unknown;
  readonly other: string;
}

export const emptyMove = (key: string): MoveDraft => ({ key, from: '', to: '', amount: null });

export const emptyDraft = (options: ChangeOptions): ChangeDraft => ({
  ticked: [],
  // With one report there is nothing to choose.
  reportId: options.reports.length === 1 ? (options.reports[0]?.id ?? '') : '',
  dueOn: null,
  endsOn: null,
  moves: [emptyMove('first')],
  movesInWords: '',
  award: null,
  other: '',
});

export const tickBox = (kind: VariationRequestKind) => `change-${kind}`;

export const BOXES = {
  reportId: 'change-report-id',
  dueOn: 'change-report-due',
  endsOn: 'change-time-end',
  movesInWords: 'change-budget-words',
  award: 'change-amount-award',
  other: 'change-other-words',
} as const;

export const moveBox = (index: number, box: 'from' | 'to' | 'amount') =>
  `change-budget-${String(index)}-${box}`;

/** Money moves line by line only where there are two lines to move it between. */
export const hasLines = (options: ChangeOptions) => options.budgetLines.length > 1;

const minorOf = (value: unknown): number | null =>
  typeof value === 'object' && value !== null && 'amountMinor' in value
    ? Number(value.amountMinor)
    : null;

const typed = (value: unknown): string => (typeof value === 'string' ? value : '');

function changeOf(kind: VariationRequestKind, draft: ChangeDraft, options: ChangeOptions): unknown {
  const line = (place: string) => {
    const found = place === '' ? undefined : options.budgetLines[Number(place)];
    if (found === undefined) return null;
    const { category, year, quarter } = found;
    return { category, year, quarter };
  };
  switch (kind) {
    case 'report':
      return { kind, reportId: draft.reportId, dueOn: typed(draft.dueOn) };
    case 'time':
      return { kind, endsOn: typed(draft.endsOn) };
    case 'budget':
      return hasLines(options)
        ? {
            kind,
            moves: draft.moves.map(({ from, to, amount }) => ({
              from: line(from),
              to: line(to),
              amountMinor: minorOf(amount),
            })),
          }
        : { kind, moves: [], summary: draft.movesInWords };
    case 'amount':
      return { kind, awardMinor: minorOf(draft.award) };
    case 'other':
      return { kind, summary: draft.other };
  }
}

/** The box a problem inside one change is about: `moves.1.to` is the second move's "to". */
export function boxFor(kind: VariationRequestKind, field: string): string {
  const [, index, part = 'from'] = /^moves\.(\d+)\.?(\w+)?/.exec(field) ?? [];
  if (index !== undefined) {
    return moveBox(
      Number(index),
      part === 'amountMinor' ? 'amount' : part === 'to' ? 'to' : 'from',
    );
  }
  switch (kind) {
    case 'report':
      return field === 'dueOn' ? BOXES.dueOn : BOXES.reportId;
    case 'time':
      return BOXES.endsOn;
    case 'budget':
      return field === 'summary' ? BOXES.movesInWords : moveBox(0, 'from');
    case 'amount':
      return BOXES.award;
    case 'other':
      return BOXES.other;
  }
}

/** Where nothing is chosen, the contract can only say the value is of the wrong sort. */
function wordsFor(field: string, message: string, change: unknown): string {
  if (field === 'reportId') return variationRequestMessages.report;
  const place = /^moves\.(\d+)\.(from|to)$/.exec(field);
  if (place === null) return message;
  const moves = (change as { moves: Record<string, unknown>[] }).moves;
  return moves[Number(place[1])]?.[place[2] ?? ''] === null
    ? variationRequestMessages.moveLine
    : message;
}

/** The changes ticked, or what stops them from being saved, each beside its box. */
export function readDraft(
  draft: ChangeDraft,
  options: ChangeOptions,
): { changes: LoggedChangeInput[]; problems: FieldProblem[] } {
  const changes: LoggedChangeInput[] = [];
  const problems: FieldProblem[] = [];
  for (const kind of draft.ticked) {
    const change = changeOf(kind, draft, options);
    const checked = loggedChangeInputSchema.safeParse(change);
    if (checked.success) {
      changes.push(checked.data);
      continue;
    }
    for (const issue of checked.error.issues) {
      const field = fieldForIssue('body', issue).replace(/^body\.?/, '');
      const box = boxFor(kind, field);
      if (!problems.some((problem) => problem.field === box)) {
        problems.push({ field: box, message: wordsFor(field, messageForIssue(issue), change) });
      }
    }
  }
  if (draft.ticked.length === 0) {
    const first = options.kinds[0];
    problems.push({
      field: tickBox(first?.kind ?? 'other'),
      message: variationRequestMessages.nothingLogged,
    });
  }
  return { changes, problems };
}

/** Every box the form can show, so a problem anywhere is said beside its own. */
export const everyBox = (draft: ChangeDraft, options: ChangeOptions): string[] => [
  ...options.kinds.map(({ kind }) => tickBox(kind)),
  ...Object.values(BOXES),
  ...draft.moves.flatMap((_, index) =>
    (['from', 'to', 'amount'] as const).map((box) => moveBox(index, box)),
  ),
];
