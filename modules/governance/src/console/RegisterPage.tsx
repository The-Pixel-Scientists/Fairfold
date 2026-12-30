// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The decision register (#188): every decision of every group, latest first,
// searched by title, outcome, group or the organisations it is about,
// narrowed by group, outcome and year, and downloadable as CSV. Each links to
// its meeting, or its group where it was made outside a meeting.

import { call } from '@pixel-scientists/domain/api';
import {
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Stats,
  useListView,
  useLoad,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import { getDecisionRegister } from '../contracts/index.ts';
import type { DecisionRegister, RegisterEntry } from '../contracts/index.ts';
import { Gate } from './Page.tsx';
import { boardPath, GOVERNANCE_PATH, meetingPath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { formatDay } from './words.ts';

const loadRegister = () => call(getDecisionRegister, { query: {} });

const votesText = (entry: RegisterEntry) =>
  entry.votes === null
    ? ''
    : `${String(entry.votes.for)} for, ${String(entry.votes.against)} against, ${String(entry.votes.abstained)} abstained`;

const subjectsText = (entry: RegisterEntry) =>
  entry.subjects.map((subject) => subject.name ?? 'A removed organisation').join(', ');

const unique = (values: readonly string[]) =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b, LANGUAGE));

const columns: readonly Column<RegisterEntry>[] = [
  {
    key: 'decided',
    header: 'Decided',
    sortable: true,
    cell: (entry) => formatDay(entry.decidedOn),
  },
  {
    key: 'title',
    header: 'Decision',
    rowHeader: true,
    cell: (entry) => (
      <Link
        to={entry.meetingId === null ? boardPath(entry.boardId) : meetingPath(entry.meetingId)}
        className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal"
      >
        {entry.title}
      </Link>
    ),
  },
  { key: 'outcome', header: 'Outcome', sortable: true, cell: (entry) => entry.outcome },
  {
    key: 'board',
    header: 'Group',
    sortable: true,
    cell: (entry) => <Link to={boardPath(entry.boardId)}>{entry.boardName}</Link>,
  },
  {
    key: 'about',
    header: 'About',
    cell: (entry) => (
      <span className="block min-w-32 max-w-64 wrap-anywhere whitespace-normal">
        {subjectsText(entry) || <span className="text-muted">Nothing named</span>}
      </span>
    ),
  },
  { key: 'votes', header: 'Votes', cell: (entry) => votesText(entry) || 'Not counted' },
];

function Register({ register }: { register: DecisionRegister }) {
  const { decisions } = register;
  const view = useListView({
    list: 'decision_register',
    noun: { one: 'decision', other: 'decisions' },
    fileName: 'decision-register',
    rows: decisions,
    search: {
      label: 'Title, outcome, group or organisation',
      text: (entry) => `${entry.title} ${entry.outcome} ${entry.boardName} ${subjectsText(entry)}`,
    },
    filters: [
      {
        key: 'group',
        label: 'Group',
        all: 'Every group',
        options: unique(decisions.map((entry) => entry.boardName)).map((name) => ({
          value: name,
          label: name,
        })),
        matches: (entry, value) => entry.boardName === value,
      },
      {
        key: 'outcome',
        label: 'Outcome',
        all: 'Every outcome',
        options: unique(decisions.map((entry) => entry.outcome)).map((outcome) => ({
          value: outcome,
          label: outcome,
        })),
        matches: (entry, value) => entry.outcome === value,
      },
      {
        key: 'year',
        label: 'Year',
        all: 'Every year',
        options: unique(decisions.map((entry) => entry.decidedOn.slice(0, 4)))
          .reverse()
          .map((year) => ({ value: year, label: year })),
        matches: (entry, value) => entry.decidedOn.startsWith(value),
      },
    ],
    sorts: {
      decided: (entry) => entry.decidedOn,
      outcome: (entry) => entry.outcome,
      board: (entry) => entry.boardName,
    },
    defaultSort: { key: 'decided', direction: 'descending' },
    csv: [
      { header: 'Decided on', value: (entry) => entry.decidedOn },
      { header: 'Decision', value: (entry) => entry.title },
      { header: 'Outcome', value: (entry) => entry.outcome },
      { header: 'Group', value: (entry) => entry.boardName },
      { header: 'About', value: subjectsText },
      { header: 'Votes', value: votesText },
    ],
  });
  const year = useTenantToday().slice(0, 4);
  const thisYear = decisions.filter((entry) => entry.decidedOn.startsWith(year)).length;
  const groups = new Set(decisions.map((entry) => entry.boardId)).size;

  return (
    <div className="flex flex-col gap-5">
      <Stats
        label="Decisions on record"
        items={[
          { label: 'Decisions', value: String(decisions.length) },
          { label: `Made in ${year}`, value: String(thisYear) },
          { label: 'Groups that decided', value: String(groups) },
        ]}
      />
      {register.truncated && (
        <Notice tone="info" title="Showing the latest 500">
          Older decisions are on each group&rsquo;s page.
        </Notice>
      )}
      {view.toolbar}
      {view.rows.length === 0 ? (
        <EmptyState
          title={view.narrowed ? 'No decisions match' : 'No decisions yet'}
          headingLevel="h2"
        >
          <p>
            {view.narrowed
              ? 'Try other words, or clear the search and filters.'
              : 'Decisions appear here once a group records them, at a meeting or outside one.'}
          </p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Every decision of every group"
          captionHidden
          columns={columns}
          rows={view.rows}
          rowKey={(entry) => entry.id}
          sort={view.sort}
          onSortChange={view.onSortChange}
        />
      )}
      {view.pager}
    </div>
  );
}

function LoadedRegister() {
  const { state, retry } = useLoad(loadRegister);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: 'Decision register' }]}
        title="Decision register"
        description="Every decision of every board, committee and panel, latest first. Open one for its meeting, minutes and how each member voted."
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading the decision register" retry={retry}>
        {(register) => <Register register={register} />}
      </WhenLoaded>
    </>
  );
}

export default function RegisterPage() {
  return (
    <Gate permission="governance.records.read" title="Decision register">
      <LoadedRegister />
    </Gate>
  );
}
