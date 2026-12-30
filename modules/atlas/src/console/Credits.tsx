// SPDX-License-Identifier: AGPL-3.0-or-later

import { Fragment } from 'react';

import type { Credit, OrganisationFunding } from '../contracts/index.ts';
import { formatDay } from './words.ts';

/** What each source asks to be said wherever its data is shown, with its licence. */
export function Credits({
  credits,
  licences = [],
  headingLevel: Heading = 'h2',
}: {
  credits: readonly Credit[];
  /** Licences single grants were published under, where they are not the source's own. */
  licences?: OrganisationFunding['licences'];
  headingLevel?: 'h2' | 'h3';
}) {
  if (credits.length === 0) return null;
  return (
    <footer className="border-t border-divider pt-4">
      <Heading className="text-sm font-semibold text-ink">Sources and licences</Heading>
      <ul className="mt-1 flex flex-col gap-1 text-sm text-muted">
        {credits.map(({ title, credit, licence, licenceUrl, loadedAt }) => (
          <li key={title} className="max-w-prose">
            {credit} Used under the{' '}
            <a href={licenceUrl} target="_blank" rel="noreferrer">
              {licence} <span className="sr-only">(opens in a new tab)</span>
            </a>
            . Loaded on {formatDay(loadedAt)}.
          </li>
        ))}
        {licences.length > 0 && (
          <li className="max-w-prose">
            Some funders publish their own grants under{' '}
            {licences.map(({ licence, licenceUrl }, index) => (
              <Fragment key={`${licence} ${licenceUrl ?? ''}`}>
                {index > 0 && ', '}
                {licenceUrl === null ? (
                  licence
                ) : (
                  <a href={licenceUrl} target="_blank" rel="noreferrer">
                    {licence} <span className="sr-only">(opens in a new tab)</span>
                  </a>
                )}
              </Fragment>
            ))}
            .
          </li>
        )}
      </ul>
    </footer>
  );
}
