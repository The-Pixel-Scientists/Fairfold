// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cases as rows, on the first page and in the full list. A row says enough
// to pick the right case and act on it, and no more: each row shown is
// recorded against the case.

import { DataTable, Link, useTenantTimeZone, useWording } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo } from 'react';

import type { CaseSettings, CaseSummary } from '../contracts/index.ts';
import { CaseTags, None } from './Page.tsx';
import { casePath } from './paths.ts';
import { formatDay, formatMoment, labelOf } from './words.ts';

export function CaseTable({
  caption,
  rows,
  lists,
  brief = false,
}: {
  caption: string;
  rows: readonly CaseSummary[];
  lists: CaseSettings['lists'];
  /** Leaves out who is on it and the dates ahead, where the page has little room. */
  brief?: boolean;
}) {
  const zone = useTenantTimeZone();
  const wording = useWording();
  const client = wording('case.client');
  const columns = useMemo(() => {
    const all: (Column<CaseSummary> & { full?: true })[] = [
      {
        key: 'client',
        header: client,
        rowHeader: true,
        cell: (row) => (
          <span className="flex min-w-36 flex-col wrap-anywhere whitespace-normal">
            <Link to={casePath(row.id)}>{row.erased ? row.reference : row.clientName}</Link>
            {!row.erased && <span className="text-sm font-normal text-muted">{row.reference}</span>}
          </span>
        ),
      },
      { key: 'state', header: 'Status', cell: (row) => <CaseTags row={row} /> },
      {
        key: 'service',
        header: 'Service',
        cell: (row) => (
          <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
            {row.service.name}
          </span>
        ),
      },
      {
        key: 'priority',
        header: 'Priority',
        cell: (row) => labelOf(lists, 'priorities', row.priority),
      },
      { key: 'referred', header: 'Referred', cell: (row) => formatDay(row.referredOn) },
      {
        key: 'assigned',
        header: 'With',
        full: true,
        cell: (row) =>
          row.assigned.length === 0 ? (
            <span className="text-muted">Nobody</span>
          ) : (
            <span className="block min-w-28 wrap-anywhere whitespace-normal">
              {row.assigned.join(', ')}
            </span>
          ),
      },
      {
        key: 'contact',
        header: 'Last contact',
        cell: (row) =>
          row.lastContactAt === null ? (
            <None said="No contact yet" />
          ) : (
            formatMoment(row.lastContactAt, zone).replace(/^\w+ |, .*$/g, '')
          ),
      },
      {
        key: 'next',
        header: 'Next appointment',
        full: true,
        cell: (row) =>
          row.nextAppointmentAt === null ? (
            <None said="None booked" />
          ) : (
            <span className="block min-w-24 wrap-anywhere whitespace-normal">
              {formatMoment(row.nextAppointmentAt, zone)}
            </span>
          ),
      },
    ];
    return all.filter(({ full }) => !(brief && full));
  }, [brief, client, lists, zone]);
  return (
    <DataTable
      caption={caption}
      captionHidden
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
    />
  );
}
