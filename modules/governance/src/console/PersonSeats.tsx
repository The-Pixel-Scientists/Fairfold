// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a person's page in CRM: the seats they hold or held on the funder's
// boards and committees, open ones first. Shown only once there is one.

import { call } from '@pixel-scientists/domain/api';
import { DataTable, Link, Panel, Tag, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { listSeats } from '../contracts/index.ts';
import type { SeatList } from '../contracts/index.ts';
import { boardPath } from './paths.ts';
import { formatDay } from './words.ts';

type Row = SeatList['seats'][number];

const loadFor = (personId: string) => call(listSeats, { query: { person: personId } });

const term = (row: Row) => {
  if (row.startedOn === null && row.endedOn === null) return 'No dates recorded';
  const from = row.startedOn === null ? 'Not recorded' : formatDay(row.startedOn);
  return row.endedOn === null ? `Since ${from}` : `${from} to ${formatDay(row.endedOn)}`;
};

const columns: readonly Column<Row>[] = [
  {
    key: 'board',
    header: 'Group',
    rowHeader: true,
    cell: (row) => <Link to={boardPath(row.boardId)}>{row.boardName}</Link>,
  },
  { key: 'role', header: 'Role', cell: (row) => row.role },
  { key: 'term', header: 'Term', cell: term },
  {
    key: 'open',
    header: 'Seat',
    cell: (row) =>
      row.endedOn === null ? <Tag tone="success">Sitting</Tag> : <Tag tone="neutral">Ended</Tag>,
  },
];

export function PersonSeatsPanel({ personId }: { personId: string }) {
  const { state } = useLoad(loadFor, personId);
  if (state.status !== 'ready' || state.value.seats.length === 0) return null;
  return (
    <Panel title="Boards and committees">
      <DataTable
        caption="Seats this person holds or held"
        captionHidden
        columns={columns}
        rows={state.value.seats}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}
