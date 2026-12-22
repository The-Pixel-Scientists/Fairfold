// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round's opening and closing, as instants, in words in the funder's time zone
// whatever the device's is (docs/CONTENT-STYLE.md): "5pm on 14 January 2027 (UK time)".

import { zoneWords } from '@pixel-scientists/ui';
import { wallClock } from '@pixel-scientists/domain/platform';

import { closingWords } from '../apply/format.ts';

/**
 * The moment in words. Midday is "midday", and midnight is the end of the day
 * before, so nobody reads it as the start of the next. UK time where no zone is given.
 */
export function ukMoment(iso: string, timeZone = 'Europe/London'): string {
  return closingWords(wallClock(new Date(iso), timeZone), zoneWords(timeZone), ' (', ')');
}
