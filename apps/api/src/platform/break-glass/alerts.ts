// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Telling people that a restricted record was reached in an unusual way (ADR
// 0037, ADR 0081). `app.access_alert` holds one row for each member told:
// the database writes them with what they are about, and each is one job and
// one email. The email says what kind of thing happened and links to a page
// behind the sign-in. It names no person, no record and no reason, because a
// mailbox is read by more people than one.
//
// Each morning the scan adds the alerts that only time causes, and sends any
// row an earlier job left waiting.

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import type { Permission } from '@pixel-scientists/domain/platform';
import type { MailSender } from '@pixel-scientists/grants/server';
import { z } from 'zod';

import type { TenantTransaction } from '../../database.ts';
import type { ModuleJob } from '../../worker/registry.ts';
import { consoleLink, memberContact } from '../members/contact.ts';
import { membersWith } from '../members.ts';
import type { RestrictedRecord } from './record.ts';
import { accessTables, type AlertKind } from './tables.ts';

/** Migration 0431's queues: the morning scan holds a slot, the send one alert's id. */
export const accessAlertScanQueue = defineQueue(
  'platform.access_alert_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const accessAlertSendQueue = defineQueue(
  'platform.access_alert_send',
  'tenant',
  z.strictObject({ alertId: idSchema }),
);

/** How long a grant waits for its review before every administrator is told. */
export const REVIEW_DAYS = 3;
/** How often the reviewers are told again of a record that nobody can open. */
const UNREACHED_DAYS = 7;

const REVIEW: Permission = 'platform.break_glass.review';
const REVIEW_PAGE = '/emergency-access';

/** Mail server failures worth another try. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

interface Words {
  readonly subject: string;
  readonly lead: string;
}

const words: Readonly<Record<AlertKind, Words>> = {
  opened: {
    subject: 'A restricted record was opened in an emergency',
    lead: 'Someone used emergency access to open a restricted record. It lasts one hour. An administrator or a safeguarding lead needs to look at why, and record whether it was justified.',
  },
  opened_often: {
    subject: 'Emergency access has been used three times in a day',
    lead: 'One member of your team has now used emergency access three times or more in 24 hours. Please check whether it was needed.',
  },
  not_justified: {
    subject: 'Emergency access was recorded as not justified',
    lead: 'A review found that someone opened a restricted record without good enough reason. Please decide what needs to happen next, including whether to log a personal data breach.',
  },
  not_reviewed: {
    subject: 'Emergency access is still waiting for a review',
    lead: `Someone opened a restricted record in an emergency more than ${String(REVIEW_DAYS)} days ago, and nobody has recorded whether it was justified.`,
  },
  nobody_reaches: {
    subject: 'A restricted record has nobody left who can open it',
    lead: 'Everyone who could open a restricted record has left or been taken off it. Please give it to someone.',
  },
  handed_on: {
    subject: 'A restricted record was given to someone new',
    lead: 'A restricted record that nobody could open has been given to a member of your team.',
  },
  copy_wanted: {
    subject: 'A copy of a restricted record is wanted',
    lead: 'Someone has asked for the information held about them, and that includes a record you are on. Please read it, then give them a copy or record why it is being withheld. The date it is due is on the first page of the tool.',
  },
};

/** The email, in the words of docs/CONTENT-STYLE.md. */
export function accessAlertEmail(input: {
  readonly kind: AlertKind;
  readonly givenName: string | null;
  readonly link: string | null;
}): { readonly subject: string; readonly text: string } {
  const { subject, lead } = words[input.kind];
  return {
    subject,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      lead,
      '',
      input.link === null ? 'Sign in to Fairfold to see it.' : `See it here: ${input.link}`,
      '',
      'This email does not say who or what the record is about. That stays in Fairfold.',
    ].join('\n'),
  };
}

export interface AccessAlertDependencies {
  readonly records: readonly RestrictedRecord[];
  readonly mail: { readonly sender: MailSender; readonly consoleAddress?: string | null };
}

async function addUnreviewed(tx: TenantTransaction): Promise<void> {
  const db = accessTables(tx);
  const waiting = await db
    .selectFrom('app.break_glass')
    .leftJoin(
      'app.break_glass_review',
      'app.break_glass_review.break_glass_id',
      'app.break_glass.id',
    )
    .select('app.break_glass.id')
    .where('app.break_glass_review.id', 'is', null)
    .where('app.break_glass.granted_at', '<', new Date(Date.now() - REVIEW_DAYS * 86_400_000))
    .limit(200)
    .execute();
  if (waiting.length === 0) return;
  const admins = await membersWith(tx, 'platform.members.manage');
  if (admins.length === 0) return;
  await db
    .insertInto('app.access_alert')
    .values((eb) =>
      waiting.flatMap(({ id }) =>
        admins.map((member) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          kind: 'not_reviewed' as const,
          break_glass_id: id,
          recipient_membership_id: member,
        })),
      ),
    )
    // Once for each grant and administrator, however many mornings it waits.
    .onConflict((oc) => oc.doNothing())
    .execute();
}

async function addUnreached(
  tx: TenantTransaction,
  records: readonly RestrictedRecord[],
): Promise<void> {
  const reviewers = await membersWith(tx, REVIEW);
  if (reviewers.length === 0) return;
  const db = accessTables(tx);
  for (const { descriptor, unreached } of records) {
    const waiting = await unreached(tx);
    if (waiting.length === 0) continue;
    const told = await db
      .selectFrom('app.access_alert')
      .select(['record_id', 'recipient_membership_id'])
      .where('kind', '=', 'nobody_reaches')
      .where('record_type', '=', descriptor.record)
      .where('created_at', '>', new Date(Date.now() - UNREACHED_DAYS * 86_400_000))
      .execute();
    const known = new Set(
      told.map((row) => `${row.record_id ?? ''} ${row.recipient_membership_id}`),
    );
    const missing = waiting.flatMap(({ id }) =>
      reviewers.filter((member) => !known.has(`${id} ${member}`)).map((member) => ({ id, member })),
    );
    for (let start = 0; start < missing.length; start += 500) {
      await db
        .insertInto('app.access_alert')
        .values((eb) =>
          missing.slice(start, start + 500).map(({ id, member }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            kind: 'nobody_reaches' as const,
            record_type: descriptor.record,
            record_id: id,
            recipient_membership_id: member,
          })),
        )
        .execute();
    }
  }
}

export function accessAlertJobs({ records, mail }: AccessAlertDependencies): readonly ModuleJob[] {
  const scan: ModuleJob = {
    queue: accessAlertScanQueue,
    handler: async (tx, job) => {
      if (!accessAlertScanQueue.data.safeParse(job.data).success) {
        throw new JobError('invalid_payload');
      }
      await addUnreviewed(tx);
      await addUnreached(tx, records);
      const pending = await accessTables(tx)
        .selectFrom('app.access_alert')
        .select('id')
        .where('status', '=', 'pending')
        .orderBy('created_at')
        .limit(1000)
        .execute();
      for (const { id } of pending) {
        await sendJob(tx, accessAlertSendQueue, { alertId: id }, job.context, {
          singletonOn: ['alertId'],
        });
      }
    },
  };

  const send: ModuleJob = {
    queue: accessAlertSendQueue,
    handler: async (tx, job) => {
      const payload = accessAlertSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const { alertId } = payload.data;
      const db = accessTables(tx);
      const alert = await db
        .selectFrom('app.access_alert')
        .leftJoin('app.break_glass', 'app.break_glass.id', 'app.access_alert.break_glass_id')
        .select([
          'app.access_alert.kind',
          'app.access_alert.status',
          'app.access_alert.recipient_membership_id as recipient',
          'app.access_alert.record_type',
          'app.break_glass.record_type as opened_type',
        ])
        .where('app.access_alert.id', '=', alertId)
        .forUpdate('app.access_alert')
        .executeTakeFirst();
      if (alert === undefined) throw new JobError('not_found');
      if (alert.status !== 'pending') return;
      const finish = (status: 'sent' | 'skipped' | 'failed') =>
        db.updateTable('app.access_alert').set({ status }).where('id', '=', alertId).execute();

      // A reviewer goes to the review page. Anyone else is told only while they may read such records.
      const record = records.find(
        ({ descriptor }) => descriptor.record === (alert.record_type ?? alert.opened_type),
      );
      const reviewer =
        alert.kind === 'copy_wanted' ? null : await memberContact(tx, alert.recipient, REVIEW);
      const contact =
        reviewer ??
        (record === undefined ? null : await memberContact(tx, alert.recipient, record.permission));
      if (contact === null || contact.email === '') {
        await finish('skipped');
        return;
      }
      const page = reviewer === null ? (record?.page ?? REVIEW_PAGE) : REVIEW_PAGE;
      const sent = await mail.sender.send({
        to: contact.email,
        ...accessAlertEmail({
          kind: alert.kind,
          givenName: contact.givenName,
          link: await consoleLink(tx, mail.consoleAddress ?? null, page),
        }),
        requestId: job.context.requestId,
      });
      if (!sent.sent && TRANSIENT.has(sent.code)) throw new JobError('internal');
      await finish(sent.sent ? 'sent' : 'failed');
    },
  };

  return [scan, send];
}
