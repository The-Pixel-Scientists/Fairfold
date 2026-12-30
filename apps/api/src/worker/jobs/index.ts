// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The platform jobs. A later platform task adds its handler to the list
// below, one line each, in lane order.

import type { JobHandler } from '@pixel-scientists/db/jobs';

import { esignHandlers, type EsignJobDependencies } from '../../platform/documents/esign/index.ts';
import type { FilesJobDependencies } from '../../platform/files/index.ts';
import { defineFanOut, fanOutHandler } from './fan-out.ts';
import { filesHandler } from './files.ts';
import { uploadScanHandler } from './upload-scan.ts';
import type { RunLogger } from '../job-logger.ts';
import { idempotencyPurgeHandler } from './idempotency-purge.ts';
import { jobRequestExpiryHandler } from './job-request-expiry.ts';
import { auditPurgeHandler, retentionSweepHandler } from './retention.ts';
import { openGrantsHandler, type OpenGrantsDependencies } from './open-grants.ts';
import { registerHandler, type RegisterDownloads } from './registers.ts';
import { sanctionsListHandler, type SanctionsListDependencies } from './sanctions-list.ts';

/** Tenant queues the hourly fan-out may send to; each is registered in app.job_queue. */
export const fanOutQueue = defineFanOut('platform.fan_out', [
  'platform.idempotency_purge',
  'platform.job_request_expiry',
  'grants.reminder_scan',
]);

/** Migration 0043's daily fan-out, which sends each tenant its files job. */
export const fileFanOutQueue = defineFanOut('platform.file_fan_out', ['platform.file_scan']);

/** With no list address the daily sanctions list job runs and does nothing. */
const NO_SANCTIONS_LIST: SanctionsListDependencies = { url: undefined, fetcher: fetch };

/** With no register address the daily register job does the same. */
const NO_REGISTERS: RegisterDownloads = { urls: {}, fetcherFor: () => fetch };
/** With no source the daily open grants load withdraws any there once were. */
const NO_OPEN_GRANTS: OpenGrantsDependencies = { sources: [], fetcherFor: () => fetch };

/**
 * Migration 0312's hourly fan-out, which sends each tenant insight's scan of scheduled reports,
 * and the look at its mailing service (ADR 0131).
 */
export const reportFanOutQueue = defineFanOut('platform.report_fan_out', [
  'insight.report_schedule_scan',
  'engage.service_scan',
]);

/** Migration 0185's daily fan-out, which sends each tenant connect's sweep of run-out tokens and old deliveries. */
export const connectFanOutQueue = defineFanOut('platform.connect_fan_out', ['connect.sweep']);

/** Migration 0294's fan-out every five minutes, which sends each tenant its warehouse feed scan (ADR 0085). */
export const warehouseFanOutQueue = defineFanOut('platform.warehouse_fan_out', [
  'platform.warehouse_scan',
]);

/**
 * Migration 0295's fan-out, which looks for logged email a missed job left waiting (ADR 0062),
 * and for replies to conversations (ADR 0096).
 */
export const mailLogFanOutQueue = defineFanOut('crm.mail_log_fan_out', [
  'crm.mail_log',
  'grants.reply_mail',
]);

/**
 * Migration 0390's daily fan-out: each tenant's scan for rights requests to
 * remind people of, for emergency access to chase (ADR 0081), and for closed
 * cases whose time is up.
 */
export const privacyFanOutQueue = defineFanOut('platform.privacy_fan_out', [
  'privacy.request_reminder_scan',
  'platform.access_alert_scan',
  'cases.erase_due',
]);

/** Migration 0458's fan-out, which sends each tenant forms' scan for members to tell about new responses. */
export const formsFanOutQueue = defineFanOut('forms.notice_fan_out', ['forms.notice_scan']);

/** Migration 0411's daily fan-out, which sends each tenant the scan for volunteers' checks and training that lapse. */
export const volunteersFanOutQueue = defineFanOut('platform.volunteers_fan_out', [
  'volunteers.reminder_scan',
]);

/** Migration 0420's daily fan-out, which sends each tenant passport's scan for documents running out. */
export const passportFanOutQueue = defineFanOut('platform.passport_fan_out', [
  'passport.document_reminder_scan',
]);

/** Migration 0424's daily fan-out, which sends each tenant its look at the accounts package (ADR 0073). */
export const financeFanOutQueue = defineFanOut('platform.finance_fan_out', [
  'finance.accounts_scan',
]);

/** Migration 0505's nightly fan-out, which sends each tenant its look at the payment services it connected (ADR 0103). */
export const fundraisingFanOutQueue = defineFanOut('platform.fundraising_fan_out', [
  'fundraising.payment_scan',
]);

/** Migration 0426's daily fan-out, which sends each tenant the scan for candidates whose records are due for deletion. */
export const peopleFanOutQueue = defineFanOut('platform.people_fan_out', ['people.clear_scan']);

/**
 * Migration 0449's daily fan-out, which sends each tenant the scan for renewals and reminders,
 * and the one for appointments to remind clients of (ADR 0099).
 */
export const membershipFanOutQueue = defineFanOut('platform.membership_fan_out', [
  'membership.daily_scan',
  'cases.reminder_scan',
]);

/** Migration 0461's daily fan-out, which sends each tenant the scan for bids and reports coming due. */
export const finderFanOutQueue = defineFanOut('platform.finder_fan_out', ['finder.reminder_scan']);

/** The file jobs and the job request expiry run only where the worker has the file settings, and the signature jobs where it has a provider. */
export function platformHandlers(
  logger: RunLogger,
  files?: FilesJobDependencies,
  esign?: EsignJobDependencies,
  sanctions: SanctionsListDependencies = NO_SANCTIONS_LIST,
  registers: RegisterDownloads = NO_REGISTERS,
  openGrants: OpenGrantsDependencies = NO_OPEN_GRANTS,
): readonly JobHandler<unknown>[] {
  return [
    fanOutHandler(fanOutQueue, logger),
    fanOutHandler(connectFanOutQueue, logger),
    fanOutHandler(warehouseFanOutQueue, logger),
    fanOutHandler(mailLogFanOutQueue, logger),
    fanOutHandler(reportFanOutQueue, logger),
    fanOutHandler(privacyFanOutQueue, logger),
    fanOutHandler(formsFanOutQueue, logger),
    fanOutHandler(volunteersFanOutQueue, logger),
    fanOutHandler(passportFanOutQueue, logger),
    fanOutHandler(finderFanOutQueue, logger),
    fanOutHandler(financeFanOutQueue, logger),
    fanOutHandler(fundraisingFanOutQueue, logger),
    fanOutHandler(peopleFanOutQueue, logger),
    fanOutHandler(membershipFanOutQueue, logger),
    idempotencyPurgeHandler(),
    auditPurgeHandler(logger),
    retentionSweepHandler(logger),
    sanctionsListHandler(sanctions),
    registerHandler(registers),
    openGrantsHandler(openGrants),
    ...(files === undefined
      ? []
      : [
          fanOutHandler(fileFanOutQueue, logger),
          filesHandler(files),
          uploadScanHandler(files),
          jobRequestExpiryHandler(files, logger),
        ]),
    ...(esign === undefined ? [] : esignHandlers(esign)),
  ];
}
