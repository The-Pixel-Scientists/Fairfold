// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the references pages read and send. Defined once, here, so useLoad
// reads again only when a page asks it to.

import { call } from '@pixel-scientists/domain/api';

import {
  getReferenceQuestions,
  listApplicantReferences,
  setReferenceQuestions,
} from '../../contracts/index.ts';
import type { ReferenceQuestionsInput } from '../../contracts/index.ts';

export const loadApplicantReferences = (submissionId: string) =>
  call(listApplicantReferences, { params: { submissionId } });

export const loadQuestions = () => call(getReferenceQuestions, {});

export const saveQuestions = (
  body: ReferenceQuestionsInput,
  options: { readonly openedAt?: string },
) => call(setReferenceQuestions, { body }, options);
