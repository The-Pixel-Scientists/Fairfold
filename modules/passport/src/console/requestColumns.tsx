// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { ProfileRequestSummary } from '../contracts/index.ts';
import { None } from './Page.tsx';
import { receivedPath, requestPath } from './paths.ts';
import { formatDay, MAY_BE_OTHER, requestStatusWords } from './words.ts';

/** A request in a list, whether of all of them or of one organisation's. */
export const requestColumns: readonly Column<ProfileRequestSummary>[] = [
  {
    key: 'organisation',
    header: 'Organisation',
    rowHeader: true,
    cell: (row) => (
      <Link to={requestPath(row.id)}>{row.organisationName ?? 'Name not on record'}</Link>
    ),
  },
  {
    key: 'purpose',
    header: 'What it is for',
    cell: (row) => (
      <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">{row.purpose}</span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => (
      <span className="flex flex-wrap gap-2">
        <Tag tone={requestStatusWords[row.status].tone}>{requestStatusWords[row.status].label}</Tag>
        {row.mayBeOther && <Tag tone="warning">{MAY_BE_OTHER}</Tag>}
      </span>
    ),
  },
  { key: 'made', header: 'Asked', cell: (row) => formatDay(row.madeAt) },
  { key: 'closes', header: 'Closes', cell: (row) => formatDay(row.closesOn) },
  {
    key: 'received',
    header: 'Profile',
    cell: (row) =>
      row.receivedId === null ? (
        <None words="Not received" />
      ) : (
        <Link to={receivedPath(row.receivedId)}>
          Read it
          <span className="sr-only">
            : {row.organisationName ?? 'organisation'}, {row.purpose}
          </span>
        </Link>
      ),
  },
];
