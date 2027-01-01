// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Finding the applicant's own application to change it. The row is locked
// until the request ends, so two requests on one application take turns and
// a second tab never overwrites the first. The query names the applicant, so
// an application of anyone else is not there, as the scope rule already says.

import type { FormDefinition } from '@pixel-scientists/domain/forms';
import { personIdForUser } from '@pixel-scientists/party/server';

import type { ApplicationStatus } from '../../contracts/index.ts';
import { definitionOf, findVersion } from '../forms/read.ts';
import type { Tx } from '../programme/tables.ts';
import type { ApplicationDependencies } from './context.ts';
import { colleagueOf } from '../colleagues/standing.ts';
import { applicationsDb } from './tables.ts';

export const refusals = {
  notDraft: 'This application has been submitted, so its answers can no longer change.',
  stale:
    'These answers have changed since you opened them. Reload the page to see the latest answers.',
  exists: 'This organisation has already started an application for this round.',
  existsOwn: 'You have already started an application for this round.',
  notSubmitted: 'Only a submitted application can be withdrawn.',
  fileAnswer: 'Add files to this question by uploading them, not with the answers.',
  decided: 'This application has an outcome, so it can no longer be withdrawn.',
  sentBack: 'This application was sent back for changes. Send your changes instead of a new one.',
  notEligible: 'Check you can apply before you submit.',
} as const;

export interface LockedApplication {
  readonly id: string;
  readonly status: ApplicationStatus;
  readonly answers: unknown;
  readonly answersVersion: number;
  readonly formVersionId: string;
  readonly roundId: string;
  /** Null for an individual's application (#209). */
  readonly organisationId: string | null;
  readonly definition: FormDefinition;
  /** Whether staff have sent it back for changes not yet sent (migration 0300). */
  readonly inRevision: boolean;
}

const lockColumns = [
  'id',
  'status',
  'answers',
  'answers_version',
  'form_version_id',
  'round_id',
  'organisation_id',
] as const;

/** Whether an open request for changes stands on the application (migration 0300). */
export async function revisionOpen(tx: Tx, applicationId: string): Promise<boolean> {
  const open = await applicationsDb(tx)
    .selectFrom('grants.application_revision')
    .select('id')
    .where('application_id', '=', applicationId)
    .where('closing', 'is', null)
    .executeTakeFirst();
  return open !== undefined;
}

type LockRow = {
  id: string;
  status: ApplicationStatus;
  answers: unknown;
  answers_version: number;
  form_version_id: string;
  round_id: string;
  organisation_id: string | null;
};

/** The row with its pinned form version, or a 404 where either is missing. */
async function withDefinition(
  tx: Tx,
  deps: ApplicationDependencies,
  row: LockRow | undefined,
): Promise<LockedApplication> {
  const version = row === undefined ? undefined : await findVersion(tx, row.form_version_id);
  const definition = definitionOf(version?.definition ?? null);
  if (row === undefined || definition === null) throw deps.notFound();
  return {
    id: row.id,
    status: row.status,
    answers: row.answers,
    answersVersion: row.answers_version,
    formVersionId: row.form_version_id,
    roundId: row.round_id,
    organisationId: row.organisation_id,
    definition,
    inRevision: row.status === 'submitted' && (await revisionOpen(tx, row.id)),
  };
}

/**
 * The row of an application the person works on, if it is theirs. An assisted
 * draft is not there for its applicant until staff have submitted it.
 */
export async function ownRow(
  tx: Tx,
  userId: string,
  applicationId: string,
  lock: boolean,
): Promise<LockRow | undefined> {
  const personId = await personIdForUser(tx, userId);
  if (personId === null) return undefined;
  const db = applicationsDb(tx);
  return db
    .selectFrom('grants.application')
    .select(lockColumns)
    .where('id', '=', applicationId)
    .where((eb) =>
      eb.or([eb('applicant_person_id', '=', personId), eb('id', 'in', colleagueOf(db, personId))]),
    )
    .where((eb) => eb.or([eb('submission_route', '=', 'portal'), eb('status', '<>', 'draft')]))
    .$if(lock, (query) => query.forUpdate())
    .executeTakeFirst();
}

/** With `lock` false, the application is read without waiting for other requests on it. */
export async function lockOwn(
  tx: Tx,
  deps: ApplicationDependencies,
  userId: string,
  applicationId: string,
  lock = true,
): Promise<LockedApplication> {
  return withDefinition(tx, deps, await ownRow(tx, userId, applicationId, lock));
}

/** An application staff started or submitted for the applicant, locked until the request ends. */
export async function lockAssisted(
  tx: Tx,
  deps: ApplicationDependencies,
  applicationId: string,
): Promise<LockedApplication> {
  const row = await applicationsDb(tx)
    .selectFrom('grants.application')
    .select(lockColumns)
    .where('id', '=', applicationId)
    .where('submission_route', '=', 'assisted')
    .forUpdate()
    .executeTakeFirst();
  return withDefinition(tx, deps, row);
}

/** Whether its answers may change: a draft, or a submitted one sent back for changes. */
export const openForAnswers = (application: Pick<LockedApplication, 'status' | 'inRevision'>) =>
  application.status === 'draft' || (application.status === 'submitted' && application.inRevision);

/**
 * The application as a draft, or one sent back for changes, based on the answers version the
 * applicant last saw.
 */
export function checkDraft(
  deps: ApplicationDependencies,
  application: LockedApplication,
  basedOn: number,
): void {
  if (!openForAnswers(application)) throw deps.refuse(409, refusals.notDraft);
  if (application.answersVersion !== basedOn) throw deps.refuse(409, refusals.stale);
}
