// SPDX-License-Identifier: AGPL-3.0-or-later

import { momentWords } from '@pixel-scientists/domain/platform';

/** A moment as "29 December 2026, 16:40", or what to say where there has been none. */
export function when(at: string | null): string {
  if (at === null) return 'Not yet';
  const { day, time } = momentWords(new Date(at));
  return `${day}, ${time}`;
}
