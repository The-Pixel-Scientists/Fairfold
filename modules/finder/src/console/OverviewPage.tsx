// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What needs doing first, then how bids stand and how they have gone. Every
// figure leads to the page it comes from.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  HorizontalBars,
  Link,
  Notice,
  PageHeader,
  Panel,
  Stats,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { MAX_TODO, setUp } from '../contracts/index.ts';
import type { FinderTodo, Overview, TodoItem, TodoKind } from '../contracts/index.ts';
import { loadOverview } from './loaders.ts';
import { Gate, LinkButton, Said } from './Page.tsx';
import { MissingRates } from './parts.tsx';
import {
  answerPath,
  bidPath,
  BIDS_PATH,
  BOARD_PATH,
  FIGURES_PATH,
  fundPath,
  NEW_BID_PATH,
  SUGGESTIONS_PATH,
  withChoices,
} from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, formatDay, money, number, percent, shortMoney, todoWords } from './words.ts';

const late: ReadonlySet<TodoKind> = new Set(['bid_late', 'report_late', 'answer_overdue']);

function addressOf({ kind, id }: TodoItem): string {
  if (kind === 'fund_closing') return fundPath(id);
  if (kind === 'answer_review') return answerPath(id);
  return bidPath(id);
}

function detailOf({ kind, funder, on }: TodoItem): string {
  return [
    todoWords[kind],
    funder === null ? null : `${kind === 'fund_closing' ? 'Run by' : 'For'} ${funder}`,
    on === null ? null : formatDay(on),
  ]
    .filter((part) => part !== null)
    .join('. ');
}

function TodoPanel({ todo }: { todo: FinderTodo }) {
  const [all, setAll] = useState(false);
  if (todo.items.length === 0) {
    return (
      <Notice tone="success" title="Nothing needs doing">
        Bids and reports that are due, bids to sign off, and funds about to close show here.
      </Notice>
    );
  }
  const shown = all ? todo.items : todo.items.slice(0, 8);
  const total = Object.values(todo.counts).reduce((sum, of) => sum + of, 0);
  return (
    <Panel title="What needs doing">
      <ul role="list" className="flex flex-col divide-y divide-divider">
        {shown.map((item) => (
          <li
            key={`${item.kind} ${item.id} ${item.name} ${item.on ?? ''}`}
            className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <p className="text-body font-medium wrap-anywhere text-ink">
                <Link to={addressOf(item)}>{item.name}</Link>
              </p>
              <p className="text-sm wrap-anywhere text-muted">{detailOf(item)}</p>
            </div>
            {late.has(item.kind) && <Tag tone="danger">Late</Tag>}
          </li>
        ))}
      </ul>
      {!all && todo.items.length > shown.length && (
        <div>
          <Button
            onClick={() => {
              setAll(true);
            }}
          >
            Show all {number(todo.items.length)}
          </Button>
        </div>
      )}
      {all && total > MAX_TODO && (
        <p className="text-body text-muted">
          These are the first {number(MAX_TODO)} of {number(total)}.
        </p>
      )}
    </Panel>
  );
}

function SetUp({ manage, onDone }: { manage: boolean; onDone: () => void }) {
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(false);
  async function start() {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      await call(setUp, {});
      onDone();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      setPending(false);
    }
  }
  return (
    <Panel title="Set up Bid Manager">
      <p className="max-w-prose text-body text-ink">
        {manage
          ? 'Start from the usual stages, fit questions, topics and budget headings. Rename, add to or stop using any of them afterwards.'
          : 'Nobody has set the stages up yet, so no bid can start. An administrator can do it from this page.'}
      </p>
      <Said notice="" problem={problem} />
      {manage && (
        <div>
          <Button
            variant="primary"
            aria-disabled={pending || undefined}
            onClick={() => void start()}
          >
            Use the usual ones
          </Button>
        </div>
      )}
    </Panel>
  );
}

function Stages({ overview }: { overview: Overview }) {
  const { stages, currency } = overview;
  const max = Math.max(...stages.map(({ bids }) => bids));
  if (stages.length === 0 || max === 0) return null;
  return (
    <Panel
      title="Where open bids are"
      actions={<LinkButton to={BOARD_PATH}>Open the board</LinkButton>}
    >
      <HorizontalBars
        series={[{ name: 'Bids', fill: 'fill-info' }]}
        max={max}
        noteHeading="Asks for"
        rows={stages.map(({ stage, bids, askedMinor }) => ({
          key: stage.id,
          label: (
            <Link to={withChoices(BIDS_PATH, { show: stage.kind, stage: stage.id })}>
              {stage.name}
            </Link>
          ),
          note: askedMinor === 0 ? 'Not said' : shortMoney(askedMinor, currency),
          values: [{ value: bids, text: number(bids) }],
        }))}
      />
    </Panel>
  );
}

function Year({
  title,
  year,
  currency,
}: {
  title: string;
  year: Overview['thisYear'];
  currency: string;
}) {
  return (
    <Stats
      label={`${title}, ${year.name}`}
      items={[
        {
          label: `Sent in ${year.name}`,
          value: number(year.sent),
          detail: `Asking for ${shortMoney(year.askedMinor, currency)}`,
        },
        {
          label: 'Win rate',
          value: percent(year.winRate),
          detail: `${count(year.won, 'won', 'won')}, ${number(year.lost)} not successful`,
        },
        {
          label: 'Money won',
          value: shortMoney(year.wonMinor, currency),
          detail: <Link to={FIGURES_PATH}>See every year</Link>,
        },
      ]}
    />
  );
}

function Loaded({ overview, onSetUp }: { overview: Overview; onSetUp: () => void }) {
  const manage = useCan('finder.settings.manage');
  const { currency, thisYear, lastYear, waiting, waitingMinor } = overview;
  if (!overview.setUp) {
    return <SetUp manage={manage} onDone={onSetUp} />;
  }
  return (
    <>
      <TodoPanel todo={overview.todo} />
      <MissingRates currencies={overview.missingRates} />
      {waiting > 0 && (
        <p className="text-body text-ink">
          <Link to={withChoices(BIDS_PATH, { show: 'sent' })}>{count(waiting, 'bid')}</Link>{' '}
          {waiting === 1 ? 'is' : 'are'} with a funder now, asking for{' '}
          {money(waitingMinor, currency)} in all.
        </p>
      )}
      <Year title="This year so far" year={thisYear} currency={currency} />
      <div className="grid items-start gap-stack xl:grid-cols-2">
        <Stages overview={overview} />
        <Panel title={`Last year, ${lastYear.name}`}>
          {lastYear.sent + lastYear.won + lastYear.lost === 0 ? (
            <p className="text-body text-muted">No bids were sent or decided in it.</p>
          ) : (
            <p className="max-w-prose text-body text-ink">
              {count(lastYear.sent, 'bid')} sent, {number(lastYear.won)} won and{' '}
              {number(lastYear.lost)} not successful, which brought in{' '}
              {money(lastYear.wonMinor, currency)}.
            </p>
          )}
          <div>
            <LinkButton to={SUGGESTIONS_PATH}>Find funders to ask</LinkButton>
          </div>
        </Panel>
      </div>
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadOverview);
  const write = useCan('finder.bids.manage');
  const [notice, setNotice] = useState('');
  const ready = state.status === 'ready' && state.value.stages.length > 0;
  return (
    <>
      <PageHeader
        title="Bid Manager"
        description="The funders you might ask, the bids you are writing, and how they have gone."
        actions={
          write &&
          ready && (
            <LinkButton to={NEW_BID_PATH} variant="primary">
              Start a bid
            </LinkButton>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading the overview" retry={retry}>
        {(overview) => (
          <Loaded
            overview={overview}
            onSetUp={() => {
              setNotice('Stages, fit questions and lists are ready. Change any under Settings.');
              retry();
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function OverviewPage() {
  return (
    <Gate permission="finder.bids.read" title="Bid Manager">
      <Page />
    </Gate>
  );
}
