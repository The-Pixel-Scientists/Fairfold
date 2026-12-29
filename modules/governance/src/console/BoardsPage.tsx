// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Stats,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { delegatedActionLabels } from '../contracts/index.ts';
import type {
  Board,
  DelegationRule,
  GovernanceOverview,
  OverviewMeeting,
  TermsEnding,
} from '../contracts/index.ts';
import { BoardDialog } from './BoardDialog.tsx';
import { loadLanding } from './loaders.ts';
import { Gate, None, Section } from './Page.tsx';
import { boardPath, DELEGATIONS_PATH, meetingPath, proposalPath } from './paths.ts';
import { AskedOfYou, RegistersSection } from './RegistersSection.tsx';
import { SectionNav } from './SectionNav.tsx';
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

const DAY = 86_400_000;
const daysFrom = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

const plural = (count: number, one: string, many: string) =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;

const delegationColumns: readonly Column<DelegationRule>[] = [
  { key: 'duty', header: 'What is approved', rowHeader: true, cell: (rule) => rule.duty },
  {
    key: 'action',
    header: 'Applies to',
    cell: (rule) => (rule.action === null ? <None /> : delegatedActionLabels[rule.action]),
  },
  { key: 'holder', header: 'Held by', cell: (rule) => rule.holderName },
  {
    key: 'until',
    header: 'Holds until',
    cell: (rule) => {
      const days = rule.daysLeft ?? 0;
      return (
        <span className="flex flex-wrap items-baseline gap-2">
          {rule.endsOn === null ? <None /> : formatDay(rule.endsOn)}
          <Tag tone={days < 0 ? 'danger' : 'warning'}>
            {days < 0
              ? `Ended ${String(-days)} ${days === -1 ? 'day' : 'days'} ago`
              : days === 0
                ? 'Ends today'
                : `In ${String(days)} days`}
          </Tag>
        </span>
      );
    },
  },
];

/** Delegated authority ending within 90 days, or ended and not yet renewed or removed. */
function DelegationsEndingSection({ rules }: { rules: readonly DelegationRule[] }) {
  if (rules.length === 0) return null;
  const ended = rules.filter((rule) => (rule.daysLeft ?? 0) < 0).length;
  return (
    <Section title="Delegated authority ending">
      <p className="text-body text-ink">
        {ended === 1 && '1 rule has ended and no longer counts. '}
        {ended > 1 && `${String(ended)} rules have ended and no longer count. `}
        Renew each one by changing its date, or remove it, under{' '}
        <Link to={DELEGATIONS_PATH}>Delegated authority</Link>.
      </p>
      <DataTable
        caption="Delegated authority ending within 90 days, soonest first"
        captionHidden
        columns={delegationColumns}
        rows={rules}
        rowKey={(rule) => rule.id}
      />
    </Section>
  );
}

const meetingColumn: Column<OverviewMeeting> = {
  key: 'meeting',
  header: 'Meeting',
  rowHeader: true,
  cell: (meeting) => (
    <Link
      to={meetingPath(meeting.id)}
      className="block max-w-96 min-w-40 wrap-anywhere whitespace-normal"
    >
      {meeting.title}
    </Link>
  ),
};

const groupColumn: Column<OverviewMeeting> = {
  key: 'group',
  header: 'Group',
  cell: (meeting) => <Link to={boardPath(meeting.boardId)}>{meeting.boardName}</Link>,
};

const upcomingColumns = (today: string): readonly Column<OverviewMeeting>[] => [
  meetingColumn,
  groupColumn,
  {
    key: 'date',
    header: 'Date',
    cell: (meeting) => {
      const days = daysFrom(today, meeting.heldOn);
      return (
        <span className="flex flex-wrap items-baseline gap-2">
          {formatDay(meeting.heldOn)}
          <Tag tone="info">
            {days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${String(days)} days`}
          </Tag>
        </span>
      );
    },
  },
];

const unfinishedColumns: readonly Column<OverviewMeeting>[] = [
  meetingColumn,
  groupColumn,
  { key: 'date', header: 'Date', cell: (meeting) => formatDay(meeting.heldOn) },
  {
    key: 'state',
    header: 'Still to do',
    cell: (meeting) =>
      meeting.status === 'held' ? (
        <Tag tone="warning">Approve the minutes</Tag>
      ) : (
        <Tag tone="danger">Mark as held or cancelled</Tag>
      ),
  },
  {
    key: 'decisions',
    header: 'Decisions',
    align: 'end',
    cell: (meeting) => meeting.decisionCount,
  },
];

/** The figures the page leads with. */
function Glance({ overview, seats }: { overview: GovernanceOverview; seats: readonly Seat[] }) {
  const next = overview.upcoming[0];
  return (
    <Stats
      label="Governance at a glance"
      items={[
        {
          label: 'Next meeting',
          value: next === undefined ? 'None planned' : formatDay(next.heldOn),
          detail: next === undefined ? 'Plan one from its group' : next.boardName,
        },
        {
          label: 'Meetings to finish',
          value: overview.unfinishedCount,
          detail:
            overview.unfinishedCount === 0
              ? 'Every set of minutes is approved'
              : 'Decisions and minutes still open',
        },
        {
          label: 'Decisions this year',
          value: overview.decisionsThisYear,
          detail: `At ${plural(overview.meetingsThisYear, 'meeting', 'meetings')} since 1 January`,
        },
        {
          label: 'Terms of office ending',
          value: seats.length,
          detail: 'Within 90 days, or ended',
        },
      ]}
    />
  );
}

/** Meetings held, or due to have been, whose minutes are not approved yet. */
function UnfinishedSection({ overview }: { overview: GovernanceOverview }) {
  if (overview.unfinished.length === 0) return null;
  const more = overview.unfinishedCount - overview.unfinished.length;
  return (
    <Section title="Meetings to finish">
      <p className="text-body text-ink">
        Record each meeting&apos;s decisions and attendance, then approve its minutes. Once they are
        approved, the meeting and its decisions are fixed.
        {more > 0
          ? ` These are the oldest ${String(overview.unfinished.length)}; ${plural(more, 'more waits', 'more wait')} after them.`
          : ''}
      </p>
      <DataTable
        caption="Meetings to finish, oldest first"
        captionHidden
        columns={unfinishedColumns}
        rows={overview.unfinished}
        rowKey={(meeting) => meeting.id}
      />
    </Section>
  );
}

type OpenProposal = GovernanceOverview['proposals'][number];

const proposalColumns = (today: string): readonly Column<OpenProposal>[] => [
  {
    key: 'title',
    header: 'What they are asked',
    rowHeader: true,
    cell: (row) => <Link to={proposalPath(row.id)}>{row.title}</Link>,
  },
  { key: 'group', header: 'Group', cell: (row) => row.boardName },
  {
    key: 'closes',
    header: 'Answer by',
    cell: (row) => {
      const days = daysFrom(today, row.closesOn);
      return (
        <span className="flex flex-wrap items-baseline gap-2">
          {formatDay(row.closesOn)}
          <Tag tone={days < 0 ? 'warning' : 'info'}>
            {days < 0
              ? 'Record the outcome'
              : days === 0
                ? 'Today'
                : days === 1
                  ? 'Tomorrow'
                  : `In ${String(days)} days`}
          </Tag>
        </span>
      );
    },
  },
  {
    key: 'answered',
    header: 'Answered',
    cell: (row) => `${String(row.answered)} of ${String(row.asked)}`,
  },
];

/** What groups are asked to decide between meetings and has no outcome yet (ADR 0091). */
function ProposalsSection({ overview }: { overview: GovernanceOverview }) {
  if (overview.proposals.length === 0) return null;
  return (
    <Section title="Waiting for a decision">
      <DataTable
        caption="What groups are asked to decide between meetings, soonest to close first"
        captionHidden
        columns={proposalColumns(overview.today)}
        rows={overview.proposals}
        rowKey={(row) => row.id}
      />
    </Section>
  );
}

function UpcomingSection({ overview }: { overview: GovernanceOverview }) {
  if (overview.upcoming.length === 0) return null;
  return (
    <Section title="Next meetings">
      <DataTable
        caption="Next meetings, soonest first"
        captionHidden
        columns={upcomingColumns(overview.today)}
        rows={overview.upcoming}
        rowKey={(meeting) => meeting.id}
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
        description="The boards, committees and other groups that make decisions, with their meetings, minutes and decisions, and the registers your board keeps an eye on."
        actions={manage && add}
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading boards and groups" retry={retry}>
        {({ boards, seats, overview }) => (
          <>
            {boards.length > 0 && (
              <>
                <Glance overview={overview} seats={seats} />
                <ProposalsSection overview={overview} />
                <UnfinishedSection overview={overview} />
                <UpcomingSection overview={overview} />
              </>
            )}
            <TermsEndingSection seats={seats} />
            <DelegationsEndingSection rules={overview.delegationsEnding} />
            <RegistersSection />
            {boards.length === 0 ? (
              <EmptyState title="No boards or groups yet">
                <p>
                  {manage
                    ? 'Add your board first, then any committees or panels that report to it. Each one keeps its own meetings and decisions.'
                    : 'Nothing has been set up yet. Ask an administrator to add your board.'}
                </p>
              </EmptyState>
            ) : (
              <Section title="Boards and groups">
                <DataTable
                  caption="Boards and groups, one row for each"
                  captionHidden
                  columns={columns(boards)}
                  rows={boards}
                  rowKey={(row) => row.id}
                />
              </Section>
            )}
            <AskedOfYou />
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
