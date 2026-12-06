// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Checks a form makes before it asks the API, in words about the box each
// was typed in. The contract's own checks run when the request is made.

import { ProblemError } from '@pixel-scientists/domain/api';
import { messages } from '@pixel-scientists/domain/platform';
import type { FieldProblem } from '@pixel-scientists/domain/platform';

/** Stops a save with these problems, as call() does for input it refuses. Does nothing when there are none. */
export function refuse(problems: readonly FieldProblem[]): void {
  if (problems.length > 0) throw new ProblemError(400, messages.fixFields, { errors: problems });
}
