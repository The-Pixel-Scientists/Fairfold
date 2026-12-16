// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Board, TermsEnding } from '../contracts/index.ts';
import { BoardDialog } from './BoardDialog.tsx';
import { loadLanding } from './loaders.ts';
import { Gate, LinkButton, None, Section } from './Page.tsx';
import { boardPath, DELEGATIONS_PATH, INTERESTS_PATH, REGISTER_PATH } from './paths.ts';
import { formatDay, personWords } from './words.ts';

type Seat = TermsEnding['seats'][number];

const seatColumns: readonly Column<Seat>[] = [
  {
    key: 'person',
    header: 'Name',
    rowHeader: true,
    cell: (seat) => personWords(seat.personName),
  },
  { key: 'role', header: 'Role', cell: (seat) => seat.role },
  {
    key: 'group',
    header: 'Group',
    cell: (seat) => <Link to={boardPath(seat.boardId)}>{seat.boardName}</Link>,
  },
  {
    key: 'ends',
    header: 'Term ends',
    cell: (seat) => (
      <span className="flex flex-wrap items-baseline gap-2">
        {formatDay(seat.termEndsOn)}
        <Tag tone={seat.daysLeft < 0 ? 'danger' : 'warning'}>
          {seat.daysLeft < 0
            ? `Ended ${String(-seat.daysLeft)} days ago`
            : seat.daysLeft === 0
              ? 'Ends today'
              : `In ${String(seat.daysLeft)} days`}
        </Tag>
      </span>
    ),
  },
];

/** Open seats whose term of office ends within 90 days or has ended without the seat closing. */
function TermsEndingSection({ seats }: { seats: readonly Seat[] }) {
  if (seats.length === 0) return null;
  const ended = seats.filter((seat) => seat.daysLeft < 0).length;
  return (
    <Section title="Terms of office ending">
      <p className="text-body text-ink">
        {ended > 0
          ? `${String(ended)} ${ended === 1 ? 'term has' : 'terms have'} ended without the seat being closed or renewed. `
          : ''}
        Reappoint each member by changing their term, or record when they stood down.
      </p>
      <DataTable
        caption="Terms of office ending within 90 days"
        captionHidden
        columns={seatColumns}
        rows={seats}
        rowKey={(seat) => seat.id}
      />
    </Section>
  );
}

const columns = (boards: readonly Board[]): readonly Column<Board>[] => [
  {
    key: 'name',
    header: 'Name',
    rowHeader: true,
    cell: (row) => <Link to={boardPath(row.id)}>{row.name}</Link>,
  },
  { key: 'kind', header: 'Kind', cell: (row) => row.kind },
  {
    key: 'parent',
    header: 'Reports to',
    cell: (row) => boards.find((other) => other.id === row.parentId)?.name ?? <None />,
  },
  { key: 'quorum', header: 'Quorum', align: 'end', cell: (row) => row.quorum ?? <None /> },
  {
    key: 'status',
    header: 'Status',
    cell: (row) =>
      row.archivedAt === null ? <Tag tone="info">Active</Tag> : <Tag tone="neutral">Archived</Tag>,
  },
];

function Boards() {
  const { state, retry } = useLoad(loadLanding);
  const manage = useCan('governance.boards.manage');
  const register = useCan('governance.interests.read');
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const add = (
    <Button
      variant="primary"
      onClick={() => {
        setAdding(true);
      }}
    >
      Add a board or group
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Governance"
        description="The boards, committees and other groups that make decisions, with their meetings, minutes and decisions."
        actions={
          <>
            <LinkButton to={REGISTER_PATH}>Decision register</LinkButton>
            {register && <LinkButton to={INTERESTS_PATH}>Register of interests</LinkButton>}
            <LinkButton to={DELEGATIONS_PATH}>Delegated authority</LinkButton>
            {manage && add}
          </>
        }
      />
      <WhenLoaded state={state} label="Loading boards and groups" retry={retry}>
        {({ boards, seats }) => (
          <>
            <TermsEndingSection seats={seats} />
            {boards.length === 0 ? (
              <EmptyState title="No boards or groups yet">
                <p>
                  {manage
                    ? 'Add your board first, then any committees or panels that report to it. Each one keeps its own meetings and decisions.'
                    : 'Nothing has been set up yet. Ask an administrator to add your board.'}
                </p>
              </EmptyState>
            ) : (
              <DataTable
                caption="Boards and groups"
                captionHidden
                columns={columns(boards)}
                rows={boards}
                rowKey={(row) => row.id}
              />
            )}
            {adding && (
              <BoardDialog
                boards={boards}
                onClose={() => {
                  setAdding(false);
                }}
                onSaved={(saved) => {
                  navigate(boardPath(saved.id));
                }}
              />
            )}
          </>
        )}
      </WhenLoaded>
    </>
  );
}

/** The organisation's boards and groups, archived ones last. */
export default function BoardsPage() {
  return (
    <Gate permission="governance.records.read" title="Governance">
      <Boards />
    </Gate>
  );
}
