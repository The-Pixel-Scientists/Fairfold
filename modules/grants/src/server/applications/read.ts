// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading an applicant's applications as the contracts answer them. Answers
// are projected for the applicant from the pinned form version, and the
// status is what applicantStatus() says: no stage, score or decision shows
// here, and `outcome` stays null until a decision is released.

import { projectedAnswers } from '@pixel-scientists/domain/api';
import { checkEligibility, type Answers } from '@pixel-scientists/domain/forms';
import { currencyOf } from '@pixel-scientists/domain/platform';
import { personIdForUser } from '@pixel-scientists/party/server';

import { applicantKind, applicantNames, applicantParty } from '../applicants.ts';

import {
  applicantOutcome,
  applicantStatus,
  type ApplicantDecision,
  type Application,
  type ApplicationSummary,
} from '../../contracts/index.ts';
import { budgetLineCount, budgetRequestOf } from '../finance/applicant.ts';
import { refereesOf } from '../references/tables.ts';
import { countriesRequestOf, readCountries } from '../finance/countries.ts';
import { colleagueOf, standingsOf, type Standing } from '../colleagues/standing.ts';
import { definitionOf } from '../forms/read.ts';
import { closingTime, withClosing, type Closing } from './closing.ts';
import type { ApplicationDependencies } from './context.ts';
import { withdrawnOffers } from '../award/status.ts';
import { variedAwards } from '../export/awards.ts';
import { stillLate } from './late.ts';
import { closing as closingOf, whyStopped } from './stopped.ts';
import { grantsDb, type Tx } from '../programme/tables.ts';
import { localAt } from '../programme/time.ts';
import { applicationsDb, type ApplicationsDb } from './tables.ts';

const summaryRows = (db: ApplicationsDb) =>
  db
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select([
      'a.id',
      'a.status',
      'a.stage_id',
      'a.updated_at',
      'a.submitted_at',
      'a.round_id',
      'r.title as round_title',
      'r.closes_at',
      'r.timezone',
      'p.title as programme_title',
      'p.kind as programme_kind',
      'a.organisation_id',
      'a.applicant_person_id',
      'a.submission_route',
    ])
    .select((eb) =>
      eb
        .selectFrom('grants.application_revision as v')
        .select('v.requested_at')
        .whereRef('v.application_id', '=', 'a.id')
        .where('v.closing', 'is', null)
        .limit(1)
        .as('revision_requested_at'),
    )
    // An assisted draft is not there for its applicant until staff have submitted it.
    .where((eb) => eb.or([eb('a.submission_route', '=', 'portal'), eb('a.status', '<>', 'draft')]));

type SummaryRow = Awaited<ReturnType<ReturnType<typeof summaryRows>['execute']>>[number];

/** Each round's first stage, which a submitted application is in until it moves on. */
export async function firstStages(
  tx: Tx,
  roundIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (roundIds.length === 0) return new Map();
  const rows = await applicationsDb(tx)
    .selectFrom('grants.stage')
    .select(['round_id', 'id'])
    .distinctOn('round_id')
    .where('round_id', 'in', roundIds)
    .orderBy('round_id')
    .orderBy('position')
    .execute();
  return new Map(rows.map((row) => [row.round_id, row.id]));
}

/**
 * The decisions of these applications that have been released. An unreleased
 * decision is never read here, so nothing about one can reach an applicant
 * (ADR 0004, architecture rule 8).
 */
async function releasedDecisions(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<ReadonlyMap<string, ApplicantDecision>> {
  if (applicationIds.length === 0) return new Map();
  const rows = await applicationsDb(tx)
    .selectFrom('grants.decision as d')
    .leftJoin('grants.decision_feedback as f', 'f.decision_id', 'd.id')
    .select((eb) => [
      'd.application_id',
      'd.outcome',
      'd.amount_minor',
      'd.currency',
      'f.feedback',
      eb
        .selectFrom('grants.feedback_correction as c')
        .select(({ fn }) => fn.max('c.corrected_at').as('at'))
        .whereRef('c.decision_id', '=', 'd.id')
        .as('corrected_at'),
    ])
    .where('d.application_id', 'in', applicationIds)
    .where('d.released_at', 'is not', null)
    .execute();
  const closed = new Set(
    (
      await applicationsDb(tx)
        .selectFrom('grants.closeout')
        .select('application_id')
        .where('application_id', 'in', applicationIds)
        .execute()
    ).map((row) => row.application_id),
  );
  const awards = rows.filter((row) => row.outcome === 'accepted').map((row) => row.application_id);
  const varied = await variedAwards(tx, awards);
  const takenBack = await withdrawnOffers(tx, awards);
  const amountOf = (row: (typeof rows)[number], amountMinor: string) => ({
    amountMinor: Number(amountMinor),
    currency: currencyOf(row.currency ?? 'GBP'),
  });
  return new Map(
    rows.map((row) => [
      row.application_id,
      {
        outcome: row.outcome,
        // What the award is worth now, as the funder's own pages give it (#1080).
        amount:
          row.amount_minor === null
            ? null
            : amountOf(row, varied.get(row.application_id)?.amountMinor ?? row.amount_minor),
        ...(row.amount_minor !== null &&
        Number(varied.get(row.application_id)?.amountMinor ?? row.amount_minor) !==
          Number(row.amount_minor)
          ? { firstAmount: amountOf(row, row.amount_minor) }
          : {}),
        offerWithdrawn: takenBack.has(row.application_id),
        released: true,
        closed: closed.has(row.application_id),
        feedback: row.feedback ?? '',
        feedbackChangedAt: row.corrected_at?.toISOString(),
      },
    ]),
  );
}

function toSummary(
  row: SummaryRow,
  first: ReadonlyMap<string, string>,
  names: ReadonlyMap<string, string>,
  decision: ApplicantDecision | undefined,
  closing: Closing,
  standing: Standing | undefined,
): ApplicationSummary {
  return {
    id: row.id,
    ...(standing === undefined ? {} : { yourPart: standing }),
    round: {
      id: row.round_id,
      title: row.round_title,
      programmeTitle: row.programme_title,
      namesWinners: row.programme_kind === 'prize' || row.programme_kind === 'challenge',
      closesAt: localAt(row.timezone, row.closes_at),
      timeZone: row.timezone,
    },
    organisation: {
      id: applicantParty(row),
      name: names.get(applicantParty(row)) ?? '',
    },
    appliesAs: applicantKind(row),
    closesAt: localAt(row.timezone, closing.closesAt),
    submissionRoute: row.submission_route,
    status: applicantStatus({
      status: row.status,
      inFirstStage: row.stage_id !== null && row.stage_id === first.get(row.round_id),
      decision: decision ?? null,
      inRevision: row.status === 'submitted' && row.revision_requested_at !== null,
    }),
    updatedAt: row.updated_at.toISOString(),
    submittedAt: row.submitted_at?.toISOString() ?? null,
    outcome: applicantOutcome(decision ?? null),
  };
}

/** The applications the caller works on, as applicant or colleague, the most recently changed first. */
export async function readApplications(tx: Tx, userId: string): Promise<ApplicationSummary[]> {
  const personId = await personIdForUser(tx, userId);
  if (personId === null) return [];
  const db = applicationsDb(tx);
  const rows = await summaryRows(db)
    .where((eb) =>
      eb.or([
        eb('a.applicant_person_id', '=', personId),
        eb('a.id', 'in', colleagueOf(db, personId)),
      ]),
    )
    .orderBy('a.updated_at', 'desc')
    .orderBy('a.id')
    .execute();
  const first = await firstStages(tx, [...new Set(rows.map((row) => row.round_id))]);
  const names = await applicantNames(tx, rows.map(applicantParty));
  const decisions = await releasedDecisions(
    tx,
    rows.map((row) => row.id),
  );
  const closings = await withClosing(tx, rows, (row) => ({
    roundId: row.round_id,
    organisationId: row.organisation_id,
    applicationId: row.id,
  }));
  const standings = await standingsOf(tx, rows, personId);
  return closings.map(({ item, closing }) =>
    toSummary(item, first, names, decisions.get(item.id), closing, standings.get(item.id)),
  );
}

/**
 * The answers as the engine checks them: those saved, with the ids of the
 * files linked to each file question, which the server adds from its own
 * table and a client never sends (ADR 0047).
 */
export async function answersWithFiles(
  tx: Tx,
  applicationId: string,
  saved: unknown,
): Promise<Answers> {
  const links = await applicationsDb(tx)
    .selectFrom('grants.application_file')
    .select(['field_id', 'file_id'])
    .where('application_id', '=', applicationId)
    .where('removed_at', 'is', null)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const files = new Map<string, string[]>();
  for (const { field_id, file_id } of links) {
    files.set(field_id, [...(files.get(field_id) ?? []), file_id]);
  }
  return { ...(saved as Answers), ...Object.fromEntries(files) };
}

/** Whether the round asks for countries, and how many the application names in each list. */
async function countriesSummary(tx: Tx, roundId: string, applicationId: string) {
  const request = await countriesRequestOf(tx, roundId);
  const { work, benefit } = await readCountries(tx, applicationId);
  return { request, work: work.length, benefit: benefit.length };
}

/** Whether the round of an application has equality monitoring questions. */
export async function roundHasMonitoring(tx: Tx, roundId: string): Promise<boolean> {
  const round = await grantsDb(tx)
    .selectFrom('grants.round')
    .select('monitoring_form_version_id')
    .where('id', '=', roundId)
    .executeTakeFirst();
  return (round?.monitoring_form_version_id ?? null) !== null;
}

/** One of the applications the caller works on, or undefined where they do not. */
export async function readApplication(
  tx: Tx,
  userId: string,
  applicationId: string,
): Promise<Application | undefined> {
  const personId = await personIdForUser(tx, userId);
  if (personId === null) return undefined;
  const db = applicationsDb(tx);
  const row = await summaryRows(db)
    .innerJoin('grants.form_version as f', 'f.id', 'a.form_version_id')
    .select(['a.answers', 'a.answers_version', 'a.withdrawn_at', 'f.id as form_id', 'f.definition'])
    .select((eb) => [
      stillLate(eb).as('late'),
      eb
        .selectFrom('grants.application_revision as v')
        .select(({ fn }) => fn.max('v.closed_at').as('at'))
        .whereRef('v.application_id', '=', 'a.id')
        .where('v.closing', '=', 'resubmitted')
        .as('changes_sent_at'),
    ])
    .where('a.id', '=', applicationId)
    .where((eb) =>
      eb.or([
        eb('a.applicant_person_id', '=', personId),
        eb('a.id', 'in', colleagueOf(db, personId)),
      ]),
    )
    .executeTakeFirst();
  const definition = definitionOf(row?.definition ?? null);
  if (row === undefined || definition === null) return undefined;

  const first = await firstStages(tx, [row.round_id]);
  const names = await applicantNames(tx, [applicantParty(row)]);
  const answers = await answersWithFiles(tx, row.id, row.answers);
  const decision = (await releasedDecisions(tx, [row.id])).get(row.id);
  const closing = await closingTime(tx, {
    roundId: row.round_id,
    organisationId: row.organisation_id,
    applicationId: row.id,
  });
  const standing = (await standingsOf(tx, [row], personId)).get(row.id);
  const draft = { id: row.id, roundId: row.round_id, organisationId: row.organisation_id };
  const round = row.status === 'draft' ? await closingOf(tx, draft) : undefined;
  const stopped =
    round === undefined ? null : await whyStopped(tx, draft, round, row.submission_route);
  return {
    ...toSummary(row, first, names, decision, closing, standing),
    form: { id: row.form_id, definition },
    answers: projectedAnswers(definition, answers, 'applicant'),
    answersVersion: row.answers_version,
    eligibility: checkEligibility(definition, answers),
    withdrawnAt: row.withdrawn_at?.toISOString() ?? null,
    budget: {
      request: await budgetRequestOf(tx, row.round_id),
      lines: await budgetLineCount(tx, row.id),
    },
    countries: await countriesSummary(tx, row.round_id, row.id),
    referees: await refereesOf(tx, row.round_id, row.id),
    optionalQuestions: await roundHasMonitoring(tx, row.round_id),
    revision:
      row.status === 'submitted' && row.revision_requested_at !== null
        ? { requestedAt: new Date(row.revision_requested_at).toISOString() }
        : null,
    ...(row.changes_sent_at === null
      ? {}
      : { changesSentAt: new Date(row.changes_sent_at).toISOString() }),
    ...(stopped === null ? {} : { stopped }),
    ...((round === undefined ? row.late : stopped === null && round.closed) ? { late: true } : {}),
  };
}

/** One of the applicant's applications, as a 404 where it is not theirs. */
export async function ownApplication(
  tx: Tx,
  deps: ApplicationDependencies,
  userId: string,
  applicationId: string,
): Promise<Application> {
  return (await readApplication(tx, userId, applicationId)) ?? Promise.reject(deps.notFound());
}
