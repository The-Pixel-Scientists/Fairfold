// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  RecordHistory,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { archiveBoard, getBoardHistory } from '../contracts/index.ts';
import type { MeetingList } from '../contracts/index.ts';
import { BoardDialog } from './BoardDialog.tsx';
import { DecisionsSection } from './DecisionsSection.tsx';
import { loadBoardPage } from './loaders.ts';
import type { BoardPageData } from './loaders.ts';
import { MeetingDialog } from './MeetingDialog.tsx';
import { MembersSection } from './MembersSection.tsx';
import { Gate, RemoveDialog, Section, useParam } from './Page.tsx';
import { boardPath, GOVERNANCE_PATH, meetingPath } from './paths.ts';
import { ProposalsSection } from './ProposalsSection.tsx';
import { formatDay, statusWords } from './words.ts';

type MeetingRow = MeetingList['meetings'][number];

const statusTones = { planned: 'info', held: 'success', cancelled: 'neutral' } as const;

const meetingColumns: readonly Column<MeetingRow>[] = [
  {
    key: 'title',
    header: 'Meeting',
    rowHeader: true,
    cell: (row) => (
      <Link
        to={meetingPath(row.id)}
        className="block max-w-96 min-w-40 wrap-anywhere whitespace-normal"
      >
        {row.title}
      </Link>
    ),
  },
  { key: 'date', header: 'Date', cell: (row) => formatDay(row.heldOn) },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => <Tag tone={statusTones[row.status]}>{statusWords[row.status]}</Tag>,
  },
  {
    key: 'minutes',
    header: 'Minutes',
    cell: (row) => (row.minutesApprovedAt === null ? 'Not approved' : 'Approved'),
  },
  { key: 'comments', header: 'Comments', align: 'end', cell: (row) => row.commentCount },
  { key: 'decisions', header: 'Decisions', align: 'end', cell: (row) => row.decisionCount },
];

function BoardView({ initial }: { initial: BoardPageData }) {
  const [data, setData] = useState(initial);
  const [open, setOpen] = useState<'edit' | 'archive' | 'meeting' | null>(null);
  const navigate = useNavigate();
  const { board, boards, members, meetings, decisions, attendance, proposals } = data;
  const archived = board.archivedAt !== null;
  const canSetUp = useCan('governance.boards.manage') && !archived;
  const canRun = useCan('governance.meetings.manage') && !archived;
  const parent = boards.find((other) => other.id === board.parentId);
  const children = boards.filter((other) => other.parentId === board.id);

  const close = () => {
    setOpen(null);
  };
  const reload = async () => {
    setData(await loadBoardPage(board.id));
  };

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: board.name }]}
        title={board.name}
        description={board.description === '' ? undefined : board.description}
        eyebrow={<Tag tone="neutral">{archived ? `${board.kind}, archived` : board.kind}</Tag>}
        actions={
          canSetUp && (
            <>
              <Button
                onClick={() => {
                  setOpen('edit');
                }}
              >
                Change this group
              </Button>
              <Button
                onClick={() => {
                  setOpen('archive');
                }}
              >
                Archive this group
              </Button>
            </>
          )
        }
      />
      {archived && (
        <Notice tone="warning" title="This group is archived">
          Its meetings and decisions are kept, and it takes no more.
        </Notice>
      )}
      {(parent !== undefined || children.length > 0 || board.quorum !== null) && (
        <ul className="flex flex-col gap-1 text-body text-ink">
          {parent !== undefined && (
            <li>
              Reports to <Link to={boardPath(parent.id)}>{parent.name}</Link>
            </li>
          )}
          {children.length > 0 && (
            <li>
              Groups that report to it:{' '}
              {children.map((child, index) => (
                <span key={child.id}>
                  {index > 0 && ', '}
                  <Link to={boardPath(child.id)}>{child.name}</Link>
                </span>
              ))}
            </li>
          )}
          {board.quorum !== null && <li>Quorum: {board.quorum}</li>}
        </ul>
      )}
      <MembersSection
        boardId={board.id}
        members={members}
        attendance={attendance}
        canChange={canSetUp}
        reload={reload}
      />
      <Section
        title="Meetings"
        action={
          canRun && (
            <Button
              onClick={() => {
                setOpen('meeting');
              }}
            >
              Plan a meeting
            </Button>
          )
        }
      >
        {meetings.length === 0 ? (
          <EmptyState title="No meetings yet">
            <p>
              {canRun
                ? 'Plan a meeting with its agenda. Afterwards, add the minutes and record what was decided.'
                : 'Meetings appear here once someone who runs meetings plans one.'}
            </p>
          </EmptyState>
        ) : (
          <DataTable
            caption="Meetings of this group"
            captionHidden
            columns={meetingColumns}
            rows={meetings}
            rowKey={(row) => row.id}
          />
        )}
      </Section>
      <ProposalsSection boardId={board.id} list={proposals} canChange={canRun} />
      <BoardHistory boardId={board.id} />
      <DecisionsSection
        boardId={board.id}
        decisions={decisions}
        members={members}
        meetings={meetings.map((meeting) => ({
          id: meeting.id,
          title: meeting.title,
          heldOn: meeting.heldOn,
          closed: meeting.minutesApprovedAt !== null,
        }))}
        canChange={canRun}
        reload={reload}
      />
      {open === 'edit' && (
        <BoardDialog
          board={board}
          boards={boards}
          onClose={close}
          onSaved={() => {
            close();
            void reload();
          }}
        />
      )}
      {open === 'meeting' && (
        <MeetingDialog
          boardId={board.id}
          onClose={close}
          onSaved={(saved) => {
            navigate(meetingPath(saved.id));
          }}
        />
      )}
      {open === 'archive' && (
        <RemoveDialog
          title="Archive this group?"
          description="An archived group keeps its meetings and decisions, but takes no changes and no new meetings. You cannot undo this."
          submit="Archive group"
          onClose={close}
          action={async () => {
            await call(archiveBoard, { params: { boardId: board.id } });
            close();
            await reload();
          }}
        />
      )}
    </>
  );
}

/** Who changed the group, and when. */
function BoardHistory({ boardId }: { boardId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getBoardHistory, { params: { boardId }, query }),
    [boardId],
  );
  return <RecordHistory load={load} what="this group" />;
}

function LoadedBoard({ boardId }: { boardId: string }) {
  const { state, retry } = useLoad(loadBoardPage, boardId);
  return (
    <WhenLoaded state={state} label="Loading the group" retry={retry}>
      {(loaded) => <BoardView key={loaded.board.id} initial={loaded} />}
    </WhenLoaded>
  );
}

/** One board or group: what it reports to, its meetings and its decisions. */
export default function BoardPage() {
  return (
    <Gate permission="governance.records.read" title="Board or group">
      <LoadedBoard boardId={useParam('boardId')} />
    </Gate>
  );
}
