// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The jobs the worker takes from the modules (ADR 0009, ADR 0016). The grants
// release email, message notification and reminder jobs send through the mail server the worker is given.
// The rest come from the module compositions (apps/api/src/modules/).

import { partyErasureTarget, partyMergeSet } from '@pixel-scientists/party/server';

import { csvExportJob } from '../csv-exports.ts';
import { releaseEmailJob } from '../decision-emails.ts';
import { messageNotificationJob } from '../message-notifications.ts';
import { reminderScanJob, reminderSendJob } from '../reminders.ts';
import { auditLogExportJob } from '../platform/audit-log/index.ts';
import { erasureJob } from '../platform/erasure/index.ts';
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
  const outputs = moduleDependencies(inputs).jobOutputs;
  return collectModuleJobs([
    {
      jobs: [
        releaseEmailJob(mail),
        messageNotificationJob(mail),
        reminderScanJob(),
        reminderSendJob(mail),
        erasureJob({ contributions: composed.erasure, target: partyErasureTarget }),
        subjectAccessJob({ contributions: composed.subjectData, mergeSet: partyMergeSet, outputs }),
        auditLogExportJob(outputs),
        csvExportJob({ outputs, tenantTimeZone }),
      ],
    },
    composed,
  ]);
}
