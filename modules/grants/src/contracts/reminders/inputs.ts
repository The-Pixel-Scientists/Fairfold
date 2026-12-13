// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round's reminder settings, as the console sends them. Inputs are strict
// and never name a member. Saving records a configuration version (rule 10)
// of entity type `grants.reminder_setting`, whose entity id is the round's
// id, with a diff by field path in the programme set-up's format
// (reminderSettingDiff()), and `grants.reminder_setting.updated`. The server
// checks each template is a transactional email template of the tenant.
//
// Drafts are reminded a whole number of calendar days before their
// effective closing time (effectiveClosingTime()), at the same clock time in
// Europe/London. A review is overdue `overdueAfterDays` days after it was
// assigned, since an assignment has no due date of its own; it is reminded
// then and every `repeatEveryDays` after, up to MAX_OVERDUE_REMINDERS times,
// until it is submitted or removed. A progress report's grantee is reminded
// the day after it was due, and every `repeatEveryDays` after, up to
// MAX_OVERDUE_REMINDERS times, until it is sent; the staff member who asked
// for it is told once, the day it reaches the round's escalate step. The
// grantee may also be told once that a report is open for writing, the day it
// becomes due soon under the round's ladder.
//
// Each kind names its email by `templateId`, a reminder template of its
// kind, or by `email`, its words: saving words that differ from the chosen
// template's writes a new version of the programme's template for that kind
// and chooses it. `opening`, `report` and `escalation` left out keep what is
// saved.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { configDiff, type ConfigDiff } from '../programme/config.ts';
import { reminderEmailInput } from './emails.ts';
import type { ReminderKind } from './lists.ts';
import { reminderMessages, says } from './messages.ts';

export const reminderSettingConfigEntityType = 'grants.reminder_setting';

/** The most reminders one draft gets: one for each number of days before it closes. */
export const MAX_DRAFT_REMINDERS = 3;

/** The most overdue reminders one assignment gets. */
export const MAX_OVERDUE_REMINDERS = 3;

const days = (max: number) => z.int().min(1).max(max);

const templateId = idSchema.nullable();

/** A kind's template and words, and the rule that a kind switched on has one or the other. */
const emailFor = (kind: ReminderKind) => ({
  templateId,
  email: reminderEmailInput(kind).optional(),
});

const hasEmail = (section: {
  enabled: boolean;
  templateId: string | null;
  email?: unknown;
}): boolean => !section.enabled || section.templateId !== null || section.email !== undefined;

const chooseEmail = { ...says(reminderMessages.template), path: ['templateId'] };

export const reminderSettingInputSchema = z.strictObject({
  draft: z
    .strictObject({
      enabled: z.boolean(),
      daysBefore: z
        .array(days(30))
        .max(MAX_DRAFT_REMINDERS)
        .refine(
          (list) => new Set(list).size === list.length,
          says(reminderMessages.daysBeforeOnce),
        ),
      ...emailFor('draft_closing'),
    })
    .refine((draft) => !draft.enabled || draft.daysBefore.length > 0, {
      ...says(reminderMessages.daysBefore),
      path: ['daysBefore'],
    })
    .refine(hasEmail, chooseEmail),
  review: z
    .strictObject({
      enabled: z.boolean(),
      overdueAfterDays: days(60),
      repeatEveryDays: days(30),
      ...emailFor('review_overdue'),
    })
    .refine(hasEmail, chooseEmail),
  opening: z
    .strictObject({ enabled: z.boolean(), ...emailFor('report_open') })
    .refine(hasEmail, chooseEmail)
    .optional(),
  report: z
    .strictObject({
      enabled: z.boolean(),
      repeatEveryDays: days(30),
      ...emailFor('report_overdue'),
    })
    .refine(hasEmail, chooseEmail)
    .optional(),
  escalation: z
    .strictObject({ enabled: z.boolean(), ...emailFor('report_escalated') })
    .refine(hasEmail, chooseEmail)
    .optional(),
});

export type ReminderSettingInput = z.infer<typeof reminderSettingInputSchema>;

/** A setting as saved: every kind present, and each named by its template alone. */
export interface StoredReminderSetting {
  readonly draft: { enabled: boolean; daysBefore: number[]; templateId: string | null };
  readonly review: {
    enabled: boolean;
    overdueAfterDays: number;
    repeatEveryDays: number;
    templateId: string | null;
  };
  readonly opening: { enabled: boolean; templateId: string | null };
  readonly report: { enabled: boolean; repeatEveryDays: number; templateId: string | null };
  readonly escalation: { enabled: boolean; templateId: string | null };
}

/**
 * The changes from one setting to the next, or none; `before` is null for a
 * round's first. Draft days are recorded as text, largest first, like
 * `14,7,1`, so their order as sent changes nothing. New words show as a new
 * template id.
 */
export function reminderSettingDiff(
  before: StoredReminderSetting | null,
  after: StoredReminderSetting,
): ConfigDiff {
  const flat = ({ draft, review, opening, report, escalation }: StoredReminderSetting) => ({
    draft: { ...draft, daysBefore: [...draft.daysBefore].sort((a, b) => b - a).join(',') },
    review,
    opening,
    report,
    escalation,
  });
  return configDiff(before === null ? null : flat(before), flat(after));
}
