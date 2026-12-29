// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReactNode } from 'react';

import { Link } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { OpenGrantSummary } from '../contracts/index.ts';
import { regionName } from '../contracts/index.ts';
import { funderPath, grantPath } from './paths.ts';
import { formatDay, money } from './words.ts';

/** What a grant is called where its funder gave it no title, or where it went to a person. */
export const grantTitle = (grant: Pick<OpenGrantSummary, 'title' | 'toIndividual'>): string =>
  grant.title ?? (grant.toIndividual ? 'A grant to a person' : 'A grant with no title');

export const recipientName = (grant: Pick<OpenGrantSummary, 'recipient' | 'toIndividual'>) =>
  grant.recipient ?? (grant.toIndividual ? 'A person, not named' : 'Not given');

const wrapped = (words: ReactNode) => (
  <span className="block max-w-80 min-w-28 wrap-anywhere whitespace-normal">{words}</span>
);

/** A grant in a list, whether of all of them or of one funder's. */
export const grantColumns = (
  leave: 'funder' | 'recipient' | null = null,
): readonly Column<OpenGrantSummary>[] =>
  (
    [
      {
        key: 'title',
        header: 'Grant',
        rowHeader: true,
        cell: (row) => (
          <span className="block max-w-96 min-w-36 wrap-anywhere whitespace-normal">
            <Link to={grantPath(row.id)}>{grantTitle(row)}</Link>
          </span>
        ),
      },
      {
        key: 'funder',
        header: 'Funder',
        cell: (row) => wrapped(<Link to={funderPath(row.funderId)}>{row.funder}</Link>),
      },
      { key: 'recipient', header: 'Went to', cell: (row) => wrapped(recipientName(row)) },
      {
        key: 'amount',
        header: 'Amount',
        align: 'end',
        cell: (row) => money(row.amountMinor, row.currency),
      },
      { key: 'awarded', header: 'Awarded', cell: (row) => formatDay(row.awardedOn) },
      { key: 'place', header: 'Place', cell: (row) => wrapped(regionName(row.place)) },
    ] satisfies Column<OpenGrantSummary>[]
  ).filter(({ key }) => key !== leave);
