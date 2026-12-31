// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The values a programme or round records in its configuration versions
// (contracts/programme/config.ts), and the audit changes that follow from
// the diff. Local times are recorded as entered, with the zone beside them.

import type { AuditChanges } from '@pixel-scientists/db';

import {
  outcomeIds,
  type ConfigDiff,
  type ConfigObject,
  type Outcome,
  type Programme,
  type Round,
  type Stage,
} from '../../contracts/index.ts';

export const programmeValues = ({
  title,
  summary,
  description,
  status,
  kind,
}: Omit<Programme, 'id' | 'updatedAt'>): ConfigObject => ({
  title,
  summary,
  description,
  status,
  kind,
});

export const templateValues = (
  templates: Record<Outcome, { subject: string; body: string }>,
): ConfigObject => ({
  emailTemplates: Object.fromEntries(
    outcomeIds.map((outcome) => [
      outcome,
      { subject: templates[outcome].subject, body: templates[outcome].body },
    ]),
  ),
});

export const roundValues = (
  round: Omit<Round, 'id' | 'programmeId' | 'updatedAt'>,
): ConfigObject => ({
  title: round.title,
  opensAt: round.opensAt,
  closesAt: round.closesAt,
  timeZone: round.timeZone,
  currency: round.budget.currency,
  budget: { amountMinor: round.budget.amountMinor },
  awardMinimum: { amountMinor: round.awardMinimum.amountMinor },
  awardMaximum: { amountMinor: round.awardMaximum.amountMinor },
  latePolicy: round.latePolicy,
  reportDueSoonDays: round.reportDueSoonDays,
  reportEscalateAfterDays: round.reportEscalateAfterDays,
  budgetRequest: round.budgetRequest,
  countriesRequest: round.countriesRequest,
});

/** What each score means as one text, a line for each: "1: Little evidence". One nobody described has no line. */
const describedScores = (lowest: number, words: readonly string[]): string =>
  words
    .flatMap((text, index) => (text === '' ? [] : [`${String(lowest + index)}: ${text}`]))
    .join('\n');

/** Stages and criteria by id, as a round's history records them. */
export const stageValues = (stages: readonly Stage[]): ConfigObject => ({
  stages: Object.fromEntries(
    stages.map(
      ({
        id,
        name,
        position,
        reviewKind,
        reviewsDueOn,
        adjustScores,
        criteria,
        questions = [],
      }) => [
        id,
        {
          name,
          position,
          reviewKind,
          reviewsDueOn,
          // Left out while off, as the history reads from before it existed.
          ...(adjustScores === true ? { adjustScores } : {}),
          criteria: Object.fromEntries(
            criteria.map((criterion, index) => [
              criterion.id,
              {
                label: criterion.label,
                guidance: criterion.guidance,
                weight: criterion.weight,
                scaleMin: criterion.scaleMin,
                scaleMax: criterion.scaleMax,
                ...(criterion.scoreWords === undefined
                  ? {}
                  : { scoreWords: describedScores(criterion.scaleMin, criterion.scoreWords) }),
                position: index + 1,
              },
            ]),
          ),
          // Left out when there are none, so a round's history before
          // questions existed reads the same.
          ...(questions.length === 0
            ? {}
            : {
                questions: Object.fromEntries(
                  questions.map((question, index) => [
                    question.id,
                    {
                      label: question.label,
                      guidance: question.guidance,
                      required: question.required,
                      position: index + 1,
                    },
                  ]),
                ),
              }),
        },
      ],
    ),
  ),
});

/** The column each of a programme's or round's own diff paths is stored in. */
export const programmeColumns = {
  title: 'title',
  summary: 'summary',
  description: 'description',
  status: 'status',
  kind: 'kind',
} as const;

export const roundColumns = {
  title: 'title',
  opensAt: 'opens_at',
  closesAt: 'closes_at',
  timeZone: 'timezone',
  currency: 'currency',
  'budget.amountMinor': 'budget_minor',
  'awardMinimum.amountMinor': 'award_min_minor',
  'awardMaximum.amountMinor': 'award_max_minor',
  latePolicy: 'late_policy',
  reportDueSoonDays: 'report_due_soon_days',
  reportEscalateAfterDays: 'report_escalate_after_days',
  budgetRequest: 'budget_request',
  countriesRequest: 'countries_request',
} as const;

/** Audit changes with the old and new values of the columns a diff changed. */
export function columnChanges(
  table: 'grants.programme' | 'grants.round',
  columns: Readonly<Record<string, string>>,
  diff: ConfigDiff,
): AuditChanges {
  return Object.fromEntries(
    diff.flatMap(({ path, from, to }) => {
      const column = columns[path];
      return column === undefined ? [] : [[`${table}.${column}`, { before: from, after: to }]];
    }),
  );
}

const FIGURES = ['weight', 'scaleMin', 'scaleMax', 'scoreWords'];

/**
 * Audit changes naming the stage and criterion columns a diff changed. How a
 * criterion is scored is kept too, a line for each, by the names in `labels`.
 */
export function stageFields(
  diff: ConfigDiff,
  labels: ReadonlyMap<string, string> = new Map(),
): AuditChanges {
  const lines = (name: string, side: 'from' | 'to') =>
    diff.flatMap((change) => {
      const names = change.path.split('.');
      const label = labels.get(names.at(-2) ?? '');
      const value = change[side];
      return names.at(-1) !== name || label === undefined || value === null || value === ''
        ? []
        : [`${label}: ${String(value).replaceAll('\n', ', ')}`];
    });
  return Object.fromEntries(
    diff.map(({ path }) => {
      const names = path.split('.');
      const column = (names.at(-1) ?? '').replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
      const table = names.includes('criteria')
        ? 'rubric_criterion'
        : names.includes('questions')
          ? 'review_question'
          : 'stage';
      const name = names.at(-1) ?? '';
      return [
        `grants.${table}.${column}`,
        table === 'rubric_criterion' && labels.size > 0 && FIGURES.includes(name)
          ? { before: lines(name, 'from'), after: lines(name, 'to') }
          : {},
      ];
    }),
  );
}
