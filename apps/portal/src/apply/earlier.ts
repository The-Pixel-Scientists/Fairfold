// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which applications somebody may copy answers from: any other they work on
// for the same applicant. The list the API sends holds no other.

import type { Application, ApplicationSummary } from '@pixel-scientists/grants/contracts';

/** Whether answers can go into it: one being written, once the first questions say it can be sent. */
export const takesAnswers = ({ status, eligibility }: Application): boolean =>
  status === 'in_progress' && eligibility.status === 'eligible';

/** The other applications of the same applicant, the most recently changed first, as the list has them. */
export const earlierOf = (
  application: Pick<Application, 'id' | 'organisation'>,
  all: readonly ApplicationSummary[],
): ApplicationSummary[] =>
  // Somebody applying as themselves has their own id here, which no organisation has.
  all.filter(
    ({ id, organisation }) =>
      id !== application.id && organisation.id === application.organisation.id,
  );
