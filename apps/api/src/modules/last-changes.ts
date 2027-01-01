// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a record saved under another record's id last changed (ADR 0089). The
// record the path names is locked first, as the save itself does, so that two
// saves never wait for each other.

import {
  lockLastChange,
  lockSettingsChange,
  type CheckedTable,
  type SettingsTable,
  type Transaction,
} from '@pixel-scientists/db';
import type { DB as AssureTables } from '@pixel-scientists/db/generated/assure';
import type { DB as CasesTables } from '@pixel-scientists/db/generated/cases';
import type { DB as CrmTables } from '@pixel-scientists/db/generated/crm';
import type { DB as DcaTables } from '@pixel-scientists/db/generated/dca';
import type { DB as EngageTables } from '@pixel-scientists/db/generated/engage';
import type { DB as FormsTables } from '@pixel-scientists/db/generated/forms';
import type { DB as GovernanceTables } from '@pixel-scientists/db/generated/governance';
import type { DB as GrantsTables } from '@pixel-scientists/db/generated/grants';
import type { DB as MembershipTables } from '@pixel-scientists/db/generated/membership';

import type { LastChange } from '../routes/stale.ts';

/**
 * A row that is part of another record, such as a goal on a case. Each is a
 * table and the path parameter with its id: `partOf(['cases.case', 'caseId'],
 * ['cases.goal', 'goalId'])`. The whole is locked first, as the save does.
 */
export const partOf = (
  whole: readonly [CheckedTable, string],
  part: readonly [CheckedTable, string],
): { lastChange: LastChange } => ({
  lastChange: async (tx, params) => {
    const lock = ([table, param]: readonly [CheckedTable, string]) =>
      lockLastChange(tx, table, params[param] ?? '');
    await lock(whole);
    return lock(part);
  },
});

/**
 * The same for a part whose address does not name the whole, such as an
 * amount a member was asked for: `within('membership.member', 'member_id',
 * ['membership.charge', 'chargeId'])`. The column of the part names the whole.
 */
export const within = (
  whole: CheckedTable,
  column: string,
  [table, param]: readonly [CheckedTable, string],
): { lastChange: LastChange } => ({
  lastChange: async (tx, params) => {
    const id = params[param] ?? '';
    const part = await tx
      .$extendTables<Record<string, { id: string; whole_id: string }>>()
      .selectFrom(table)
      .select(`${column} as whole_id` as 'whole_id')
      .where('id', '=', id)
      .executeTakeFirst();
    if (part === undefined) return null;
    await lockLastChange(tx, whole, part.whole_id);
    return lockLastChange(tx, table, id);
  },
});

/** The later of two times, either of which may not be there. */
const later = (a: Date | null, b: Date | null): Date | null =>
  a === null || (b !== null && b > a) ? b : a;

/** A tool's settings, of which an organisation has one row: `settingsChange('dca.settings')`. */
export const settingsChange = (table: SettingsTable): { lastChange: LastChange } => ({
  lastChange: (tx) => lockSettingsChange(tx, table),
});

/**
 * A submission's decision, with the reasons and feedback kept beside it (ADR
 * 0115). The application is locked first, as recording a decision does.
 */
export const decisionChange: { lastChange: LastChange } = {
  lastChange: async (tx, { submissionId = '' }) => {
    const db = tx as unknown as Transaction<GrantsTables>;
    await db
      .selectFrom('grants.application')
      .select('id')
      .where('id', '=', submissionId)
      .forUpdate()
      .execute();
    const row = await db
      .selectFrom('grants.decision as d')
      .leftJoin('grants.decision_feedback as f', 'f.decision_id', 'd.id')
      .select(['d.updated_at', 'f.updated_at as said_at'])
      .where('d.application_id', '=', submissionId)
      .executeTakeFirst();
    if (row === undefined) return null;
    return row.said_at !== null && row.said_at > row.updated_at ? row.said_at : row.updated_at;
  },
};

/**
 * An event for members, which is the event Communications keeps and what this
 * tool adds to it. The shared one is locked first, as the save does.
 */
export const memberEventChange: { lastChange: LastChange } = {
  lastChange: async (tx, { eventId = '' }) => {
    const row = await (tx as unknown as Transaction<MembershipTables>)
      .selectFrom('membership.event')
      .select('event_id')
      .where('id', '=', eventId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const shared = await lockLastChange(tx, 'engage.event', row.event_id);
    return later(shared, await lockLastChange(tx, 'membership.event', eventId));
  },
};

/** An application's answers to a checklist, whose row is written the first time they are saved. */
export const checklistResponseChange: { lastChange: LastChange } = {
  lastChange: async (tx, { applicationId = '', checklistId = '' }) => {
    const row = await (tx as unknown as Transaction<AssureTables>)
      .selectFrom('assure.checklist_response')
      .select('updated_at')
      .where('application_id', '=', applicationId)
      .where('checklist_id', '=', checklistId)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};

/** The grants a logged email is on, which change apart from the email: nothing else about it ever does. */
export const emailGrantsChange: { lastChange: LastChange } = {
  lastChange: async (tx, { emailId = '' }) => {
    const row = await (tx as unknown as Transaction<CrmTables>)
      .selectFrom('crm.logged_email')
      .select(['grants_changed_at', 'created_at'])
      .where('id', '=', emailId)
      .forUpdate()
      .executeTakeFirst();
    return row === undefined ? null : (row.grants_changed_at ?? row.created_at);
  },
};

/** A project's budget, which has a time of its own on the project, so that other work on it is no change to the budget. */
export const projectBudgetChange: { lastChange: LastChange } = {
  lastChange: async (tx, { projectId = '' }) => {
    const row = await (tx as unknown as Transaction<DcaTables>)
      .selectFrom('dca.project')
      .select('budget_set_at')
      .where('id', '=', projectId)
      .forUpdate()
      .executeTakeFirst();
    return row?.budget_set_at ?? null;
  },
};

/** The public page, of which an organisation has one. */
export const publicPageChange: { lastChange: LastChange } = {
  lastChange: async (tx) => {
    const row = await (tx as unknown as Transaction<EngageTables>)
      .selectFrom('engage.public_page')
      .select('updated_at')
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};

/**
 * A policy's newest version: its draft, or the version a new draft starts
 * from. Before there is one it is the policy itself.
 */
export const policyDraftChange: { lastChange: LastChange } = {
  lastChange: async (tx, { policyId = '' }) => {
    const policy = await lockLastChange(tx, 'governance.policy', policyId);
    if (policy === null) return null;
    const row = await (tx as unknown as Transaction<GovernanceTables>)
      .selectFrom('governance.policy_version')
      .select('updated_at')
      .where('policy_id', '=', policyId)
      .orderBy('number', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.updated_at ?? policy;
  },
};

/**
 * A form's draft, or the published version a new draft starts from. Before
 * there is either it is the form itself.
 */
export const formDraftChange: { lastChange: LastChange } = {
  lastChange: async (tx, { formId = '' }) => {
    const form = await lockLastChange(tx, 'forms.form', formId);
    if (form === null) return null;
    const row = await (tx as unknown as Transaction<FormsTables>)
      .selectFrom('forms.form_version')
      .select(['updated_at', 'published_at'])
      .where('form_id', '=', formId)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row === undefined ? form : (row.published_at ?? row.updated_at);
  },
};

/** An assessment's questions: its draft, or the published version a new draft starts from. */
export const assessmentDraftChange: { lastChange: LastChange } = {
  lastChange: async (tx, { formId = '' }) => {
    if ((await lockLastChange(tx, 'cases.assessment_form', formId)) === null) return null;
    const row = await (tx as unknown as Transaction<CasesTables>)
      .selectFrom('cases.assessment_version')
      .select('updated_at')
      .where('form_id', '=', formId)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};

/** A stage's rubric, whose time is the stage's own. Its round is locked first, as every save of its set-up does. */
export const rubricChange: { lastChange: LastChange } = {
  lastChange: async (tx, { stageId = '' }) => {
    const stage = await (tx as unknown as Transaction<GrantsTables>)
      .selectFrom('grants.stage')
      .select('round_id')
      .where('id', '=', stageId)
      .executeTakeFirst();
    if (stage === undefined) return null;
    await lockLastChange(tx, 'grants.round', stage.round_id);
    return lockLastChange(tx, 'grants.stage', stageId);
  },
};

/** A round's reminder setting, whose row is written the first time it is saved. The round is held as the save holds it. */
export const reminderSettingChange: { lastChange: LastChange } = {
  lastChange: async (tx, { roundId = '' }) => {
    await lockLastChange(tx, 'grants.round', roundId);
    const row = await (tx as unknown as Transaction<GrantsTables>)
      .selectFrom('grants.reminder_setting')
      .select('updated_at')
      .where('round_id', '=', roundId)
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};

/** A grant's dates, whose row is written the first time they are saved. The application is held as the save holds it. */
export const grantDatesChange: { lastChange: LastChange } = {
  lastChange: async (tx, { submissionId = '' }) => {
    const db = tx as unknown as Transaction<GrantsTables>;
    await db
      .selectFrom('grants.application')
      .select('id')
      .where('id', '=', submissionId)
      .forNoKeyUpdate()
      .execute();
    const row = await db
      .selectFrom('grants.grant_dates')
      .select('updated_at')
      .where('application_id', '=', submissionId)
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};

/**
 * A record a programme has at most one of. The programme is held as the
 * record's save holds it, so applications still arrive.
 */
const ofProgramme = (
  table: 'grants.programme_area' | 'grants.programme_case' | 'grants.programme_terms',
): { lastChange: LastChange } => ({
  lastChange: async (tx, { programmeId = '' }) => {
    const db = tx as unknown as Transaction<GrantsTables>;
    await db
      .selectFrom('grants.programme')
      .select('id')
      .where('id', '=', programmeId)
      .forNoKeyUpdate()
      .execute();
    const row = await db
      .selectFrom(table)
      .select('updated_at')
      .where('programme_id', '=', programmeId)
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
});

/** Where a programme funds. */
export const programmeAreaChange = ofProgramme('grants.programme_area');

/** A programme's standard agreement terms. */
export const programmeTermsChange = ofProgramme('grants.programme_terms');

/** A programme's case. */
export const programmeCaseChange = ofProgramme('grants.programme_case');

/** An answer an organisation added to its own profile. The profile is locked first, as every save of its answers does. */
export const extraDetailChange: { lastChange: LastChange } = {
  lastChange: async (tx, { detailId = '' }) => {
    await lockSettingsChange(tx, 'passport.profile');
    return lockLastChange(tx, 'passport.extra_detail', detailId);
  },
};
