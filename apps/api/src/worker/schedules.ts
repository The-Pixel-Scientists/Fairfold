// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every cron schedule, in one list (queue, cron in Europe/London, payload).
// The worker registers exactly these at start and removes any other. Only
// platform queues can be scheduled, one schedule each, and no payload names
// a tenant. The nightly retention job runs at 03:30, clear of the hour a clock
// change repeats or skips. The sanctions list download runs each morning at
// 06:15, so screening that day works from a list no more than a day old, and
// the charity register downloads follow at 06:30, for the same reason.
// Open grants data is loaded at 04:45, before anybody is looking at the map.
// Warehouse feeds are looked at hourly at 40 minutes past, clear of the
// hour's other jobs; a daily feed runs at the first look a day after its last.
// Logged email is sent its job as it arrives; every 15 minutes each tenant is
// sent another, which logs any message a failed run left waiting.
// Scheduled reports are scanned at ten past each hour, so a report due at
// the hour goes out within a few minutes of it. Rights requests due within a
// week or late are looked for at 07:45, so their reminders are waiting when
// the working day starts. Volunteers' checks and training that lapse follow at
// 07:50, and bids and reports coming due at 08:05. Candidates' records whose time is up are deleted at 04:40, before
// anyone starts work. The accounts package is asked where each record sent to
// it stands at 05:10, before anyone is at work in either. Members are
// asked to renew and reminded at 08:15, so an email comes at a sensible hour, and
// Case Management's clients are reminded of their appointments in the same run.
// Members of staff who watch a form are told of its new responses every
// quarter of an hour, off the quarters the other jobs keep. The outbox relay
// looks for new events every minute; without it no webhook is ever sent.

import { defineSchedule, type JobSchedule } from '@pixel-scientists/db/jobs';

import {
  connectFanOutQueue,
  fanOutQueue,
  fileFanOutQueue,
  finderFanOutQueue,
  financeFanOutQueue,
  fundraisingFanOutQueue,
  mailLogFanOutQueue,
  warehouseFanOutQueue,
  reportFanOutQueue,
  passportFanOutQueue,
  privacyFanOutQueue,
  formsFanOutQueue,
  volunteersFanOutQueue,
  peopleFanOutQueue,
  membershipFanOutQueue,
} from './jobs/index.ts';
import { auditPurgeQueue, retentionSweepQueue } from './jobs/retention.ts';
import { openGrantsQueue } from './jobs/open-grants.ts';
import { registerQueue } from './jobs/registers.ts';
import { sanctionsListQueue } from './jobs/sanctions-list.ts';
import { outboxSchedule } from './outbox/index.ts';

export const schedules: readonly JobSchedule[] = [
  outboxSchedule,
  defineSchedule(fanOutQueue, '0 * * * *', {
    target: 'platform.idempotency_purge',
    also: 'platform.job_request_expiry',
    andAlso: 'grants.reminder_scan',
  }),
  defineSchedule(fileFanOutQueue, '0 2 * * *', { target: 'platform.file_scan' }),
  defineSchedule(auditPurgeQueue, '30 3 * * *', { target: retentionSweepQueue.name }),
  defineSchedule(connectFanOutQueue, '20 4 * * *', { target: 'connect.sweep' }),
  defineSchedule(peopleFanOutQueue, '40 4 * * *', { target: 'people.clear_scan' }),
  defineSchedule(membershipFanOutQueue, '15 8 * * *', {
    target: 'membership.daily_scan',
    also: 'cases.reminder_scan',
  }),
  defineSchedule(financeFanOutQueue, '10 5 * * *', { target: 'finance.accounts_scan' }),
  defineSchedule(fundraisingFanOutQueue, '50 4 * * *', { target: 'fundraising.payment_scan' }),
  defineSchedule(openGrantsQueue, '45 4 * * *', {}),
  defineSchedule(sanctionsListQueue, '15 6 * * *', {}),
  defineSchedule(registerQueue, '30 6 * * *', {}),
  defineSchedule(warehouseFanOutQueue, '*/5 * * * *', { target: 'platform.warehouse_scan' }),
  defineSchedule(mailLogFanOutQueue, '*/15 * * * *', {
    target: 'crm.mail_log',
    also: 'grants.reply_mail',
  }),
  defineSchedule(reportFanOutQueue, '10 * * * *', {
    target: 'insight.report_schedule_scan',
    also: 'engage.service_scan',
  }),
  defineSchedule(privacyFanOutQueue, '45 7 * * *', {
    target: 'privacy.request_reminder_scan',
    also: 'platform.access_alert_scan',
    andAlso: 'cases.erase_due',
  }),
  defineSchedule(formsFanOutQueue, '7-59/15 * * * *', { target: 'forms.notice_scan' }),
  defineSchedule(volunteersFanOutQueue, '50 7 * * *', { target: 'volunteers.reminder_scan' }),
  // Documents running out are reminded about just after.
  defineSchedule(passportFanOutQueue, '55 7 * * *', { target: 'passport.document_reminder_scan' }),
  defineSchedule(finderFanOutQueue, '5 8 * * *', { target: 'finder.reminder_scan' }),
];
