// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When one part of an application last changed, such as its budget or its
// countries (ADR 0089). A part is the rows a form reads and saves together,
// so its time is the newest of theirs. With no rows it is when the
// application was begun, so a first save and a removal are both noticed.
// For a save about to be made, the application is held first, as the save
// holds it, and one the caller cannot see answers null.

import { ownRow } from './applications/lock.ts';
import { submittedApplication } from './notes/application.ts';
import type { Tx } from './programme/tables.ts';

/** Each part's tables, and the columns that move when a row is saved. */
const parts = {
  agreement: [['grants.agreement', 'updated_at']],
  budget: [['grants.budget_line', 'updated_at']],
  conditions: [['grants.award_condition', 'updated_at']],
  // Every save writes all of them again.
  countries: [['grants.application_country', 'created_at']],
  fellowship: [['grants.fellowship', 'updated_at']],
  financeReference: [['grants.finance_reference', 'updated_at']],
  owner: [['grants.application_owner', 'assigned_at']],
  payments: [['grants.payment', 'updated_at']],
  // A rating set by hand is never altered: it ends, and another begins.
  rating: [
    ['grants.rating_by_hand', 'created_at'],
    ['grants.rating_by_hand', 'ended_at'],
  ],
  // A report up to an earlier day changes no budget line.
  spend: [
    ['grants.budget_line', 'updated_at'],
    ['grants.spend_report', 'updated_at'],
  ],
} as const;

export type ApplicationPart = keyof typeof parts;

type Source = (typeof parts)[ApplicationPart][number];

type Tables = Record<Source[0], { application_id: string } & Record<Source[1], Date | null>> & {
  'grants.application': { id: string; created_at: Date; custom_changed_at: Date | null };
  'grants.application_colleague': { id: string; application_id: string; updated_at: Date };
  'grants.progress_report': {
    id: string;
    application_id: string;
    created_at: Date;
    answers_saved_at: Date | null;
  };
  'grants.report_date_change': { report_id: string; created_at: Date };
};

const changeDb = (tx: Tx) => tx.$extendTables<Tables>();

export async function partChanged(
  tx: Tx,
  part: ApplicationPart,
  applicationId: string,
): Promise<Date | null> {
  const db = changeDb(tx);
  const sources: readonly Source[] = parts[part];
  const times: number[] = [];
  for (const [table, column] of sources) {
    const row = await db
      .selectFrom(table)
      .select((eb) => eb.fn.max(column).as('changed'))
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
    if (row?.changed) times.push(row.changed.getTime());
  }
  if (times.length > 0) return new Date(Math.max(...times));
  const application = await db
    .selectFrom('grants.application')
    .select('created_at')
    .where('id', '=', applicationId)
    .executeTakeFirst();
  return application?.created_at ?? null;
}

/** The same as a read answers it. */
export const partUpdatedAt = async (
  tx: Tx,
  part: ApplicationPart,
  applicationId: string,
): Promise<string | undefined> => (await partChanged(tx, part, applicationId))?.toISOString();

/** When a report's due date last moved, or when the report was scheduled. */
async function dueDateChanged(tx: Tx, reportId: string): Promise<Date | null> {
  const db = changeDb(tx);
  const moved = await db
    .selectFrom('grants.report_date_change')
    .select((eb) => eb.fn.max('created_at').as('changed'))
    .where('report_id', '=', reportId)
    .executeTakeFirst();
  if (moved?.changed) return moved.changed;
  const report = await db
    .selectFrom('grants.progress_report')
    .select('created_at')
    .where('id', '=', reportId)
    .executeTakeFirst();
  return report?.created_at ?? null;
}

type Params = Readonly<Record<string, string>>;

/** Who is saving. An applicant saves only an application they work on. */
type Saver = { readonly session: { readonly userId: string } };

/** A part staff save. */
export const submissionChange =
  (part: ApplicationPart) =>
  async (tx: Tx, { submissionId = '' }: Params): Promise<Date | null> =>
    (await submittedApplication(tx, submissionId, { lock: true })) === undefined
      ? null
      : partChanged(tx, part, submissionId);

/** When the funder's own fields on an application last changed, or when it was begun. */
export async function fieldsChanged(tx: Tx, applicationId: string): Promise<Date | null> {
  const row = await changeDb(tx)
    .selectFrom('grants.application')
    .select(['custom_changed_at', 'created_at'])
    .where('id', '=', applicationId)
    .executeTakeFirst();
  return row === undefined ? null : (row.custom_changed_at ?? row.created_at);
}

/** A submission's own fields. */
export const submissionFieldsChange = async (
  tx: Tx,
  { submissionId = '' }: Params,
): Promise<Date | null> =>
  (await submittedApplication(tx, submissionId, { lock: true })) === undefined
    ? null
    : fieldsChanged(tx, submissionId);

/** The due date of one of a submission's reports. */
export const reportDueDateChange = async (
  tx: Tx,
  { submissionId = '', reportId = '' }: Params,
): Promise<Date | null> =>
  (await submittedApplication(tx, submissionId, { lock: true })) === undefined
    ? null
    : dueDateChanged(tx, reportId);

/** Holds an application the person who is saving works on, and answers whether there is one. */
const holdOwn = async (tx: Tx, by: Saver | undefined, applicationId: string) =>
  by !== undefined && (await ownRow(tx, by.session.userId, applicationId, true)) !== undefined;

/** A part an applicant saves. */
export const ownApplicationChange =
  (part: ApplicationPart) =>
  async (
    tx: Tx,
    { applicationId = '' }: Params,
    _body: unknown,
    by?: Saver,
  ): Promise<Date | null> =>
    (await holdOwn(tx, by, applicationId)) ? partChanged(tx, part, applicationId) : null;

/** A colleague's place on an application. */
export async function colleagueChange(
  tx: Tx,
  { applicationId = '', colleagueId = '' }: Params,
  _body: unknown,
  by?: Saver,
): Promise<Date | null> {
  if (!(await holdOwn(tx, by, applicationId))) return null;
  const row = await changeDb(tx)
    .selectFrom('grants.application_colleague')
    .select('updated_at')
    .where('id', '=', colleagueId)
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  return row?.updated_at ?? null;
}

/** What is written of a progress report, or the report itself before anybody has written any. */
export async function reportDraftChange(
  tx: Tx,
  { applicationId = '', reportId = '' }: Params,
  _body: unknown,
  by?: Saver,
): Promise<Date | null> {
  if (!(await holdOwn(tx, by, applicationId))) return null;
  const row = await changeDb(tx)
    .selectFrom('grants.progress_report')
    .select(['answers_saved_at', 'created_at'])
    .where('id', '=', reportId)
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  return row === undefined ? null : (row.answers_saved_at ?? row.created_at);
}
