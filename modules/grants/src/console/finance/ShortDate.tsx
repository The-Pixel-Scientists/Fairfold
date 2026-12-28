// SPDX-License-Identifier: AGPL-3.0-or-later

import { shortDate } from '../assessment/words.ts';

/**
 * A date in a table that shows three side by side. On a phone the year goes
 * under the day and month, so all three columns fit without scrolling.
 */
export function ShortDate({ date }: { date: string }) {
  const [day = '', month = '', ...year] = shortDate(date).split(' ');
  return (
    <span className="@sm:whitespace-nowrap">
      <span className="whitespace-nowrap">
        {day} {month}
      </span>{' '}
      {year.join(' ')}
    </span>
  );
}
