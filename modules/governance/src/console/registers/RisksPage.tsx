// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risk register (#394): what needs doing, where every open risk sits,
// how the picture has moved over a year, and the list itself.

import {
  Button,
  ChartPanel,
  DataTable,
  EmptyState,
  Link,
  MonthColumns,
  PageHeader,
  Panel,
  Stats,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useSearch,
  WhenLoaded,
  ClearList,
  useAnnounceFound,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { riskBandLabels, riskBands, riskNeeds, riskQuerySchema } from '../../contracts/index.ts';
import type { RegisterChoices, RiskList, RiskQuery, RiskRow } from '../../contracts/index.ts';
import { Gate, None } from '../Page.tsx';
import { addressOf, GOVERNANCE_PATH, riskPath, RISKS_PATH } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import { formatDay } from '../words.ts';
import { loadRiskChoices, loadRisks } from './loaders.ts';
import { BandTag, Filters, Needs, Pager, plural } from './parts.tsx';
import { RiskDialog } from './RiskForms.tsx';
import { RiskGrid } from './RiskGrid.tsx';
import { monthName, shortMonth } from './words.ts';

export function Moved({ by }: { by: number }) {
  if (by === 0) return <span className="text-muted">No change</span>;
  return by > 0 ? (
    <span className="font-medium text-danger">Up {by}</span>
  ) : (
    <span className="font-medium text-success">Down {-by}</span>
  );
}

const columns = (closed: boolean): readonly Column<RiskRow>[] => [
  {
    key: 'risk',
    header: 'Risk',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
        <Link to={riskPath(row.id)}>{row.title}</Link>
        <span className="block text-sm font-normal text-muted">{row.category}</span>
      </span>
    ),
  },
  {
    key: 'score',
    header: 'Score',
    cell: (row) => <BandTag band={row.band} score={row.score} />,
  },
  { key: 'moved', header: 'Last change', cell: (row) => <Moved by={row.moved} /> },
  { key: 'target', header: 'Aim', align: 'end', cell: (row) => row.targetScore ?? <None /> },
  {
    key: 'owner',
    header: 'Owner',
    cell: (row) => row.owner?.name ?? <span className="text-muted">Nobody</span>,
  },
  { key: 'tasks', header: 'Open actions', align: 'end', cell: (row) => row.openTasks },
  closed
    ? { key: 'closed', header: 'Closed', cell: (row) => formatDay(row.closedOn ?? '') }
    : {
        key: 'review',
        header: 'Next review',
        cell: (row) =>
          row.nextReviewOn === null ? (
            <None />
          ) : (
            <span className="flex flex-wrap items-baseline gap-2">
              {formatDay(row.nextReviewOn)}
              {row.overdue && <Tag tone="danger">Overdue</Tag>}
            </span>
          ),
      },
];

/** Open risks by band at the end of each month, high at the foot of each column. */
function Picture({ list }: { list: RiskList }) {
  const [first, last] = [list.picture[0], list.picture.at(-1)];
  if (first === undefined || last === undefined) return null;
  const change = last.high - first.high;
  return (
    <ChartPanel
      title="The register over a year"
      takeaway={
        change === 0
          ? `${plural(last.high, 'high risk')} now, the same as a year ago.`
          : `${plural(last.high, 'high risk')} now, ${String(Math.abs(change))} ${change > 0 ? 'more' : 'fewer'} than a year ago.`
      }
      footnote={`Each column is the end of a month, and the last is today. A risk counts by how it was judged then.${
        list.levelsChangedOn === null
          ? ''
          : ` What counts as a high or medium risk last changed on ${formatDay(list.levelsChangedOn)}. Each month uses what counted at the time.`
      }`}
      numbers={
        <DataTable
          caption="Open risks at the end of each month"
          captionHidden
          columns={[
            {
              key: 'on',
              header: 'On',
              rowHeader: true,
              cell: (row: RiskList['picture'][number]) => formatDay(row.on),
            },
            ...riskBands.map((band) => ({
              key: band,
              header: riskBandLabels[band],
              align: 'end' as const,
              cell: (row: RiskList['picture'][number]) => row[band],
            })),
          ]}
          rows={list.picture}
          rowKey={(row) => row.on}
        />
      }
    >
      <MonthColumns
        title="Open risks"
        series={[
          { key: 'high', label: 'High', tone: 'warning' },
          { key: 'medium', label: 'Medium', tone: 'info' },
          { key: 'low', label: 'Low', tone: 'muted' },
        ]}
        columns={list.picture.map(({ on, high, medium, low }) => ({
          month: on.slice(0, 7),
          values: { high, medium, low },
        }))}
        format={(value) => String(Math.round(value * 10) / 10)}
        formatMonth={shortMonth}
        nameMonth={monthName}
      />
    </ChartPanel>
  );
}

function Register({ list, query }: { list: RiskList; query: RiskQuery }) {
  const navigate = useNavigate();
  const { figures } = list;
  const closed = query.state === 'closed';
  const href = (change: RiskQuery) => addressOf(RISKS_PATH, change);
  return (
    <>
      <Stats
        label="The risk register at a glance"
        items={[
          { label: 'Open risks', value: figures.open, detail: `${String(figures.closed)} closed` },
          {
            label: 'High',
            value: figures.high,
            detail: `${String(figures.medium)} medium, ${String(figures.low)} low`,
          },
          {
            label: 'Reviews overdue',
            value: figures.overdue,
            detail: `Usually every ${plural(list.settings.riskReviewMonths, 'month')}`,
          },
          { label: 'Above their aim', value: figures.aboveTarget },
        ]}
      />
      <Needs
        items={[
          {
            key: 'overdue',
            count: figures.overdue,
            title: `${plural(figures.overdue, 'review')} overdue`,
            detail: 'Judge each one again, even if nothing has changed.',
            to: href({ need: 'overdue' }),
          },
          {
            key: 'no_owner',
            count: figures.noOwner,
            title: `${plural(figures.noOwner, 'risk')} nobody owns`,
            detail: 'Give each one to someone who will keep an eye on it.',
            to: href({ need: 'no_owner' }),
          },
        ]}
      />
      <div className="grid gap-stack xl:grid-cols-2">
        <Panel title="Where they sit">
          <RiskGrid
            settings={list.settings}
            grid={list.grid}
            current={query.place}
            hrefFor={(place) => addressOf(RISKS_PATH, { place })}
          />
        </Panel>
        <Picture list={list} />
      </div>
      <section aria-labelledby="risk-list" className="flex flex-col gap-4">
        <h2 id="risk-list" className="text-lg font-semibold tracking-tight text-ink">
          {closed ? 'Closed risks' : 'Open risks'}
        </h2>
        <Filters
          path={RISKS_PATH}
          query={query}
          searchLabel="Search risks"
          choices={[
            {
              key: 'state',
              label: 'Show',
              all: 'Open risks',
              options: [['closed', 'Closed risks']],
            },
            {
              key: 'band',
              label: 'Score',
              all: 'Any score',
              options: riskBands.map((band) => [band, riskBandLabels[band]] as const),
            },
            {
              key: 'category',
              label: 'Category',
              all: 'Every category',
              options: list.categories.map((word) => [word, word] as const),
            },
            {
              key: 'owner',
              label: 'Owner',
              all: 'Anyone',
              options: list.owners.map(({ id, name }) => [id, name] as const),
            },
            {
              key: 'board',
              label: 'Watched by',
              all: 'Any group',
              options: list.boards.map(({ id, name }) => [id, name] as const),
            },
            {
              key: 'need',
              label: 'Needs doing',
              all: 'Anything or nothing',
              options: Object.entries(riskNeeds),
            },
          ]}
        />
        {list.risks.length === 0 ? (
          <EmptyState title="No risks match" headingLevel="h3">
            <ClearList
              search
              onClear={() => {
                navigate(RISKS_PATH);
              }}
            />
          </EmptyState>
        ) : (
          <>
            <p className="text-body text-muted">{plural(list.total, 'risk')}</p>
            <DataTable
              caption={closed ? 'Closed risks, latest first' : 'Open risks, highest first'}
              captionHidden
              columns={columns(closed)}
              rows={list.risks}
              rowKey={(row) => row.id}
            />
            <Pager path={RISKS_PATH} query={query} list={list} what="risks" />
          </>
        )}
      </section>
    </>
  );
}

function Risks() {
  const search = useSearch(riskQuerySchema);
  const query = search.success ? search.data : {};
  const { state, retry } = useLoad(loadRisks, new URLSearchParams(query).toString());
  const found = state.status === 'ready' ? state.value : null;
  useAnnounceFound(
    found,
    JSON.stringify({ ...query, page: undefined }),
    found && (found.risks.length === 0 ? 'No risks match' : plural(found.total, 'risk')),
  );
  const manage = useCan('governance.risks.manage');
  const navigate = useNavigate();
  const [adding, setAdding] = useState<RegisterChoices | null>(null);
  const [problem, setProblem] = useState('');
  const start = () => {
    setProblem('');
    loadRiskChoices().then(setAdding, () => {
      setProblem('The form did not open. Check your connection and try again.');
    });
  };
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: 'Risks' }]}
        title="Risks"
        description="What could go wrong for your organisation, how likely and how serious it is, and who is dealing with it."
        actions={
          manage && (
            <Button variant="primary" onClick={start}>
              Add a risk
            </Button>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      <WhenLoaded state={state} label="Loading the risk register" retry={retry}>
        {(list) => (
          <>
            {list.figures.open + list.figures.closed === 0 ? (
              <EmptyState title="No risks on the register yet">
                <p>
                  {manage
                    ? 'Start with the handful that would hurt most. Each one gets an owner, a score and a date to look at it again.'
                    : 'Risks show here once someone who keeps the register adds them.'}
                </p>
              </EmptyState>
            ) : (
              <Register list={list} query={query} />
            )}
            {adding !== null && (
              <RiskDialog
                settings={list.settings}
                today={list.today}
                choices={adding}
                onClose={() => {
                  setAdding(null);
                }}
                onSaved={(risk) => {
                  navigate(riskPath(risk.id));
                }}
              />
            )}
          </>
        )}
      </WhenLoaded>
    </>
  );
}

export default function RisksPage() {
  return (
    <Gate permission="governance.records.read" title="Risks">
      <Risks />
    </Gate>
  );
}
