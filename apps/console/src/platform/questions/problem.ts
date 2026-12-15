// SPDX-License-Identifier: AGPL-3.0-or-later

import { asProblem } from '@pixel-scientists/ui';

/** What the server said was wrong, or a plain message when it could not be reached. */
export const asProblemText = (error: unknown) =>
  asProblem(error)?.detail ?? 'That did not work. Try again.';
