// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The changes an applicant had made and not sent when staff took back a request
// for changes (migration 0740), for the applicant to read. They are shown until
// the applicant next sends changes, and are never part of the application.

import { projectedAnswers } from '@pixel-scientists/domain/api';

import type { Application } from '../../contracts/index.ts';
import { readAttachments } from '../attachments/read.ts';
import type { Tx } from '../programme/tables.ts';
import { unsentAnswers } from './kept.ts';
import { applicationsDb } from './tables.ts';

/** The caller has read the application already, so it is theirs. */
export async function readUnsent(
  tx: Tx,
  { id, form }: Pick<Application, 'id' | 'form'>,
): Promise<Application['unsent']> {
  const last = await applicationsDb(tx)
    .selectFrom('grants.application_revision')
    .select(['id', 'closed_at', 'changed_fields'])
    .where('application_id', '=', id)
    .where('closing', 'is not', null)
    .orderBy('closed_at', 'desc')
    .orderBy('id')
    .limit(1)
    .executeTakeFirst();
  if (last === undefined || last.closed_at === null) return undefined;
  const typed = (await unsentAnswers(tx, id)).get(last.id);
  if (typed === undefined) return undefined;
  const changed = new Set(last.changed_fields);
  const named = new Set<unknown>(
    Object.entries(typed).flatMap(([field, answer]): unknown[] =>
      changed.has(field) && Array.isArray(answer) ? answer : [],
    ),
  );
  return {
    takenBackAt: last.closed_at.toISOString(),
    changed: last.changed_fields,
    answers: projectedAnswers(form.definition, typed, 'applicant'),
    files: (await readAttachments(tx, id, true)).filter((file) => named.has(file.id)),
  };
}
