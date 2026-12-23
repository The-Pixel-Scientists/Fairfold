// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BreakGlassGrant, BreakGlassQueueItem } from '@pixel-scientists/domain/platform/team';
import {
  DataTable,
  Link,
  breakGlassReasonLabels,
  formatUkTime,
  useTenantTimeZone,
  zoneWords,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo } from 'react';

import { emergencyReviewPath } from './paths.ts';

/** `cases.case` as "Case": the kind of record, never which one. */
export const recordKind = (recordType: string): string => {
  const kind = (recordType.split('.').pop() ?? recordType).replaceAll('_', ' ');
  return kind.charAt(0).toUpperCase() + kind.slice(1);
};

/** Where a kind of record has its page, for whoever has it open. */
const pages: Readonly<Record<string, string>> = { 'cases.case': '/cases' };

const columnsIn = (timeZone: string): readonly Column<BreakGlassGrant>[] => [
  {
    key: 'kind',
    header: 'Kind of record',
    rowHeader: true,
    cell: (grant) => {
      const page = pages[grant.recordType];
      const kind = recordKind(grant.recordType);
      return page === undefined ? kind : <Link to={`${page}/${grant.recordId}`}>{kind}</Link>;
    },
  },
  { key: 'reason', header: 'Reason', cell: (grant) => breakGlassReasonLabels[grant.reasonCode] },
  { key: 'opened', header: 'Opened', cell: (grant) => formatUkTime(grant.grantedAt, timeZone) },
  {
    key: 'expires',
    header: 'Ends',
    cell: (grant) => `${formatUkTime(grant.expiresAt, timeZone)} ${zoneWords(timeZone)}`,
  },
];

/** The caller's open grants: what kind of record, why, and when each ends, in the funder's time zone. Never which record in words. */
export function GrantsTable({ grants }: { grants: readonly BreakGlassGrant[] }) {
  const timeZone = useTenantTimeZone();
  const columns = useMemo(() => columnsIn(timeZone), [timeZone]);
  return (
    <DataTable
      caption="Your open emergency access"
      captionHidden
      columns={columns}
      rows={grants}
      rowKey={(grant) => grant.id}
    />
  );
}

/** Other people's grants that nobody has checked, oldest first. */
export function QueueTable({ grants }: { grants: readonly BreakGlassQueueItem[] }) {
  const timeZone = useTenantTimeZone();
  const columns: readonly Column<BreakGlassQueueItem>[] = [
    {
      key: 'who',
      header: 'Who',
      rowHeader: true,
      cell: (grant) => (
        <Link to={emergencyReviewPath(grant.id)}>
          {grant.requester.name ?? 'Someone with no name yet'}
        </Link>
      ),
    },
    { key: 'kind', header: 'Kind of record', cell: (grant) => recordKind(grant.recordType) },
    { key: 'reason', header: 'Reason', cell: (grant) => breakGlassReasonLabels[grant.reasonCode] },
    { key: 'opened', header: 'Opened', cell: (grant) => formatUkTime(grant.grantedAt, timeZone) },
  ];
  return (
    <DataTable
      caption="Emergency access waiting to be checked"
      captionHidden
      columns={columns}
      rows={grants}
      rowKey={(grant) => grant.id}
    />
  );
}
