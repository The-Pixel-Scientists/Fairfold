// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On an organisation's record in CRM: the decisions any group made about it,
// latest first. Shown only once there is one.

import { call } from '@pixel-scientists/domain/api';
import { DataTable, Link, Panel, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { listDecisionsAbout } from '../contracts/index.ts';
import type { DecisionsAbout } from '../contracts/index.ts';
import { boardPath } from './paths.ts';
import { formatDay } from './words.ts';

type Row = DecisionsAbout['decisions'][number];

const loadAbout = (organisationId: string) =>
  call(listDecisionsAbout, { query: { organisation: organisationId } });

const columns: readonly Column<Row>[] = [
  { key: 'on', header: 'Decided', rowHeader: true, cell: (row) => formatDay(row.decidedOn) },
  {
    key: 'decision',
    header: 'Decision',
    cell: (row) => (
      <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
        {row.title}
        <span className="block text-sm text-muted">
          <Link to={boardPath(row.boardId)}>{row.boardName}</Link>
        </span>
      </span>
    ),
  },
  { key: 'outcome', header: 'Outcome', cell: (row) => row.outcome },
  {
    key: 'votes',
    header: 'Votes for, against, abstained',
    cell: (row) =>
      row.votes === null
        ? 'Not counted'
        : `${String(row.votes.for)}, ${String(row.votes.against)}, ${String(row.votes.abstained)}`,
  },
];

export function OrganisationDecisionsPanel({ organisationId }: { organisationId: string }) {
  const { state } = useLoad(loadAbout, organisationId);
  if (state.status !== 'ready' || state.value.decisions.length === 0) return null;
  return (
    <Panel title="Board decisions">
      <DataTable
        caption="Decisions about this organisation, latest first"
        captionHidden
        columns={columns}
        rows={state.value.decisions}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}
