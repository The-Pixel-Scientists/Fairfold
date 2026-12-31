// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's contribution to erasure (ADR 0016, ADR 0027): the
// personal and special category answers of every application whose
// applicant is an erased party, removed by stable field id through
// grants.clear_answer_fields(), the approved function, which refuses until
// the applicant is erased. Each answer's class comes from the form version
// the application pinned (rule 7); a key that version does not ask counts
// as special category and goes too. What an application said before its
// applicant changed it is deleted (migration 0610). Public and internal answers, scores,
// decisions and statuses stay, so erasure changes no outcome (rules 8 and 9).
// Every file linked to those applications is erased through app.erase_file(),
// under the running request or, after a restore, the erasure ledger,
// whatever its question's class or its scan state: the database clears its
// name, hash and key and keeps the link, and the file sweep then deletes the
// object, which no row points at. The bodies of the notes and messages on
// those applications, of any conversation with the person alone and of what
// they wrote as a colleague on somebody else's (ADR 0096), are cleared
// through app.erase_subject_notes(), which keeps their ids, sides and times,
// and the notifications to the person are failed and lose their recipient.
// The files emailed to those conversations are erased as the others are, and
// so is any email in somebody else's that the person is in (ADR 0110).
// Reminders to the person, whether as applicant or as reviewer, lose their
// recipient through grants.erase_reminders(). The personal, special category and unknown answers of their progress reports go
// too, classed by the form each report asks (migration 0231): the database
// lets app_worker only take answers away, and only an erased grantee's. Their
// equality monitoring answers are deleted last, after the steps that refuse
// until the applicant is erased, and only the count is returned (ADR 0032).
// Staff's notes on a fellow's progress reviews go too (migration 0403), and
// the feedback they wrote on a decision (migration 0530), with what it said
// before any correction and why (migration 0587), and why they set a
// grant's rating by hand (migration 0544). The people they named to speak for
// them, and what those people wrote, are deleted (migration 0532). Their name
// and role go from the grant agreements they signed, and the signature stays
// with the agreement it accepted (migration 0540).
// It runs whether or not the tenant has the module switched on.

import { classifyAnswers, pinnedDefinitions } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/grants';
import type { Answers } from '@pixel-scientists/domain/forms';
import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';
import {
  addressToFind,
  fileErasureRequest,
  partyErasureTarget,
} from '@pixel-scientists/party/server';

import { defaultReportForm, storedReportForm } from '../contracts/index.ts';
import { eraseMonitoringAnswers } from './monitoring/erase.ts';
import { emailsFrom } from './messages/emails-from.ts';
import type { Tx } from './programme/tables.ts';

type Tables = Record<string, Record<string, unknown>>;
type EmailTable =
  | 'grants.application_message'
  | 'grants.message_email'
  | 'grants.message_email_file'
  | 'grants.message_email_party';

/** Whether an answer of this class goes at erasure: all but public and internal ones. */
const erasable = (classification: string) =>
  classification !== 'public' && classification !== 'internal';

/**
 * Takes the erasable answers out of each progress report on `applicationIds`, classed by the
 * report's own form, or the default form for a report sent before forms. Returns how many reports
 * changed.
 */
async function eraseReportAnswers(tx: Tx, applicationIds: readonly string[]): Promise<number> {
  const reports = await tx
    .$extendTables<Tables>()
    .selectFrom('grants.progress_report')
    .select(['id', 'definition', 'answers'])
    .where('application_id', 'in', applicationIds)
    .orderBy('id')
    .execute();
  let changed = 0;
  for (const report of reports) {
    const answers = report['answers'] as Answers;
    const definition = storedReportForm(report['definition']) ?? defaultReportForm;
    const kept = Object.fromEntries(
      Object.entries(classifyAnswers(definition, answers))
        .filter(([, { classification }]) => !erasable(classification))
        .map(([fieldId]) => [fieldId, answers[fieldId]]),
    );
    if (Object.keys(kept).length === Object.keys(answers).length) continue;
    await tx
      .$extendTables<Tables>()
      .updateTable('grants.progress_report')
      .set({ answers: JSON.stringify(kept) })
      .where('id', '=', String(report['id']))
      .execute();
    changed++;
  }
  return changed;
}

/**
 * Clears the recipient of each reminder to the parties this tenant has, which the approved
 * function refuses unless they are already erased here. A party of another tenant is not here, so
 * nothing is touched.
 */
async function eraseReminders(
  tx: Tx,
  partyIds: readonly string[],
): Promise<Record<string, number>> {
  let cleared = 0;
  for (const partyId of partyIds) {
    if ((await partyErasureTarget(tx, partyId)) === null) continue;
    const { counts } = await tx
      .selectNoFrom((eb) =>
        eb.fn<Record<string, number>>('grants.erase_reminders', [eb.val(partyId)]).as('counts'),
      )
      .executeTakeFirstOrThrow();
    cleared += counts['grants.reminder_email'] ?? 0;
  }
  return { 'grants.reminder_email': cleared };
}

/** Takes the notes off the progress reviews of these applications' fellowships. */
async function eraseFellowshipNotes(tx: Tx, applicationIds: readonly string[]): Promise<number> {
  const db = tx.$extendTables<Tables>();
  const cleared = await db
    .updateTable('grants.fellowship_review')
    .set({ note: '' })
    .where(
      'fellowship_id',
      'in',
      db.selectFrom('grants.fellowship').select('id').where('application_id', 'in', applicationIds),
    )
    .where('note', '<>', '')
    .returning('id')
    .execute();
  return cleared.length;
}

/** Takes away each person's name and role from their signatures on grant agreements. */
async function eraseSigners(tx: Tx, partyIds: readonly string[]): Promise<number> {
  if (partyIds.length === 0) return 0;
  const cleared = await tx
    .$extendTables<Pick<DB, 'grants.agreement_signature'>>()
    .updateTable('grants.agreement_signature')
    .set({ role: '', signer_name: '' })
    .where('person_id', 'in', partyIds)
    .where((eb) => eb.or([eb('role', '<>', ''), eb('signer_name', '<>', '')]))
    .returning('id')
    .execute();
  return cleared.length;
}

/** Takes away what the funder wrote for the applicant about its decision on each (ADR 0115). */
async function eraseFeedback(tx: Tx, applicationIds: readonly string[]): Promise<number> {
  const db = tx.$extendTables<Tables>();
  const cleared = await db
    .updateTable('grants.decision_feedback')
    .set({ feedback: '' })
    .where(
      'decision_id',
      'in',
      db.selectFrom('grants.decision').select('id').where('application_id', 'in', applicationIds),
    )
    .where('feedback', '<>', '')
    .returning('id')
    .execute();
  return cleared.length;
}

/** Takes out what the feedback said before it was corrected, and why it was; that it was, and when, stays. */
async function eraseCorrections(tx: Tx, applicationIds: readonly string[]): Promise<number> {
  const db = tx.$extendTables<Tables>();
  const cleared = await db
    .updateTable('grants.feedback_correction')
    .set({ feedback_before: '', why: '' })
    .where(
      'decision_id',
      'in',
      db.selectFrom('grants.decision').select('id').where('application_id', 'in', applicationIds),
    )
    .where('why', '<>', '')
    .returning('id')
    .execute();
  return cleared.length;
}

/** Deletes the references for these applications, what they say and who was named to give one. */
async function eraseReferences(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<Record<string, number>> {
  const db = tx.$extendTables<Tables>();
  const answers = await db
    .deleteFrom('grants.reference_answer')
    .where(
      'reference_id',
      'in',
      db.selectFrom('grants.reference').select('id').where('application_id', 'in', applicationIds),
    )
    .executeTakeFirst();
  const counts: Record<string, number> = {
    'grants.reference_answer': Number(answers.numDeletedRows),
  };
  for (const table of ['grants.reference', 'grants.named_referee'] as const) {
    const gone = await db
      .deleteFrom(table)
      .where('application_id', 'in', applicationIds)
      .executeTakeFirst();
    counts[table] = Number(gone.numDeletedRows);
  }
  return counts;
}

/** Deletes what these applications said before their applicant changed them (migration 0610). */
async function eraseKeptAnswers(tx: Tx, applicationIds: readonly string[]): Promise<number> {
  const gone = await tx
    .$extendTables<Tables>()
    .deleteFrom('grants.submitted_answers')
    .where('application_id', 'in', applicationIds)
    .executeTakeFirst();
  return Number(gone.numDeletedRows);
}

/** Takes away why staff set a rating by hand on each (ADR 0126). The rating stays. */
async function eraseRatingReasons(tx: Tx, applicationIds: readonly string[]): Promise<number> {
  const cleared = await tx
    .$extendTables<Tables>()
    .updateTable('grants.rating_by_hand')
    .set({ explanation: '' })
    .where('application_id', 'in', applicationIds)
    .where('explanation', '<>', '')
    .returning('id')
    .execute();
  return cleared.length;
}

/** Erases these files, under the running request or the ledger, and counts those there were to erase. */
async function eraseFiles(
  tx: Tx,
  fileIds: readonly string[],
  requestId: string | null,
): Promise<number> {
  let files = 0;
  for (const fileId of fileIds) {
    const { erased } = await tx
      .selectNoFrom((eb) =>
        eb.fn<boolean>('app.erase_file', [eb.val(fileId), eb.val(requestId)]).as('erased'),
      )
      .executeTakeFirstOrThrow();
    if (erased) files++;
  }
  return files;
}

/** The files emailed to a conversation about the person: on their applications, with them alone, from them, or in an email they are in. */
async function emailedFiles(
  tx: Tx,
  partyId: string,
  applicationIds: readonly string[],
): Promise<string[]> {
  const rows = await tx
    .$extendTables<Pick<DB, EmailTable>>()
    .selectFrom('grants.message_email_file as f')
    .innerJoin('grants.message_email as e', 'e.id', 'f.email_id')
    .innerJoin('grants.application_message as l', 'l.thread_id', 'e.thread_id')
    .select('f.file_id')
    .where((eb) =>
      eb.or([
        eb('e.person_id', '=', partyId),
        eb('l.audience_person_id', '=', partyId),
        eb.exists(
          eb
            .selectFrom('grants.message_email_party as p')
            .select('p.id')
            .whereRef('p.email_id', '=', 'e.id')
            .where('p.person_id', '=', partyId),
        ),
        ...(applicationIds.length === 0 ? [] : [eb('l.application_id', 'in', applicationIds)]),
      ]),
    )
    .orderBy('f.id')
    .execute();
  return rows.flatMap(({ file_id: id }) => (id === null ? [] : [id]));
}

export const grantsErasure: ErasureContribution<'grants', Tx> = {
  module: 'grants',
  // An email kept before they were in the records is from their address, and not linked to them.
  // Nobody who works for the funder, or did, is linked, as crm's step says.
  async link(tx, subjects) {
    for (const subject of subjects) {
      const { partyId } = subject;
      const address = await addressToFind(tx, subject);
      if (address === null) continue;
      const found = await emailsFrom(tx, partyId, address);
      if (found.length === 0) continue;
      await tx
        .$extendTables<Pick<DB, EmailTable>>()
        .insertInto('grants.message_email_party')
        .values((eb) =>
          found.map((id) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            email_id: id,
            person_id: partyId,
          })),
        )
        .execute();
    }
  },
  async erase(tx, subjects) {
    const reminders = await eraseReminders(
      tx,
      subjects.map(({ partyId }) => partyId),
    );
    const applications = await tx
      .$extendTables<Tables>()
      .selectFrom('grants.application')
      .select(['id', 'applicant_person_id', 'answers'])
      .where(
        'applicant_person_id',
        'in',
        subjects.map(({ partyId }) => partyId),
      )
      .orderBy('id')
      .execute();
    // A party of another tenant is not here: it has no request, and the functions refuse it.
    const here: string[] = [];
    for (const partyId of new Set(subjects.map((subject) => subject.partyId))) {
      if ((await partyErasureTarget(tx, partyId)) !== null) here.push(partyId);
    }
    const requestId = here.length === 0 ? null : await fileErasureRequest(tx, here);
    const signatures = { 'grants.agreement_signature': await eraseSigners(tx, here) };
    // Somebody with no application of their own may still be written to, or write, as a colleague.
    const notes: Record<string, number> = {};
    let files = 0;
    for (const partyId of here) {
      const theirs = applications.filter((row) => row['applicant_person_id'] === partyId);
      const emailed = await emailedFiles(
        tx,
        partyId,
        theirs.map((row) => String(row['id'])),
      );
      files += await eraseFiles(tx, emailed, requestId);
      const { counts } = await tx
        .selectNoFrom((eb) =>
          eb.fn<Record<string, number>>('app.erase_subject_notes', [eb.val(partyId)]).as('counts'),
        )
        .executeTakeFirstOrThrow();
      for (const [table, n] of Object.entries(counts)) notes[table] = (notes[table] ?? 0) + n;
    }
    if (applications.length === 0) {
      return {
        'grants.application': 0,
        'grants.submitted_answers': 0,
        'app.file': files,
        'grants.monitoring_response': 0,
        'grants.progress_report': 0,
        'grants.fellowship_review': 0,
        'grants.decision_feedback': 0,
        'grants.feedback_correction': 0,
        'grants.reference_answer': 0,
        'grants.reference': 0,
        'grants.named_referee': 0,
        ...signatures,
        'grants.rating_by_hand': 0,
        ...notes,
        ...reminders,
      };
    }
    const ids = applications.map((row) => String(row['id']));
    const definitions = await pinnedDefinitions(tx, ids);
    let changed = 0;
    for (const row of applications) {
      const id = String(row['id']);
      const definition = definitions.get(id);
      if (!definition) throw new Error('An application has no pinned form version.');
      const fieldIds = Object.entries(classifyAnswers(definition, row['answers'] as Answers))
        .filter(([, { classification }]) => erasable(classification))
        .map(([fieldId]) => fieldId);
      if (fieldIds.length === 0) continue;
      const { cleared } = await tx
        .selectNoFrom((eb) =>
          eb.fn<number>('grants.clear_answer_fields', [eb.val(id), eb.val(fieldIds)]).as('cleared'),
        )
        .executeTakeFirstOrThrow();
      changed += cleared;
    }

    const links = await tx
      .$extendTables<Tables>()
      .selectFrom('grants.application_file')
      .select('file_id')
      .where('application_id', 'in', ids)
      .orderBy('id')
      .execute();
    files += await eraseFiles(
      tx,
      links.map((link) => String(link['file_id'])),
      requestId,
    );
    const kept = await eraseKeptAnswers(tx, ids);
    const reports = await eraseReportAnswers(tx, ids);
    const fellowshipNotes = await eraseFellowshipNotes(tx, ids);
    const feedback = await eraseFeedback(tx, ids);
    const corrections = await eraseCorrections(tx, ids);
    const references = await eraseReferences(tx, ids);
    const ratingReasons = await eraseRatingReasons(tx, ids);
    const monitoring = await eraseMonitoringAnswers(tx, ids);
    return {
      'grants.application': changed,
      'grants.submitted_answers': kept,
      'app.file': files,
      'grants.monitoring_response': monitoring,
      'grants.progress_report': reports,
      'grants.fellowship_review': fellowshipNotes,
      'grants.decision_feedback': feedback,
      'grants.feedback_correction': corrections,
      ...references,
      ...signatures,
      'grants.rating_by_hand': ratingReasons,
      ...notes,
      ...reminders,
    };
  },
};
