// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';

import {
  acceptReport,
  getLadder,
  listReports,
  remindReport,
  removeReport,
  returnReport,
  scheduleReport,
} from '../../contracts/index.ts';
import type { LadderQuery, ReportInput } from '../../contracts/index.ts';

export const loadReports = (submissionId: string) =>
  call(listReports, { params: { submissionId } });

export const addReport = (submissionId: string, body: ReportInput) =>
  call(scheduleReport, { params: { submissionId }, body }, { idempotencyKey: crypto.randomUUID() });

export const deleteReport = (submissionId: string, reportId: string) =>
  call(removeReport, { params: { submissionId, reportId } });

export const accept = (submissionId: string, reportId: string) =>
  call(acceptReport, { params: { submissionId, reportId } });

export const sendBack = (
  submissionId: string,
  reportId: string,
  reason: string,
  sections: readonly { sectionId: string; note: string }[] = [],
) =>
  call(
    returnReport,
    { params: { submissionId, reportId }, body: { reason, sections: [...sections] } },
    { idempotencyKey: crypto.randomUUID() },
  );

export const remind = (submissionId: string, reportId: string) =>
  call(
    remindReport,
    { params: { submissionId, reportId } },
    { idempotencyKey: crypto.randomUUID() },
  );

export const loadLadder = (query: LadderQuery = {}) => call(getLadder, { query });
