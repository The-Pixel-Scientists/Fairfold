// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Credit } from '../contracts/index.ts';
import { formatDay } from './words.ts';

/** What each source asks to be said wherever its data is shown, with its licence. */
export function Credits({ credits }: { credits: readonly Credit[] }) {
  if (credits.length === 0) return null;
  return (
    <footer className="border-t border-divider pt-4">
      <h2 className="text-sm font-semibold text-ink">Sources and licences</h2>
      <ul className="mt-1 flex flex-col gap-1 text-sm text-muted">
        {credits.map(({ title, credit, licence, licenceUrl, loadedAt }) => (
          <li key={title} className="max-w-prose">
            {credit} Used under the{' '}
            <a href={licenceUrl} target="_blank" rel="noreferrer">
              {licence}
            </a>
            . Loaded on {formatDay(loadedAt)}.
          </li>
        ))}
      </ul>
    </footer>
  );
}
