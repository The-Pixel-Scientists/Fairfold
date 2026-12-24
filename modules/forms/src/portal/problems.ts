// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a refused request means to a page. The problems this module adds each
// have a type of their own, and anything else is worded by the API.

import { idempotencyProblems, ProblemError } from '@pixel-scientists/domain/api';

import { portalFormProblems, publicFormProblems } from '../contracts/index.ts';

export interface FieldProblem {
  field: string;
  message: string;
}

export type SubmitFailure =
  | 'form_changed'
  /** Closed, full, or already answered by this person: sending again can't help. */
  | 'form_over'
  | 'proof_invalid'
  | 'other';

const over: readonly string[] = Object.values(portalFormProblems).map(({ type }) => type);

/** The problems this module adds, whose words are its own. */
const own = [...Object.values(publicFormProblems), ...Object.values(portalFormProblems)];

export function failureOf(error: ProblemError): SubmitFailure {
  if (error.type === publicFormProblems.formChanged.type) return 'form_changed';
  if (over.includes(error.type)) return 'form_over';
  if (error.type === publicFormProblems.proofInvalid.type) return 'proof_invalid';
  return 'other';
}

/** The words for a refusal: the catalogue's own for the problems this module adds. */
export function wordsFor(error: unknown): string {
  if (!(error instanceof ProblemError)) {
    return 'Something went wrong. Check your connection and try again.';
  }
  return own.find(({ type }) => type === error.type)?.detail ?? error.message;
}

/** The answers the server refused, by the id of the question: `body.answers.f_name` is `f_name`. */
export function fieldProblemsOf(error: unknown): FieldProblem[] {
  if (!(error instanceof ProblemError)) return [];
  return error.errors
    .map(({ field, message }) => ({
      field: field.replace(/^(?:body\.)?(?:answers\.)?/, ''),
      message,
    }))
    .filter(({ field }) => /^[A-Za-z0-9_]/.test(field));
}

/**
 * The key to send again when a submission may not have arrived or is still
 * being handled, so a retry cannot send it twice. Otherwise the next try is a
 * new submission, with a key of its own.
 */
export function retryKeyOf(error: unknown): string | undefined {
  if (!(error instanceof ProblemError) || error.idempotencyKey === null) return undefined;
  const unsure =
    error.status === 0 || error.status >= 500 || error.type === idempotencyProblems.inProgress.type;
  return unsure ? error.idempotencyKey : undefined;
}
