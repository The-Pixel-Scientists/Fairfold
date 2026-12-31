// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What an application said before it was sent back for changes (migration
// 0610). The applicant's changes are saved over the answers, so the first
// change of each request keeps them as they stood, file questions included.
// While a request is open staff and reviewers read what was submitted, and
// never the changes under way. The kept answers go with the applicant's own
// at erasure (../erasure.ts).

import type { Answers } from '@pixel-scientists/domain/forms';

import type { Tx } from '../programme/tables.ts';
import type { LockedApplication } from './lock.ts';
import { answersWithFiles } from './read.ts';
import { applicationsDb } from './tables.ts';

/** The stable ids of the questions whose answers differ between two sets of answers. */
export function changedFieldIds(before: unknown, after: Answers): string[] {
  const old = (before ?? {}) as Record<string, unknown>;
  const ids = new Set([...Object.keys(old), ...Object.keys(after)]);
  return [...ids]
    .filter((id) => /^f_[a-z0-9]{1,32}$/.test(id))
    .filter((id) => JSON.stringify(old[id] ?? null) !== JSON.stringify(after[id] ?? null))
    .sort();
}

/**
 * Keeps the answers as submitted, before the first change to them. A request made before
 * migration 0610 whose answers have already moved has nothing left to keep.
 */
export async function keepSubmitted(tx: Tx, application: LockedApplication): Promise<void> {
  const db = applicationsDb(tx);
  const open = await db
    .selectFrom('grants.application_revision')
    .select(['id', 'answers_version_before'])
    .where('application_id', '=', application.id)
    .where('closing', 'is', null)
    .executeTakeFirst();
  if (open === undefined || open.answers_version_before !== application.answersVersion) return;
  const answers = await answersWithFiles(tx, application.id, application.answers);
  await db
    .insertInto('grants.submitted_answers')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      application_id: application.id,
      revision_id: open.id,
      answers_version: application.answersVersion,
      answers: JSON.stringify(answers),
    }))
    .onConflict((conflict) => conflict.columns(['tenant_id', 'revision_id']).doNothing())
    .execute();
}

/**
 * Adds the questions a change touched to the open request, so staff see which answers moved
 * (migration 0300). Sending the changes leaves out any put back as they were.
 */
export async function noteChanged(
  tx: Tx,
  applicationId: string,
  changed: readonly string[],
): Promise<void> {
  if (changed.length === 0) return;
  const db = applicationsDb(tx);
  const open = await db
    .selectFrom('grants.application_revision')
    .select(['id', 'changed_fields'])
    .where('application_id', '=', applicationId)
    .where('closing', 'is', null)
    .executeTakeFirst();
  if (open === undefined) return;
  const fields = [...new Set([...open.changed_fields, ...changed])].sort().slice(0, 500);
  if (fields.length === open.changed_fields.length) return;
  await db
    .updateTable('grants.application_revision')
    .set({ changed_fields: fields })
    .where('id', '=', open.id)
    .execute();
}

/** Every version kept of an application's answers, by the request it was kept for. */
export async function keptAnswers(
  tx: Tx,
  applicationId: string,
): Promise<ReadonlyMap<string, Answers>> {
  const rows = await applicationsDb(tx)
    .selectFrom('grants.submitted_answers')
    .select(['revision_id', 'answers'])
    .where('application_id', '=', applicationId)
    .execute();
  return new Map(rows.map((row) => [row.revision_id, row.answers as Answers]));
}

/** What was submitted, for each of these applications its applicant is changing now. */
export async function answersUnderChange(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<ReadonlyMap<string, Answers>> {
  if (applicationIds.length === 0) return new Map();
  const rows = await applicationsDb(tx)
    .selectFrom('grants.submitted_answers as k')
    .innerJoin('grants.application_revision as v', 'v.id', 'k.revision_id')
    .select(['k.application_id', 'k.answers'])
    .where('k.application_id', 'in', applicationIds)
    .where('v.closing', 'is', null)
    .execute();
  return new Map(rows.map((row) => [row.application_id, row.answers as Answers]));
}

/** When each application's answers last changed after it was submitted, for those whose have. */
export async function answersChangedAt(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<ReadonlyMap<string, Date>> {
  if (applicationIds.length === 0) return new Map();
  const rows = await applicationsDb(tx)
    .selectFrom('grants.application_revision')
    .select((eb) => ['application_id', eb.fn.max('closed_at').as('changed_at')])
    .where('application_id', 'in', applicationIds)
    .where('closing', 'is not', null)
    .where((eb) => eb(eb.fn<number>('cardinality', ['changed_fields']), '>', 0))
    .groupBy('application_id')
    .execute();
  return new Map(
    rows.flatMap((row) =>
      row.changed_at === null ? [] : [[row.application_id, new Date(row.changed_at)] as const],
    ),
  );
}

/** The answers staff read, with the files of each file question: those last sent to them. */
export async function submittedAnswers(
  tx: Tx,
  applicationId: string,
  saved: unknown,
): Promise<Answers> {
  return (
    (await answersUnderChange(tx, [applicationId])).get(applicationId) ??
    (await answersWithFiles(tx, applicationId, saved))
  );
}
