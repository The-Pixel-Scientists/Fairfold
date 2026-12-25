// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How audit samples read, and the calls their screens make.

import { call } from '@pixel-scientists/domain/api';
import type { TagTone } from '@pixel-scientists/ui';

import {
  auditOutcomes,
  getAuditSample,
  listAuditSamples,
  listGrantAudits,
  previewAuditPool,
} from '../../contracts/index.ts';
import type { AuditOutcome, AuditRules } from '../../contracts/index.ts';
import { pounds } from '../finance/drafts.ts';

export const AUDITS_PATH = '/audits';

export const auditPath = (sampleId: string) => `${AUDITS_PATH}/${sampleId}`;

export const outcomeTones: Record<AuditOutcome, TagTone> = {
  to_do: 'neutral',
  in_progress: 'info',
  no_issues: 'success',
  issues_found: 'warning',
  referred: 'danger',
};

export const outcomeKeys = Object.keys(auditOutcomes) as AuditOutcome[];

/** The rules of a draw in words, such as "Community Grants, decided in 2026, £5,000 to £20,000". The band is in the base currency. */
export function rulesText(
  rules: AuditRules,
  programmeTitle: string | null,
  currency: string,
): string {
  const parts = [
    rules.programmeId === null ? 'Every programme' : (programmeTitle ?? 'One programme'),
    rules.decidedYear === null ? 'any year' : `decided in ${String(rules.decidedYear)}`,
  ];
  if (rules.minAwardMinor !== null && rules.maxAwardMinor !== null) {
    parts.push(
      `${pounds(rules.minAwardMinor, currency)} to ${pounds(rules.maxAwardMinor, currency)}`,
    );
  } else if (rules.minAwardMinor !== null) {
    parts.push(`${pounds(rules.minAwardMinor, currency)} or more`);
  } else if (rules.maxAwardMinor !== null) {
    parts.push(`up to ${pounds(rules.maxAwardMinor, currency)}`);
  } else {
    parts.push('any amount');
  }
  return parts.join(', ');
}

export const loadAuditSamples = () => call(listAuditSamples, {});

export const loadAuditSample = (sampleId: string) => call(getAuditSample, { params: { sampleId } });

export const loadPool = (rules: AuditRules) => call(previewAuditPool, { body: rules });

export const loadGrantAudits = (submissionId: string) =>
  call(listGrantAudits, { params: { submissionId } });
