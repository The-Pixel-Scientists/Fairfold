// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The reminder settings and history routes' handlers (E4, E9), matched with
// their contracts in apps/api/src/modules.ts. The platform has already
// checked the session, the permission and the scope rule. A round's setting
// is versioned configuration (rule 10): a save that changes something writes
// the setting, its configuration version and its audit event in one
// transaction, and one that changes nothing writes none of them. History is
// read only, and holds kinds, times and codes, never an address or any text.

import type { AuditChanges } from '@pixel-scientists/db';

import {
  configDiffSchema,
  defaultReminderEmails,
  reminderSettingConfigEntityType,
  reminderSettingDiff,
  type ConfigDiff,
  type ReminderEmail,
  type ReminderHistory,
  type ReminderKind,
  type ReminderSetting,
  type ReminderSettingAnswer,
  type ReminderSettingInput,
  type StoredReminderSetting,
} from '../../contracts/index.ts';
import { submittedApplication } from '../notes/application.ts';
import type { Args, GrantsDependencies } from '../programme/context.ts';
import { readRound } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import { reminderDb } from './tables.ts';

export interface ReminderDependencies extends Pick<GrantsDependencies, 'notFound' | 'refuse'> {
  /** Writes the round's next reminder setting version in the request's transaction. */
  readonly recordConfig: (
    tx: Tx,
    authorId: string,
    entityType: typeof reminderSettingConfigEntityType,
    entityId: string,
    diff: ConfigDiff,
  ) => Promise<void>;
}

const NOT_A_REMINDER = 'Choose a reminder template.';
const CONFLICT = 'Someone else saved these settings at the same moment. Reload and try again.';

type Round = { params: { roundId: string } };

/** Each part of a setting, and the kind of reminder it sends. */
const kindOf = {
  draft: 'draft_closing',
  review: 'review_overdue',
  opening: 'report_open',
  report: 'report_overdue',
  escalation: 'report_escalated',
} as const satisfies Record<keyof StoredReminderSetting, ReminderKind>;

type Part = keyof typeof kindOf;
const parts = Object.keys(kindOf) as Part[];

/** What a round has before anyone saves report reminders: none. */
const reportsOff = {
  opening: { enabled: false, templateId: null },
  report: { enabled: false, repeatEveryDays: 7, templateId: null },
  escalation: { enabled: false, templateId: null },
} as const;

interface Columns {
  draft_enabled: boolean;
  draft_days_before_1: number | null;
  draft_days_before_2: number | null;
  draft_days_before_3: number | null;
  draft_template_version_id: string | null;
  review_enabled: boolean;
  review_overdue_after_days: number;
  review_repeat_every_days: number;
  review_template_version_id: string | null;
  open_enabled: boolean;
  open_template_version_id: string | null;
  report_enabled: boolean;
  report_repeat_every_days: number;
  report_template_version_id: string | null;
  escalation_enabled: boolean;
  escalation_template_version_id: string | null;
}

/** A setting as stored: draft days largest first. */
function toColumns({ draft, review, opening, report, escalation }: StoredReminderSetting): Columns {
  const [one, two, three] = [...draft.daysBefore].sort((a, b) => b - a);
  return {
    draft_enabled: draft.enabled,
    draft_days_before_1: one ?? null,
    draft_days_before_2: two ?? null,
    draft_days_before_3: three ?? null,
    draft_template_version_id: draft.templateId,
    review_enabled: review.enabled,
    review_overdue_after_days: review.overdueAfterDays,
    review_repeat_every_days: review.repeatEveryDays,
    review_template_version_id: review.templateId,
    open_enabled: opening.enabled,
    open_template_version_id: opening.templateId,
    report_enabled: report.enabled,
    report_repeat_every_days: report.repeatEveryDays,
    report_template_version_id: report.templateId,
    escalation_enabled: escalation.enabled,
    escalation_template_version_id: escalation.templateId,
  };
}

function toStored(row: Columns): StoredReminderSetting {
  return {
    draft: {
      enabled: row.draft_enabled,
      daysBefore: [
        row.draft_days_before_1,
        row.draft_days_before_2,
        row.draft_days_before_3,
      ].filter((days) => days !== null),
      templateId: row.draft_template_version_id,
    },
    review: {
      enabled: row.review_enabled,
      overdueAfterDays: row.review_overdue_after_days,
      repeatEveryDays: row.review_repeat_every_days,
      templateId: row.review_template_version_id,
    },
    opening: { enabled: row.open_enabled, templateId: row.open_template_version_id },
    report: {
      enabled: row.report_enabled,
      repeatEveryDays: row.report_repeat_every_days,
      templateId: row.report_template_version_id,
    },
    escalation: {
      enabled: row.escalation_enabled,
      templateId: row.escalation_template_version_id,
    },
  };
}

const selected = [
  'id',
  'draft_enabled',
  'draft_days_before_1',
  'draft_days_before_2',
  'draft_days_before_3',
  'draft_template_version_id',
  'review_enabled',
  'review_overdue_after_days',
  'review_repeat_every_days',
  'review_template_version_id',
  'open_enabled',
  'open_template_version_id',
  'report_enabled',
  'report_repeat_every_days',
  'report_template_version_id',
  'escalation_enabled',
  'escalation_template_version_id',
  'version',
  'updated_at',
] as const;

export function reminderHandlers(deps: ReminderDependencies) {
  /** The words of each template chosen, by id. */
  async function wordsOf(tx: Tx, ids: readonly (string | null)[]) {
    const wanted = ids.filter((id) => id !== null);
    if (wanted.length === 0) return new Map<string, ReminderEmail>();
    const rows = await reminderDb(tx)
      .selectFrom('grants.email_template_version')
      .select(['id', 'subject', 'body'])
      .where('id', 'in', wanted)
      .execute();
    return new Map(rows.map(({ id, subject, body }) => [id, { subject, body }]));
  }

  async function read(tx: Tx, roundId: string): Promise<ReminderSetting | null> {
    const row = await reminderDb(tx)
      .selectFrom('grants.reminder_setting')
      .select(selected)
      .where('round_id', '=', roundId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const stored = toStored(row);
    const words = await wordsOf(
      tx,
      parts.map((part) => stored[part].templateId),
    );
    const email = (part: Part): ReminderEmail => {
      const id = stored[part].templateId;
      return (id === null ? undefined : words.get(id)) ?? defaultReminderEmails[kindOf[part]];
    };
    return {
      draft: { ...stored.draft, email: email('draft') },
      review: { ...stored.review, email: email('review') },
      opening: { ...stored.opening, email: email('opening') },
      report: { ...stored.report, email: email('report') },
      escalation: { ...stored.escalation, email: email('escalation') },
      version: row.version,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** Each template chosen without words must be a reminder template of its kind in this tenant, which row-level security limits the search to. */
  async function checkTemplate(tx: Tx, part: Part, id: string): Promise<void> {
    const template = await reminderDb(tx)
      .selectFrom('grants.email_template_version')
      .select('outcome')
      .where('id', '=', id)
      .executeTakeFirst();
    if (template?.outcome !== kindOf[part]) {
      const field = `${part}.templateId`;
      throw deps.refuse(400, NOT_A_REMINDER, [{ field, message: NOT_A_REMINDER }]);
    }
  }

  /**
   * The template that holds `email` for `kind` in the programme: the latest
   * version with the same words, or a new version when none has them.
   */
  async function templateFor(
    args: Args<Round>,
    programmeId: string,
    kind: ReminderKind,
    email: ReminderEmail,
  ): Promise<string> {
    const { tx, context } = args;
    const db = reminderDb(tx);
    const versions = await db
      .selectFrom('grants.email_template_version')
      .select(['id', 'version', 'subject', 'body'])
      .where('programme_id', '=', programmeId)
      .where('outcome', '=', kind)
      .orderBy('version', 'desc')
      .execute();
    const same = versions.find((v) => v.subject === email.subject && v.body === email.body);
    if (same !== undefined) return same.id;
    const before = versions[0]?.version ?? 0;
    const { id } = await db
      .insertInto('grants.email_template_version')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        programme_id: programmeId,
        outcome: kind,
        version: before + 1,
        subject: email.subject,
        body: email.body,
        purpose: 'transactional',
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.programme.email_templates_changed',
      entityId: programmeId,
      changes: {
        'grants.email_template_version.outcome': { after: kind },
        'grants.email_template_version.version': {
          before: before === 0 ? null : before,
          after: before + 1,
        },
      },
    });
    return id;
  }

  /** The setting to store: each part's words made a template, and parts left out kept. */
  async function toSave(
    args: Args<Round & { body: ReminderSettingInput }>,
    programmeId: string,
    before: StoredReminderSetting | null,
  ): Promise<StoredReminderSetting> {
    const { body } = args.input;
    const given = {
      draft: body.draft,
      review: body.review,
      opening: body.opening ?? before?.opening ?? reportsOff.opening,
      report: body.report ?? before?.report ?? reportsOff.report,
      escalation: body.escalation ?? before?.escalation ?? reportsOff.escalation,
    };
    const templateIds = {} as Record<Part, string | null>;
    for (const part of parts) {
      const section: { templateId: string | null; email?: ReminderEmail } = given[part];
      if (section.email !== undefined) {
        templateIds[part] = await templateFor(args, programmeId, kindOf[part], section.email);
      } else {
        if (section.templateId !== null) await checkTemplate(args.tx, part, section.templateId);
        templateIds[part] = section.templateId;
      }
    }
    const { draft, review, opening, report, escalation } = given;
    return {
      draft: {
        enabled: draft.enabled,
        daysBefore: draft.daysBefore,
        templateId: templateIds.draft,
      },
      review: {
        enabled: review.enabled,
        overdueAfterDays: review.overdueAfterDays,
        repeatEveryDays: review.repeatEveryDays,
        templateId: templateIds.review,
      },
      opening: { enabled: opening.enabled, templateId: templateIds.opening },
      report: {
        enabled: report.enabled,
        repeatEveryDays: report.repeatEveryDays,
        templateId: templateIds.report,
      },
      escalation: { enabled: escalation.enabled, templateId: templateIds.escalation },
    };
  }

  async function getReminderSetting({ tx, input }: Args<Round>): Promise<ReminderSettingAnswer> {
    if ((await readRound(tx, input.params.roundId)) === undefined) throw deps.notFound();
    return { setting: await read(tx, input.params.roundId), defaults: defaultReminderEmails };
  }

  async function saveReminderSetting(
    args: Args<Round & { body: ReminderSettingInput }>,
  ): Promise<ReminderSetting> {
    const { tx, context, input } = args;
    const { roundId } = input.params;
    const round = await readRound(tx, roundId, true);
    if (round === undefined) throw deps.notFound();

    const db = reminderDb(tx);
    const actor = context.membership.id;
    const found = await db
      .selectFrom('grants.reminder_setting')
      .select(selected)
      .where('round_id', '=', roundId)
      .forUpdate()
      .executeTakeFirst();
    const stored = found === undefined ? null : toStored(found);
    const before = stored === null ? null : toColumns(stored);
    const saving = await toSave(args, round.programmeId, stored);
    const after = toColumns(saving);
    const diff = reminderSettingDiff(stored, saving);
    if (diff.length > 0) {
      if (found === undefined) {
        const inserted = await db
          .insertInto('grants.reminder_setting')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            round_id: roundId,
            ...after,
            created_by: actor,
            updated_by: actor,
          }))
          .onConflict((conflict) => conflict.doNothing())
          .returning('id')
          .executeTakeFirst();
        if (inserted === undefined) throw deps.refuse(409, CONFLICT);
      } else {
        await db
          .updateTable('grants.reminder_setting')
          .set({ ...after, updated_by: actor })
          .where('id', '=', found.id)
          .execute();
      }
      await deps.recordConfig(
        tx,
        actor,
        reminderSettingConfigEntityType,
        roundId,
        configDiffSchema.parse(diff),
      );
      const changes: AuditChanges = Object.fromEntries(
        (Object.keys(after) as (keyof Columns)[])
          .filter((column) => before?.[column] !== after[column])
          .map((column) => [
            `grants.reminder_setting.${column}`,
            { before: before?.[column] ?? null, after: after[column] },
          ]),
      );
      await context.audit.record({
        action: 'grants.reminder_setting.updated',
        entityId: roundId,
        changes,
      });
    }
    return (await read(tx, roundId)) ?? Promise.reject(deps.notFound());
  }

  /**
   * What was done about each reminder, the latest first; one still waiting is
   * not listed. An application's include those about its progress reports.
   */
  async function history(
    tx: Tx,
    column: 'application_id' | 'assignment_id',
    id: string,
  ): Promise<ReminderHistory> {
    const db = reminderDb(tx);
    const rows = await db
      .selectFrom('grants.reminder_email')
      .select(['kind', 'status', 'outcome_code', 'sent_at', 'last_attempt_at'])
      .where((eb) =>
        column === 'application_id'
          ? eb.or([
              eb('application_id', '=', id),
              eb(
                'progress_report_id',
                'in',
                db
                  .selectFrom('grants.progress_report')
                  .select('id')
                  .where('application_id', '=', id),
              ),
            ])
          : eb('assignment_id', '=', id),
      )
      .where('status', '<>', 'pending')
      .orderBy('last_attempt_at', 'desc')
      .orderBy('id')
      .execute();
    return {
      reminders: rows.flatMap((row) =>
        row.status === 'pending' || (row.sent_at ?? row.last_attempt_at) === null
          ? []
          : [
              {
                kind: row.kind,
                at: (row.sent_at ?? (row.last_attempt_at as Date)).toISOString(),
                outcome: row.status,
                reason: row.outcome_code,
              },
            ],
      ),
    };
  }

  async function listSubmissionReminders({
    tx,
    input,
  }: Args<{ params: { submissionId: string } }>): Promise<ReminderHistory> {
    const { submissionId } = input.params;
    if ((await submittedApplication(tx, submissionId)) === undefined) throw deps.notFound();
    return history(tx, 'application_id', submissionId);
  }

  async function listAssignmentReminders({
    tx,
    input,
  }: Args<{ params: { assignmentId: string } }>): Promise<ReminderHistory> {
    const { assignmentId } = input.params;
    const found = await reminderDb(tx)
      .selectFrom('grants.assignment')
      .select('id')
      .where('id', '=', assignmentId)
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    return history(tx, 'assignment_id', assignmentId);
  }

  return {
    getReminderSetting,
    saveReminderSetting,
    listSubmissionReminders,
    listAssignmentReminders,
  };
}
