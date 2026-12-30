// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The jobs the worker takes from the modules (ADR 0009, ADR 0016). The grants
// release email, message notification and reminder jobs send through the mail server the worker is given.
// The rest come from the module compositions (apps/api/src/modules/).

import { applicationsForFigures } from '@pixel-scientists/grants/server';
import {
  organisationsForFigures,
  partyErasureTarget,
  partyMergeSet,
  partyPersonalData,
} from '@pixel-scientists/party/server';

import { boardPackJob } from '../board-packs.ts';
import { csvExportJob } from '../csv-exports.ts';
import { releaseEmailJob } from '../decision-emails.ts';
import { messageNotificationJob } from '../message-notifications.ts';
import { refereeReminderJob, reminderScanJob, reminderSendJob } from '../reminders.ts';
import { voteLinkJob, voteLinksJob } from '../vote-emails.ts';
import { accessAlertJobs } from '../platform/break-glass/index.ts';
import { auditLogExportJob } from '../platform/audit-log/index.ts';
import { warehouseFeedJobs } from '../platform/warehouse/feeds/jobs.ts';
import { feedKeys } from '../platform/warehouse/feeds/seal.ts';
import { METADATA_TOKEN_URL } from '../platform/warehouse/feeds/bigquery.ts';
import { pinnedFetch } from '../outbound/pinned.ts';
import { mailLogJob } from '../email/inbound/job.ts';
import { tokenAddress } from '../email/inbound/receive.ts';
import { replyMailJob } from '../email/inbound/replies.ts';
import { erasureJob, heldBy } from '../platform/erasure/index.ts';
import { notesPlatform } from '../platform/notes/index.ts';
import { subjectAccessJob } from '../platform/subject-access/index.ts';
import {
  collectModuleJobs,
  composedFor,
  moduleDependencies,
  type Mail,
  type ModuleInputs,
  tenantTimeZone,
} from '../modules.ts';
import type { ModuleJob } from './registry.ts';

export function workerModuleJobs(mail: Mail, inputs: ModuleInputs = {}): readonly ModuleJob[] {
  const composed = composedFor({ ...inputs, mail });
  const { jobOutputs: outputs, files } = moduleDependencies(inputs);
  const warehouse = inputs.settings?.warehouse;
  const mailLog = inputs.settings?.mailLog;
  // What an applicant is emailed is part of a conversation, and takes replies where mail comes in.
  const conversationMail = {
    ...mail,
    notes: notesPlatform,
    replyAddress:
      mailLog === undefined ? undefined : (token: string) => tokenAddress(mailLog, token),
  };
  return collectModuleJobs([
    {
      jobs: [
        releaseEmailJob(conversationMail),
        messageNotificationJob(conversationMail),
        reminderScanJob(),
        reminderSendJob(conversationMail),
        refereeReminderJob(mail),
        voteLinksJob(),
        voteLinkJob(mail),
        erasureJob({
          contributions: composed.erasure,
          held: heldBy(composed.holds),
          target: partyErasureTarget,
        }),
        subjectAccessJob({ contributions: composed.subjectData, mergeSet: partyMergeSet, outputs }),
        auditLogExportJob(outputs),
        mailLogJob({ files, domain: mailLog?.domain }),
        replyMailJob({ files, authservId: mailLog?.authservId }),
        ...accessAlertJobs({ records: composed.restricted, mail }),
        csvExportJob({ outputs, tenantTimeZone }),
        boardPackJob({ outputs, tenantTimeZone }),
        ...warehouseFeedJobs({
          contributions: composed.warehouse,
          personal: partyPersonalData,
          holders: {
            organisations: organisationsForFigures,
            applications: applicationsForFigures,
          },
          keys: warehouse?.secret === undefined ? undefined : feedKeys(warehouse.secret),
          hostingIdentity: warehouse?.hostingIdentity ?? false,
          privateNetwork: warehouse?.privateNetwork ?? false,
          fetch: (input, init) => globalThis.fetch(input, init),
          metadataFetch: pinnedFetch(new URL(METADATA_TOKEN_URL)),
        }),
      ],
    },
    composed,
  ]);
}
