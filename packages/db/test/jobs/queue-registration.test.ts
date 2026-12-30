// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The platform's queues (migrations 0029, 0043, 0053, 0061, 0063, 0089, 0098,
// 0102, 0118, 0185, 0294, 0295, 0312 and 0439): each is registered with its kind and a dead-letter queue
// <queue>.dead of the same kind, each can be defined in code under its
// registered name, and no other queue is registered but pg-boss's cron queue
// (migration 0036) and the job tests' own.

import { describe, expect, it } from 'vitest';

import { createDatabase } from '../../src/database.ts';
import { jobRequestPayload } from '../../src/job-request.ts';
import { defineQueue, eventJobQueue } from '../../src/jobs/queue.ts';
import { queueRegistrationProblems } from '../../src/jobs/registration.ts';
import { databaseSettings, withClient } from '../connect.ts';

const PLATFORM = [
  'platform.fan_out',
  'platform.audit_purge',
  'platform.file_fan_out',
  'assure.sanctions_list_refresh',
  'assure.register_refresh',
  'platform.outbox_relay',
  'platform.connect_fan_out',
  'platform.warehouse_fan_out',
  'crm.mail_log_fan_out',
  'platform.report_fan_out',
  'platform.privacy_fan_out',
  'forms.notice_fan_out',
  'platform.volunteers_fan_out',
  'platform.membership_fan_out',
  'platform.passport_fan_out',
  'platform.finder_fan_out',
  'platform.finance_fan_out',
  'platform.people_fan_out',
  'platform.fundraising_fan_out',
  'atlas.open_grants_refresh',
];
const TENANT = [
  'platform.file_scan',
  'platform.upload_scan',
  'platform.idempotency_purge',
  'platform.subject_access_export',
  'platform.erasure',
  'platform.job_request_expiry',
  'platform.retention_sweep',
  'platform.view_csv_export',
  'platform.audit_log_export',
  'platform.board_pack',
  'platform.signature_send',
  'platform.signature_refresh',
  'grants.release_email',
  'grants.message_notification',
  'grants.reminder_scan',
  'grants.reminder_send',
  'grants.referee_reminder',
  'grants.vote_links',
  'grants.vote_link',
  'assure.registry_refresh',
  'assure.screening',
  'crm.import_parse',
  'privacy.deadline_reminder_send',
  'privacy.request_reminder_scan',
  'privacy.request_reminder_send',
  'platform.access_alert_scan',
  'platform.access_alert_send',
  'cases.erase_due',
  'forms.notice_scan',
  'forms.notice_send',
  'forms.receipt_send',
  'forms.place_send',
  'insight.publication_prepare',
  'insight.report_schedule_scan',
  'insight.report_email_send',
  'engage.mailing_send',
  'engage.service_scan',
  'engage.service_work',
  'passport.document_reminder_scan',
  'passport.document_reminder_send',
  'passport.document_copy',
  'finder.reminder_scan',
  'finder.reminder_send',
  'finance.owed_email',
  'finance.accounts_scan',
  'finance.accounts_work',
  'fundraising.letter_email',
  'fundraising.payment_scan',
  'fundraising.payment_read',
  'governance.proposal_email',
  'governance.comment_email',
  'platform.outbox_tenant',
  'outbox.probe',
  'outbox.webhooks',
  'connect.webhook_send',
  'connect.sweep',
  'platform.warehouse_scan',
  'platform.warehouse_feed',
  'platform.warehouse_read',
  'crm.mail_log',
  'grants.reply_mail',
  'volunteers.notice_send',
  'volunteers.reminder_scan',
  'volunteers.reminder_send',
  'cases.reminder_scan',
  'cases.reminder_send',
  'membership.daily_scan',
  'membership.notice_send',
  'people.clear_scan',
  'people.notice_send',
];
const EVENTS = ['crm', 'assure'] as const;

/** Each source queue's name, kind and dead-letter queue. */
const EXPECTED = [
  { name: '__pgboss__send-it', kind: 'platform', dead_letter: null },
  ...[
    ...PLATFORM.map((name) => [name, 'platform'] as const),
    ...[...TENANT, ...EVENTS.map((module) => `events.${module}`)].map(
      (name) => [name, 'tenant'] as const,
    ),
  ].flatMap(([name, kind]) => [
    { name, kind, dead_letter: `${name}.dead` },
    { name: `${name}.dead`, kind, dead_letter: null },
  ]),
];

/**
 * Queues the job tests register while they run: S11-48's test queues, and
 * events.insight, which publish.test.ts adds until the insight schema
 * migration registers it.
 */
const isTestQueue = (name: string) => name.startsWith('test_jobs_') || name === 'events.insight';

describe('the registered queues', () => {
  it('are the platform queues, each with its dead-letter queue of the same kind', () =>
    withClient('migrator', async (client) => {
      const { rows } = await client.query<{ name: string; kind: string; dead_letter: string }>(
        `SELECT r.name, r.kind, q.dead_letter
           FROM app.job_queue r JOIN pgboss.queue q ON q.name = r.name
          ORDER BY r.name`,
      );
      const registered = rows.filter(({ name }) => !isTestQueue(name));
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
      expect(registered.sort(byName)).toEqual([...EXPECTED].sort(byName));
    }));

  it('can each be defined in code under its registered name and kind', async () => {
    for (const name of PLATFORM) defineQueue(name, 'platform', jobRequestPayload);
    for (const name of TENANT) defineQueue(name, 'tenant', jobRequestPayload);
    for (const module of EVENTS) eventJobQueue(module);
    const api = createDatabase<unknown>(databaseSettings('app_api', 1));
    try {
      expect(await queueRegistrationProblems(api)).toEqual([]);
    } finally {
      await api.destroy();
    }
  });
});
