// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the risk register reads: each kind in the funder's own words, each
// rating as a band and a tone, and the call each screen makes.

import { call } from '@pixel-scientists/domain/api';
import type { WordingKey } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';
import { useWording } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import {
  defaultRiskCategories,
  getRiskRegister,
  listRisks,
  riskBand,
  riskBands,
} from '../../contracts/index.ts';
import type { RiskBand, RiskCategory, RiskRegisterQuery, RiskRow } from '../../contracts/index.ts';
import { grantPath } from '../finance/paths.ts';
import { submissionPath } from '../submissions/paths.ts';

export const RISKS_PATH = '/risks';

export const riskCategoryKeys = Object.keys(defaultRiskCategories) as RiskCategory[];

export const bandTones: Record<RiskBand, TagTone> = {
  low: 'success',
  medium: 'info',
  high: 'warning',
  severe: 'danger',
};

export const statusTones = { open: 'warning', managed: 'info', closed: 'neutral' } as const;

/** The band's name and the rating behind it, such as "High, 12". */
export function ratingText(rating: number): string {
  return `${riskBands[riskBand(rating)]}, ${String(rating)}`;
}

/** Whether a risk got better or worse since its last review. */
export function trendText(rating: number, previous: number | null): string | null {
  if (previous === null || previous === rating) return null;
  return rating > previous ? `Up from ${String(previous)}` : `Down from ${String(previous)}`;
}

/** What the funder calls a kind of risk, or the key where it is one Fairfold does not ship. */
export function useRiskCategoryWord(): (category: string) => string {
  const word = useWording();
  return useCallback(
    (category: string) =>
      category in defaultRiskCategories
        ? word(`risk_category.${category}` as WordingKey)
        : category,
    [word],
  );
}

export const loadRisks = (submissionId: string) => call(listRisks, { params: { submissionId } });

export const loadRiskRegister = (query: RiskRegisterQuery) => call(getRiskRegister, { query });

/** A risk's record: the grant page once awarded, the application before. */
export const riskRecordPath = (row: RiskRow) =>
  row.submission.awarded ? grantPath(row.submission.id) : submissionPath(row.submission.id);
