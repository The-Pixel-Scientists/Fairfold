// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The panel's scores as the module reads them. A sheet is one member's
// scores for one candidate at one step. An average weighs each criterion as
// the vacancy says, and only ever describes the scores: nothing here puts a
// candidate forward or turns one down.

import type { Step, StageKind } from '../contracts/index.ts';
import { peopleDb, unique, type Tx } from './context.ts';
import { MET } from './blind.ts';

export interface SheetRow {
  readonly id: string;
  readonly candidateId: string;
  readonly membershipId: string;
  readonly step: Step;
  readonly sentAt: Date | null;
  readonly changedAt: Date;
  readonly comment: string;
  readonly scores: readonly {
    readonly criterionId: string;
    readonly score: number;
    readonly note: string;
  }[];
}

/** The step a stage of a kind is scored at. */
export const stepAt = (kind: StageKind): Step => (MET.includes(kind) ? 'interview' : 'sift');

/** Every sheet for the candidates, by candidate, those not sent yet included. */
export async function readSheets(
  tx: Tx,
  candidateIds: readonly string[],
): Promise<ReadonlyMap<string, readonly SheetRow[]>> {
  const found = new Map<string, SheetRow[]>();
  if (candidateIds.length === 0) return found;
  const db = peopleDb(tx);
  const sheets = await db
    .selectFrom('people.sheet as s')
    .innerJoin('people.panel_member as p', 'p.id', 's.panel_member_id')
    .select([
      's.id',
      's.candidate_id',
      's.step',
      's.submitted_at',
      's.updated_at',
      's.comment',
      'p.membership_id',
    ])
    .where('s.candidate_id', 'in', [...candidateIds])
    .orderBy('s.submitted_at')
    .orderBy('s.id')
    .execute();
  if (sheets.length === 0) return found;
  const scores = await db
    .selectFrom('people.score as p')
    .innerJoin('people.sheet as s', 's.id', 'p.sheet_id')
    .select(['p.sheet_id', 'p.criterion_id', 'p.score', 'p.note'])
    .where('s.candidate_id', 'in', [...candidateIds])
    .execute();
  const lines = Map.groupBy(scores, (row) => row.sheet_id);
  for (const sheet of sheets) {
    const row: SheetRow = {
      id: sheet.id,
      candidateId: sheet.candidate_id,
      membershipId: sheet.membership_id,
      step: sheet.step as Step,
      sentAt: sheet.submitted_at,
      changedAt: sheet.updated_at,
      comment: sheet.comment,
      scores: (lines.get(sheet.id) ?? []).map((line) => ({
        criterionId: line.criterion_id,
        score: line.score,
        note: line.note,
      })),
    };
    found.set(row.candidateId, [...(found.get(row.candidateId) ?? []), row]);
  }
  return found;
}

export interface CriterionRow {
  readonly id: string;
  readonly vacancy_id: string;
  readonly name: string;
  readonly guidance: string;
  readonly essential: boolean;
  readonly at_sift: boolean;
  readonly at_interview: boolean;
  readonly weight: number;
}

export async function readCriteria(
  tx: Tx,
  vacancyIds: readonly string[],
): Promise<ReadonlyMap<string, readonly CriterionRow[]>> {
  if (vacancyIds.length === 0) return new Map();
  const rows = await peopleDb(tx)
    .selectFrom('people.criterion')
    .select([
      'id',
      'vacancy_id',
      'name',
      'guidance',
      'essential',
      'at_sift',
      'at_interview',
      'weight',
    ])
    .where('vacancy_id', 'in', unique(vacancyIds))
    .orderBy('position')
    .orderBy('id')
    .execute();
  return Map.groupBy(rows, (row) => row.vacancy_id);
}

export const usedAt = (criteria: readonly CriterionRow[], step: Step): readonly CriterionRow[] =>
  criteria.filter((criterion) => (step === 'sift' ? criterion.at_sift : criterion.at_interview));

const rounded = (value: number): number => Math.round(value * 100) / 100;

/** The mean of some numbers to two places, or null for none. */
export const mean = (values: readonly number[]): number | null =>
  values.length === 0
    ? null
    : rounded(values.reduce((sum, value) => sum + value, 0) / values.length);

/** One sheet's average, each criterion counted as many times as its weight. */
export function weighted(
  sheet: Pick<SheetRow, 'scores'>,
  criteria: readonly CriterionRow[],
): number | null {
  const weights = new Map(criteria.map((criterion) => [criterion.id, criterion.weight]));
  let sum = 0;
  let weight = 0;
  for (const { criterionId, score } of sheet.scores) {
    const each = weights.get(criterionId) ?? 0;
    sum += score * each;
    weight += each;
  }
  return weight === 0 ? null : rounded(sum / weight);
}

/** The panel's average for a candidate at a step, from the sheets that were sent. */
export function panelAverage(
  sheets: readonly SheetRow[],
  criteria: readonly CriterionRow[],
): number | null {
  return mean(
    sheets.flatMap((sheet) => {
      const average = sheet.sentAt === null ? null : weighted(sheet, criteria);
      return average === null ? [] : [average];
    }),
  );
}

export interface PanelRow {
  readonly id: string;
  readonly vacancy_id: string;
  readonly membership_id: string;
  readonly sifts: boolean;
  readonly interviews: boolean;
}

export async function readPanels(
  tx: Tx,
  vacancyIds: readonly string[],
): Promise<ReadonlyMap<string, readonly PanelRow[]>> {
  if (vacancyIds.length === 0) return new Map();
  const rows = await peopleDb(tx)
    .selectFrom('people.panel_member')
    .select(['id', 'vacancy_id', 'membership_id', 'sifts', 'interviews'])
    .where('vacancy_id', 'in', unique(vacancyIds))
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return Map.groupBy(rows, (row) => row.vacancy_id);
}

export const doesStep = (member: PanelRow | undefined, step: Step): boolean =>
  member !== undefined && (step === 'sift' ? member.sifts : member.interviews);

/**
 * Whether the reader has their own scores to send for a candidate before they
 * may see anyone else's: they are on the panel for the step, it is still
 * being scored, and they have not sent theirs.
 */
export function owesScores(
  input: {
    readonly step: Step;
    readonly kind: StageKind;
    readonly siftFinished: boolean;
    readonly panel: readonly PanelRow[];
    readonly sheets: readonly SheetRow[];
  },
  membershipId: string,
): boolean {
  const { step, kind, siftFinished, panel, sheets } = input;
  const going = step === 'sift' ? kind === 'sift' && !siftFinished : kind === 'interview';
  return (
    going &&
    doesStep(
      panel.find((member) => member.membership_id === membershipId),
      step,
    ) &&
    !sheets.some(
      (sheet) =>
        sheet.step === step && sheet.membershipId === membershipId && sheet.sentAt !== null,
    )
  );
}
