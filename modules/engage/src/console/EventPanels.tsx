// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A person's or an organisation's events (#211), for their record in CRM:
// how many they were asked to, came to and spoke at, then each event with
// their part in it. Nothing shows when there are none or they cannot be
// read.

import { DataTable, Link, Panel, Tag, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';

import type { AttendanceEntry, AttendanceList } from '../contracts/index.ts';
import { attendanceTones, useAttendanceWord, useEventKindWord } from './eventWords.ts';
import { loadOrganisationEvents, loadPersonEvents } from './loaders.ts';
import { eventPath } from './paths.ts';
import { formatDay } from './words.ts';

const count = (n: number) => formatNumber(n);

function summaryText({ events, came, spoke }: AttendanceList): string {
  const parts = [`${count(events)} ${events === 1 ? 'event' : 'events'}`, `came to ${count(came)}`];
  if (spoke > 0) parts.push(`spoke at ${count(spoke)}`);
  return parts.join(', ');
}

function EventsTable({ list, showPerson }: { list: AttendanceList; showPerson: boolean }) {
  const kindWord = useEventKindWord();
  const word = useAttendanceWord();
  const columns: readonly Column<AttendanceEntry>[] = [
    {
      key: 'event',
      header: 'Event',
      rowHeader: true,
      cell: (row) => (
        <span className="flex min-w-40 max-w-72 flex-col wrap-anywhere whitespace-normal">
          <Link to={eventPath(row.eventId)}>{row.title}</Link>
          <span className="text-sm text-muted">
            {kindWord(row.kind)}, {formatDay(row.startsOn)}
            {row.cancelled ? ', cancelled' : ''}
          </span>
        </span>
      ),
    },
    ...(showPerson
      ? [
          {
            key: 'person',
            header: 'Who',
            cell: (row: AttendanceEntry) => row.personName ?? 'No name on record',
          },
        ]
      : [
          {
            key: 'organisation',
            header: 'For',
            cell: (row: AttendanceEntry) => row.organisationName ?? 'Themselves',
          },
        ]),
    {
      key: 'status',
      header: 'Part',
      cell: (row) => <Tag tone={attendanceTones[row.status]}>{word(row.status)}</Tag>,
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-muted">
        {summaryText(list)}
        {list.truncated === true &&
          `. Only the ${count(list.entries.length)} newest entries are listed below`}
      </p>
      <DataTable
        caption="Events, one row for each event"
        captionHidden
        columns={columns}
        rows={list.entries}
        rowKey={(row) => row.attendeeId}
      />
    </div>
  );
}

function Events({
  id,
  load,
  showPerson,
}: {
  id: string;
  load: (id: string) => Promise<AttendanceList | null>;
  showPerson: boolean;
}) {
  const { state } = useLoad(load, id);
  if (state.status !== 'ready' || state.value === null) return null;
  if (state.value.entries.length === 0) return null;
  return (
    <Panel title="Events">
      <EventsTable list={state.value} showPerson={showPerson} />
    </Panel>
  );
}

/** The events people came to for an organisation. */
export function OrganisationEventsPanel({ organisationId }: { organisationId: string }) {
  return <Events id={organisationId} load={loadOrganisationEvents} showPerson />;
}

/** The events a person was invited to, registered for and came to. */
export function PersonEventsPanel({ personId }: { personId: string }) {
  return <Events id={personId} load={loadPersonEvents} showPerson={false} />;
}
