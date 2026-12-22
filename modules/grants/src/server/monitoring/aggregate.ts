// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring counts for the insight module (ADR 0032), called in the
// caller's own tenant transaction. It reads only responses of rounds that
// have closed for monitoring, counts the answers to questions with fixed
// options, and returns totals: no application, person, party or response id,
// and never free text. Each count also comes split by the furthest stage the
// application reached and the outcome its applicant was told, but only once
// every application in the round has one, so no figure moves while decisions
// are made. Nothing is logged, cached or stored. Suppressing small numbers is
// the caller's job. A tenant with grants switched off gets a fixed
// answer and no row is read (ADR 0024).

import { questionsOf } from '@pixel-scientists/domain/forms';
import type { FormDefinition } from '@pixel-scientists/domain/forms';

import { monitoringClosingTime, type AdjustmentTiming } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { monitoringDb } from './tables.ts';

export interface OptionCount {
  readonly value: string;
  readonly count: number;
  /** The count split between the round's groups, in their order; empty until it is settled. */
  readonly cells: readonly number[];
}

/** What became of an application, as its applicant has been told. */
export type MonitoringOutcome = 'accepted' | 'waitlisted' | 'declined' | 'withdrawn';

/** The furthest stage and the outcome that some response's application has. */
export interface MonitoringGroup {
  /** Null for an application that never entered a stage. */
  readonly stageId: string | null;
  readonly outcome: MonitoringOutcome;
}

export interface QuestionCounts {
  readonly fieldId: string;
  readonly options: readonly OptionCount[];
}

/** One round closed for monitoring: how many responses it has, and each question's counts. */
export interface RoundCounts {
  readonly roundId: string;
  readonly responses: number;
  /** Whether every application sent in has a decision its applicant was told, or was withdrawn. */
  readonly settled: boolean;
  /** The round's stages in order: names from its set-up. */
  readonly stages: readonly { readonly id: string; readonly name: string }[];
  readonly groups: readonly MonitoringGroup[];
  readonly questions: readonly QuestionCounts[];
}

export type MonitoringCounts =
  | { readonly status: 'grants_off' }
  | { readonly status: 'counted'; readonly rounds: readonly RoundCounts[] };

/** Questions whose answers are a choice from a fixed list. */
const CHOICES: ReadonlySet<string> = new Set(['single_choice', 'dropdown', 'multiple_choice']);

interface CountedResponse {
  readonly answers: unknown;
  readonly definition: FormDefinition;
  /** The application's place in `groups`, or null while the round is not settled. */
  readonly group: number | null;
}

/** Counts the answers of a round's responses, each against the form version it was given for. */
function countQuestions(
  responses: readonly CountedResponse[],
  groups: number,
): readonly QuestionCounts[] {
  const counts = new Map<string, Map<string, { count: number; cells: number[] }>>();
  for (const { answers, definition, group } of responses) {
    for (const field of questionsOf(definition)) {
      if (!CHOICES.has(field.type) || !('options' in field)) continue;
      const question =
        counts.get(field.id) ?? new Map<string, { count: number; cells: number[] }>();
      counts.set(field.id, question);
      for (const { value } of field.options) {
        if (!question.has(value)) {
          question.set(value, { count: 0, cells: new Array<number>(groups).fill(0) });
        }
      }
      const answer = (answers as Record<string, unknown>)[field.id];
      for (const chosen of Array.isArray(answer) ? answer : [answer]) {
        const option = typeof chosen === 'string' ? question.get(chosen) : undefined;
        if (option === undefined) continue;
        option.count += 1;
        if (group !== null) option.cells[group] = (option.cells[group] ?? 0) + 1;
      }
    }
  }
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([fieldId, options]) => ({
      fieldId,
      options: [...options].map(([value, { count, cells }]) => ({ value, count, cells })),
    }));
}

/** What the applicant has been told: undefined while they wait to hear. */
function outcomeOf(application: {
  readonly status: string;
  readonly outcome: string | null;
}): MonitoringOutcome | undefined {
  if (application.status === 'withdrawn') return 'withdrawn';
  const { outcome } = application;
  return outcome === 'accepted' || outcome === 'waitlisted' || outcome === 'declined'
    ? outcome
    : undefined;
}

/** Each closed round's stages, and each of its applications sent in with its stage and outcome. */
async function progressOf(tx: Tx, roundIds: readonly string[]) {
  const db = monitoringDb(tx);
  const stages = await db
    .selectFrom('grants.stage')
    .select(['id', 'round_id', 'name', 'position'])
    .where('round_id', 'in', roundIds)
    .orderBy('position')
    .execute();
  const moves = await db
    .selectFrom('grants.stage_transition')
    .select(['application_id', 'to_stage_id'])
    .where('round_id', 'in', roundIds)
    .execute();
  const applications = await db
    .selectFrom('grants.application as a')
    .leftJoin('grants.decision as d', (join) =>
      join.onRef('d.application_id', '=', 'a.id').on('d.released_at', 'is not', null),
    )
    .select(['a.id', 'a.round_id', 'a.status', 'a.stage_id', 'd.outcome'])
    .where('a.round_id', 'in', roundIds)
    .where('a.status', '!=', 'draft')
    .execute();
  const position = new Map(stages.map((stage, index) => [stage.id, index]));
  const furthest = new Map<string, number>();
  const reach = (application: string, stage: string | null) => {
    const at = stage === null ? undefined : position.get(stage);
    if (at !== undefined) furthest.set(application, Math.max(furthest.get(application) ?? at, at));
  };
  for (const { id, stage_id } of applications) reach(id, stage_id);
  for (const { application_id, to_stage_id } of moves) reach(application_id, to_stage_id);
  return {
    stages,
    applications: applications.map((application) => ({
      id: application.id,
      roundId: application.round_id,
      stageId: stages[furthest.get(application.id) ?? -1]?.id ?? null,
      outcome: outcomeOf(application),
    })),
  };
}

export async function monitoringCounts(
  tx: Tx,
  roundIds: readonly string[],
): Promise<MonitoringCounts> {
  const db = monitoringDb(tx);
  const grants = await db
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  if (grants?.enabled !== true) return { status: 'grants_off' };
  if (roundIds.length === 0) return { status: 'counted', rounds: [] };

  const rounds = await db
    .selectFrom('grants.round')
    .select(['id', 'closes_at'])
    .where('id', 'in', roundIds)
    .execute();
  const extensions = await db
    .selectFrom('grants.adjustment')
    .select(['round_id', 'organisation_id', 'application_id', 'kind', 'closes_at', 'revoked_at'])
    .where('round_id', 'in', roundIds)
    .where('kind', '=', 'deadline_extension')
    .execute();
  const timings: AdjustmentTiming[] = extensions.map((row) => ({
    roundId: row.round_id,
    organisationId: row.organisation_id,
    applicationId: row.application_id,
    kind: row.kind,
    closesAt: row.closes_at,
    revoked: row.revoked_at !== null,
  }));
  const { now } = await db
    .selectNoFrom((eb) => eb.fn<Date>('now', []).as('now'))
    .executeTakeFirstOrThrow();
  // Only rounds closed for monitoring, so no figure moves while answers can still change.
  const closed = rounds
    .filter(
      ({ id, closes_at }) => now >= monitoringClosingTime({ id, closesAt: closes_at }, timings),
    )
    .map(({ id }) => id);
  if (closed.length === 0) return { status: 'counted', rounds: [] };

  const responses = await db
    .selectFrom('grants.monitoring_response as m')
    .innerJoin('grants.form_version as f', 'f.id', 'm.form_version_id')
    .select(['m.round_id', 'm.application_id', 'm.answers', 'f.definition'])
    .where('m.round_id', 'in', closed)
    .execute();
  const progress = await progressOf(tx, closed);
  return {
    status: 'counted',
    rounds: [...closed].sort().map((roundId): RoundCounts => {
      const answered = responses.filter((row) => row.round_id === roundId);
      const applications = new Map(
        progress.applications
          .filter((application) => application.roundId === roundId)
          .map((application) => [application.id, application]),
      );
      const settled =
        [...applications.values()].every(({ outcome }) => outcome !== undefined) &&
        answered.every((row) => applications.has(row.application_id));
      const groups: MonitoringGroup[] = [];
      const groupAt = (applicationId: string): number | null => {
        const application = applications.get(applicationId);
        if (!settled || application?.outcome === undefined) return null;
        const { stageId, outcome } = application;
        const at = groups.findIndex(
          (group) => group.stageId === stageId && group.outcome === outcome,
        );
        return at >= 0 ? at : groups.push({ stageId, outcome }) - 1;
      };
      const counted = answered.map((row) => ({
        answers: row.answers,
        definition: row.definition as FormDefinition,
        group: groupAt(row.application_id),
      }));
      return {
        roundId,
        responses: answered.length,
        settled,
        stages: progress.stages
          .filter((stage) => stage.round_id === roundId)
          .map(({ id, name }) => ({ id, name })),
        groups,
        questions: countQuestions(counted, groups.length),
      };
    }),
  };
}

/** A round whose applicants are asked the monitoring questions, for a report to count. */
export interface MonitoringRound {
  readonly id: string;
  readonly title: string;
  readonly programmeTitle: string;
  readonly closesAt: Date;
}

export type MonitoringRounds =
  | { readonly status: 'grants_off' }
  | { readonly status: 'listed'; readonly rounds: readonly MonitoringRound[] };

/**
 * The rounds with a monitoring form, the latest to close first, for the
 * insight module's report form. Titles only: no response or count is read.
 */
export async function monitoringRounds(tx: Tx): Promise<MonitoringRounds> {
  const db = monitoringDb(tx);
  const grants = await db
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  if (grants?.enabled !== true) return { status: 'grants_off' };
  const rows = await db
    .selectFrom('grants.round as r')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select(['r.id', 'r.title', 'r.closes_at', 'p.title as programme_title'])
    .where('r.monitoring_form_version_id', 'is not', null)
    .orderBy('r.closes_at', 'desc')
    .orderBy('r.id')
    .limit(500)
    .execute();
  return {
    status: 'listed',
    rounds: rows.map((row) => ({
      id: row.id,
      title: row.title,
      programmeTitle: row.programme_title,
      closesAt: row.closes_at,
    })),
  };
}
