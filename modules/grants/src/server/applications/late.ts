// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ExpressionBuilder } from '@pixel-scientists/db';

/**
 * Whether an application counts as late today, in a query that has it as `a`
 * and its round as `r`. The mark stored when it was submitted never changes,
 * but one submitted before a deadline that has moved since is no longer late
 * (#1173). A deadline brought forward makes nothing late.
 */
export const stillLate = (
  eb: ExpressionBuilder<
    { a: { submitted_late: boolean; submitted_at: Date }; r: { closes_at: Date } },
    'a' | 'r'
  >,
) =>
  eb
    .and([eb('a.submitted_late', '=', true), eb('a.submitted_at', '>=', eb.ref('r.closes_at'))])
    .$castTo<boolean>();
