// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the screens for asks to change a grant read and send (ADR 0097).

import { call } from '@pixel-scientists/domain/api';

import {
  answerVariationRequest,
  getChangeKinds,
  getChangeOptions,
  listVariationRequests,
  logChanges,
  setChangeKinds,
  withdrawLoggedChange,
} from '../../contracts/index.ts';
import type {
  AnswerVariationRequest,
  ChangeKindsInput,
  LogChangesInput,
} from '../../contracts/index.ts';

export const loadVariationAsks = (submissionId: string) =>
  call(listVariationRequests, { params: { submissionId } });

export const loadChangeOptions = (submissionId: string) =>
  call(getChangeOptions, { params: { submissionId } });

/** `again` is the key a lost attempt sent, so trying again writes each change down once. */
export const saveChanges = (
  params: { submissionId: string; messageId: string },
  body: LogChangesInput,
  again: Readonly<{ idempotencyKey: string }>,
) => call(logChanges, { params, body }, again);

export const answerAsk = (submissionId: string, requestId: string, body: AnswerVariationRequest) =>
  call(answerVariationRequest, { params: { submissionId, requestId }, body });

export const takeBack = (submissionId: string, requestId: string) =>
  call(withdrawLoggedChange, { params: { submissionId, requestId } });

export const loadChangeKinds = () => call(getChangeKinds, {});

export const saveChangeKinds = (body: ChangeKindsInput, options: { readonly openedAt?: string }) =>
  call(setChangeKinds, { body }, options);
