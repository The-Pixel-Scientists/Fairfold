// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The changes agents have proposed (ADR 0082): what waits for a decision,
// the oldest first since it runs out first; what was settled; and 12 months
// of figures. The list is read a page at a time, and its filters are in the
// address.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  ChartPanel,
  DataTable,
  EmptyState,
  FormField,
  Link,
  MonthColumns,
  PageHeader,
  Panel,
  Select,
  Stats,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useSearch,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo } from 'react';

import { listProposals, proposalQuerySchema, PROPOSAL_ENDING_DAYS } from '../contracts/index.ts';
import type { Proposal, ProposalOverview, ProposalPage } from '../contracts/index.ts';
import { loadProposalOverview, loadProposals } from './loaders.ts';
import type { ProposalFilters } from './loaders.ts';
import {
  INTEGRATIONS_PATH,
  PROPOSAL_SETTINGS_PATH,
  PROPOSALS_PATH,
  proposalPath,
} from './paths.ts';
import { Gate, LinkButton, useMore } from './proposal-parts.tsx';
import {
  counted,
  formatHours,
  formatMoment,
  formatWait,
  formatMonth,
  formatTimeLeft,
  proposalWords,
} from './words.ts';

const TITLE = 'Changes agents have proposed';

const filterSchema = proposalQuerySchema.omit({ cursor: true });

const addressOf = (filters: ProposalFilters) => {
  const search = new URLSearchParams(
    Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
  return search === '' ? PROPOSALS_PATH : `${PROPOSALS_PATH}?${search}`;
};

const nameOf = ({ name }: { name: string | null }) => name ?? 'A former member';

function columnsFor(zone: string, settled: boolean): readonly Column<Proposal>[] {
  return [
    {
      key: 'change',
      header: 'Change',
      rowHeader: true,
      cell: (row) => (
        <span className="flex min-w-48 max-w-96 flex-col wrap-anywhere whitespace-normal">
          <Link to={proposalPath(row.id)}>{row.label}</Link>
          <span className="text-sm font-normal text-muted">{row.title}</span>
        </span>
      ),
    },
    {
      key: 'why',
      header: "Why, in the agent's words",
      cell: (row) => (
        <span className="line-clamp-3 min-w-48 max-w-96 wrap-anywhere whitespace-normal">
          {row.reason}
        </span>
      ),
    },
    {
      key: 'agent',
      header: 'Proposed by',
      cell: (row) => (
        <span className="flex min-w-40 flex-col whitespace-normal">
          {row.agent.name}
          <span className="text-sm text-muted">
            {row.mine ? 'for you' : `for ${nameOf(row.member)}`}
          </span>
        </span>
      ),
    },
    { key: 'when', header: 'Proposed', cell: (row) => formatMoment(row.createdAt, zone) },
    ...(settled
      ? [
          {
            key: 'state',
            header: 'Outcome',
            cell: (row: Proposal) => (
              <Tag tone={proposalWords[row.state].tone}>{proposalWords[row.state].label}</Tag>
            ),
          },
          {
            key: 'by',
            header: 'Settled',
            cell: (row: Proposal) => (
              <span className="flex flex-col">
                {formatMoment(row.settledAt ?? row.expiresAt, zone)}
                {row.settledBy !== null && (
                  <span className="text-sm text-muted">by {nameOf(row.settledBy)}</span>
                )}
              </span>
            ),
          },
        ]
      : [
          {
            key: 'left',
            header: 'Time left',
            cell: (row: Proposal) => formatTimeLeft(row.expiresAt),
          },
        ]),
  ];
}

function Rows({ first, filters }: { first: ProposalPage; filters: ProposalFilters }) {
  const zone = useTenantTimeZone();
  const settled = filters.view === 'settled';
  const { rows, pager } = useMore(
    { rows: first.proposals, next: first.nextCursor },
    async (cursor) => {
      const page = await call(listProposals, { query: { ...filters, cursor } });
      return { rows: page.proposals, next: page.nextCursor };
    },
  );
  const columns = useMemo(() => columnsFor(zone, settled), [zone, settled]);
  const order = settled ? 'newest first' : 'the longest waiting first';
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-body text-muted">
        {rows.length === first.total
          ? `Showing all ${counted(first.total, 'change', 'changes')}, ${order}.`
          : `Showing ${formatNumber(rows.length)} of ${counted(first.total, 'change', 'changes')}, ${order}.`}
      </p>
      <DataTable
        caption={`${settled ? 'Settled changes' : 'Changes waiting for a decision'}, ${order}`}
        captionHidden
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
      />
      {pager}
    </div>
  );
}

const settledStates = ['made', 'declined', 'withdrawn', 'expired'] as const;

function Choice({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string | undefined;
  options: readonly { value: string; label: string }[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <FormField id={id} label={label}>
      <Select
        value={value ?? ''}
        onChange={(event) => {
          onChange(event.currentTarget.value || undefined);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

function List({ filters }: { filters: ProposalFilters }) {
  const navigate = useNavigate();
  const { state, retry } = useLoad(loadProposals, filters);
  const change = (next: Partial<Record<keyof ProposalFilters, string | undefined>>) => {
    navigate(addressOf({ ...filters, ...next } as ProposalFilters));
  };
  const settled = filters.view === 'settled';
  const narrowed =
    filters.mine !== undefined || filters.tool !== undefined || filters.state !== undefined;
  const tools = state.status === 'ready' ? state.value.tools : [];
  return (
    <Panel title={settled ? 'Settled changes' : 'Waiting for a decision'}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Choice
            id="view"
            label="Show"
            value={filters.view === 'waiting' ? undefined : filters.view}
            options={[
              { value: '', label: 'Waiting for a decision' },
              { value: 'settled', label: 'Settled' },
            ]}
            onChange={(view) => {
              change({ view, state: undefined });
            }}
          />
          {settled && (
            <Choice
              id="state"
              label="Outcome"
              value={filters.state}
              options={[
                { value: '', label: 'Every outcome' },
                ...settledStates.map((value) => ({ value, label: proposalWords[value].label })),
              ]}
              onChange={(value) => {
                change({ state: value });
              }}
            />
          )}
          <Choice
            id="tool"
            label="Kind of change"
            value={filters.tool}
            options={[
              { value: '', label: 'Every kind' },
              ...tools.map(({ name, title }) => ({ value: name, label: title })),
            ]}
            onChange={(tool) => {
              change({ tool });
            }}
          />
          <Choice
            id="mine"
            label="Proposed for"
            value={filters.mine}
            options={[
              { value: '', label: 'Anyone' },
              { value: 'yes', label: 'Me, by my own agents' },
            ]}
            onChange={(mine) => {
              change({ mine });
            }}
          />
        </div>
        <WhenLoaded state={state} label="Loading proposed changes" retry={retry}>
          {(page) =>
            page.total === 0 ? (
              <EmptyState
                headingLevel="h3"
                title={
                  narrowed
                    ? 'No changes match'
                    : settled
                      ? 'Nothing has been settled yet'
                      : 'Nothing is waiting for you'
                }
              >
                {narrowed ? (
                  <Button
                    onClick={() => {
                      navigate(addressOf(settled ? { view: 'settled' } : {}));
                    }}
                  >
                    Clear the filters
                  </Button>
                ) : (
                  <p>
                    {settled
                      ? 'Changes that were made, declined, withdrawn or ran out of time are kept here.'
                      : 'When an agent proposes a change you could make yourself, it waits here until someone decides.'}
                  </p>
                )}
              </EmptyState>
            ) : (
              <Rows key={JSON.stringify(filters)} first={page} filters={filters} />
            )
          }
        </WhenLoaded>
      </div>
    </Panel>
  );
}

type Month = ProposalOverview['months'][number];
type AgentRow = ProposalOverview['agents'][number];
const figure = (value: number) => formatNumber(value);
const whole = (value: number) => (Number.isInteger(value) ? figure(value) : '');
const open = (row: Month) => row.proposed - row.made - row.declined - row.dropped;

const monthColumns: readonly Column<Month>[] = [
  { key: 'month', header: 'Month', rowHeader: true, cell: (row) => formatMonth(row.month, true) },
  { key: 'proposed', header: 'Proposed', align: 'end', cell: (row) => figure(row.proposed) },
  { key: 'made', header: 'Made', align: 'end', cell: (row) => figure(row.made) },
  { key: 'declined', header: 'Declined', align: 'end', cell: (row) => figure(row.declined) },
  {
    key: 'dropped',
    header: 'Withdrawn or ran out',
    align: 'end',
    cell: (row) => figure(row.dropped),
  },
  { key: 'open', header: 'Still waiting', align: 'end', cell: (row) => figure(open(row)) },
];

const agentColumns: readonly Column<AgentRow>[] = [
  { key: 'name', header: 'Agent', rowHeader: true, cell: (row) => row.name },
  { key: 'proposed', header: 'Proposed', align: 'end', cell: (row) => figure(row.proposed) },
  { key: 'made', header: 'Made', align: 'end', cell: (row) => figure(row.made) },
  { key: 'declined', header: 'Declined', align: 'end', cell: (row) => figure(row.declined) },
  {
    key: 'share',
    header: 'Of those decided, made',
    align: 'end',
    cell: (row) => {
      const decided = row.made + row.declined;
      return decided === 0 ? (
        <span className="text-muted">None decided</span>
      ) : (
        `${String(Math.round((row.made / decided) * 100))}%`
      );
    },
  },
];

function Year({ months, agents }: Pick<ProposalOverview, 'months' | 'agents'>) {
  const sum = (of: (month: Month) => number) =>
    months.reduce((total, month) => total + of(month), 0);
  const proposed = sum((month) => month.proposed);
  if (proposed === 0) return null;
  const made = sum((month) => month.made);
  const declined = sum((month) => month.declined);
  return (
    <>
      <ChartPanel
        title="Proposed in the last 12 months"
        takeaway={`Agents proposed ${counted(proposed, 'change', 'changes')}. ${made + declined === 0 ? 'None has been decided yet.' : `People made ${figure(made)} and declined ${figure(declined)}.`}`}
        numbers={
          <DataTable
            caption="Proposed changes, by the month they were proposed"
            columns={monthColumns}
            rows={months}
            rowKey={(row) => row.month}
          />
        }
      >
        <MonthColumns
          title="Changes proposed each month, by what became of them"
          series={[
            { key: 'made', label: 'Made', tone: 'success' },
            { key: 'declined', label: 'Declined', tone: 'info' },
            { key: 'dropped', label: 'Withdrawn or ran out', tone: 'muted' },
            { key: 'open', label: 'Still waiting', tone: 'warning' },
          ]}
          columns={months.map((row) => ({
            month: row.month,
            values: {
              made: row.made,
              declined: row.declined,
              dropped: row.dropped,
              open: open(row),
            },
          }))}
          format={whole}
          formatMonth={(month) => formatMonth(month)}
          nameMonth={(month) => formatMonth(month, true)}
        />
      </ChartPanel>
      <Panel title="Agents that proposed changes">
        <DataTable
          caption="What each agent proposed in the last 12 months, and how much of it people made"
          captionHidden
          columns={agentColumns}
          rows={agents}
          rowKey={(row) => row.id}
        />
      </Panel>
    </>
  );
}

function Loaded({ filters }: { filters: ProposalFilters }) {
  const { state, retry } = useLoad(loadProposalOverview);
  return (
    <>
      <WhenLoaded state={state} label="Loading the figures" retry={retry}>
        {(overview) => (
          <Stats
            label="Proposed changes at a glance"
            items={[
              {
                label: 'Waiting for a decision',
                value: overview.waiting,
                detail: 'Changes you could make yourself, or your own agents proposed',
              },
              {
                label: 'Running out soon',
                value: overview.endingSoon,
                detail: `Within ${String(PROPOSAL_ENDING_DAYS)} days`,
              },
              {
                label: 'Waiting longest',
                value:
                  overview.oldestWaitingAt === null
                    ? 'None waiting'
                    : formatWait(overview.oldestWaitingAt),
                detail: 'Since the oldest one was proposed',
              },
              {
                label: 'Usual time to decide',
                value:
                  overview.medianHours === null
                    ? 'None decided yet'
                    : formatHours(overview.medianHours),
                detail: 'Over the last 12 months',
              },
            ]}
          />
        )}
      </WhenLoaded>
      <List filters={filters} />
      {state.status === 'ready' && <Year months={state.value.months} agents={state.value.agents} />}
    </>
  );
}

export default function ProposalsPage() {
  const manage = useCan('connect.clients.manage');
  const search = useSearch(filterSchema);
  const filters = search.success ? search.data : undefined;
  // useSearch gives the same object until the address changes, which is what useLoad goes by.
  const shown = useMemo(() => filters ?? {}, [filters]);
  return (
    <Gate permission="connect.proposals.decide" title={TITLE}>
      <PageHeader
        breadcrumbs={[{ label: 'Integrations', to: INTEGRATIONS_PATH }, { label: TITLE }]}
        title={TITLE}
        description="An agent can ask for a change to a record. Nothing changes until someone who could make that change themselves has seen the old and the new, and says yes."
        actions={manage && <LinkButton to={PROPOSAL_SETTINGS_PATH}>Settings</LinkButton>}
      />
      <Loaded filters={shown} />
    </Gate>
  );
}
