// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the flow designer reads when it opens, defined once so useLoad reads
// again only when asked.

import { call } from '@pixel-scientists/domain/api';

import { getFlowOptions, getRoundFlow, getSubmissionFlow } from '../../contracts/index.ts';
import { loadRound } from '../programme/loaders.ts';

/** The round, its stages, its flow and what a flow can name. */
export async function loadFlowPage(roundId: string) {
  const [round, { flow, updatedAt }, options] = await Promise.all([
    loadRound(roundId),
    call(getRoundFlow, { params: { roundId } }),
    call(getFlowOptions, { params: { roundId } }),
  ]);
  return { ...round, flow, options, updatedAt };
}

export const loadSubmissionFlow = (submissionId: string) =>
  call(getSubmissionFlow, { params: { submissionId } });
