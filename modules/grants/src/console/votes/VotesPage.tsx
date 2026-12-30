// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every community vote (#119): what needs doing, each vote with its turnout,
// and turnout from one vote to the next. The server pages and filters.

import {
  buttonClassName,
  ChartPanel,
  DataTable,
  EmptyState,
  FormField,
  Button,
  HorizontalBars,
  Input,
  Link,
  Notice,
  PageHeader,
  Select,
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

import {
  voteKinds,
  voteNeeds,
  voteQuerySchema,
  voteStates,
  voteStateSchema,
} from '../../contracts/index.ts';
import type { VoteList, VoteNeed, VoteQuery, VoteRow } from '../../contracts/index.ts';
import { countOf, formatDate } from '../assessment/words.ts';
import { formatLocalDay } from '../programme/format.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import {
  loadVotes,
  NEW_VOTE_PATH,
  number,
  share,
  stateTones,
  votePath,
  votesAddress,
} from './words.ts';

const needWords: Record<VoteNeed, { title: (count: number) => string; detail: string }> = {
  finish: {
    title: (count) => `${countOf(count, 'vote')} to finish setting up`,
    detail: 'Voting is due to open within a week, or should have opened.',
  },
  links: {
    title: (count) => `${countOf(count, 'vote')} with voters waiting for a link`,
    detail: 'People are listed by email address and have not been sent their link.',
  },
  count: {
    title: (count) => `${countOf(count, 'vote')} to count`,
    detail: 'Voting has closed.',
  },
  confirm: {
    title: (count) => `${countOf(count, 'outcome')} to confirm`,
    detail: 'The votes are counted. Say which submissions go forward.',
  },
  publish: {
    title: (count) => `${countOf(count, 'result')} ready to publish`,
    detail: 'Everybody on the ballot has their decision.',
  },
};

function Needs({ query, list }: { query: VoteQuery; list: VoteList }) {
  const waiting = (Object.keys(voteNeeds) as VoteNeed[]).filter(
    (need) => list.totals.needs[need] > 0,
  );
  return (
    <section aria-labelledby="vote-needs" className="flex flex-col gap-3">
      <h2 id="vote-needs" className="text-lg font-semibold tracking-tight text-ink">
        What needs doing
      </h2>
      {waiting.length === 0 ? (
        <p className="text-body text-muted">Nothing is waiting on you.</p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {waiting.map((need) => (
            <li key={need}>
              <Notice
                tone={need === 'publish' ? 'info' : 'warning'}
                title={needWords[need].title(list.totals.needs[need])}
                action={
                  <Link to={votesAddress({ programme: query.programme, need })}>
                    Show {list.totals.needs[need] === 1 ? 'it' : 'them'}
                    <span className="sr-only"> ({voteNeeds[need].toLowerCase()})</span>
                  </Link>
                }
              >
                {needWords[need].detail}
              </Notice>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Filters({ query, list }: { query: VoteQuery; list: VoteList }) {
  const navigate = useNavigate();
  const [typed, setTyped] = useState(query.q ?? '');
  // The words follow the address, so a search cleared from elsewhere on the page empties the box too.
  const [searched, setSearched] = useState(query.q ?? '');
  if (searched !== (query.q ?? '')) {
    setSearched(query.q ?? '');
    setTyped(query.q ?? '');
  }
  const go = (change: Partial<VoteQuery>) => {
    const next = { ...query, page: undefined, ...change };
    navigate(
      votesAddress(Object.fromEntries(Object.entries(next).filter(([, value]) => Boolean(value)))),
    );
  };
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <form
        role="search"
        className="flex max-w-full min-w-0 items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          go({ q: typed.trim() });
        }}
      >
        <FormField id="votes-q" label="Title or round" className="w-60 min-w-0">
          <Input
            type="search"
            value={typed}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
            }}
          />
        </FormField>
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      {list.programmes.length > 1 && (
        <FormField id="votes-programme" label="Programme" className="w-56">
          <Select
            value={query.programme ?? ''}
            onChange={(event) => {
              go({ programme: event.currentTarget.value });
            }}
          >
            <option value="">Every programme</option>
            {list.programmes.map((programme) => (
              <option key={programme.id} value={programme.id}>
                {programme.title}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <FormField id="votes-state" label="Where it is" className="w-52">
        <Select
          value={query.state ?? ''}
          onChange={(event) => {
            const chosen = voteStateSchema.safeParse(event.currentTarget.value);
            go({ state: chosen.success ? chosen.data : undefined });
          }}
        >
          <option value="">Anywhere</option>
          {voteStateSchema.options.map((state) => (
            <option key={state} value={state}>
              {voteStates[state]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="votes-need" label="Needs doing" className="w-56">
        <Select
          value={query.need ?? ''}
          onChange={(event) => {
            const need = event.currentTarget.value;
            go({ need: need in voteNeeds ? (need as VoteNeed) : undefined });
          }}
        >
          <option value="">Anything or nothing</option>
          {(Object.keys(voteNeeds) as VoteNeed[]).map((need) => (
            <option key={need} value={need}>
              {voteNeeds[need]}
            </option>
          ))}
        </Select>
      </FormField>
    </div>
  );
}

const columns: readonly Column<VoteRow>[] = [
  {
    key: 'title',
    header: 'Vote',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-72 min-w-40 wrap-anywhere whitespace-normal">
        <Link to={votePath(row.id)}>{row.title}</Link>
        <span className="block text-sm font-normal text-muted">
          {row.programme.title}, {row.round.title}
        </span>
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Where it is',
    cell: (row) => <Tag tone={stateTones[row.state]}>{voteStates[row.state]}</Tag>,
  },
  { key: 'kind', header: 'Way of voting', cell: (row) => voteKinds[row.kind] },
  {
    key: 'dates',
    header: 'Voting',
    cell: (row) => (
      <span className="block min-w-28 whitespace-normal">
        {formatLocalDay(row.opensAt)}
        <span className="block text-sm text-muted">to {formatLocalDay(row.closesAt)}</span>
      </span>
    ),
  },
  { key: 'options', header: 'On the ballot', align: 'end', cell: (row) => number(row.options) },
  { key: 'voters', header: 'Can vote', align: 'end', cell: (row) => number(row.voters) },
  {
    key: 'ballots',
    header: 'Ballots',
    align: 'end',
    cell: (row) => (
      <>
        {number(row.ballots)}
        {row.ballots > 0 && (
          <span className="block text-sm text-muted">{share(row.ballots, row.voters)}</span>
        )}
      </>
    ),
  },
];

type Past = VoteList['history'][number];

const pastColumns: readonly Column<Past>[] = [
  {
    key: 'title',
    header: 'Vote',
    rowHeader: true,
    cell: (row) => <Link to={votePath(row.id)}>{row.title}</Link>,
  },
  { key: 'closed', header: 'Closed', cell: (row) => formatDate(row.closedOn) },
  { key: 'voters', header: 'Could vote', align: 'end', cell: (row) => number(row.voters) },
  { key: 'ballots', header: 'Voted', align: 'end', cell: (row) => number(row.ballots) },
  {
    key: 'share',
    header: 'Turnout',
    align: 'end',
    cell: (row) => share(row.ballots, row.voters),
  },
];

/** Turnout as a share, so a small vote and a large one can be set side by side. */
function Turnout({ history }: { history: readonly Past[] }) {
  if (history.length === 0) return null;
  const voters = history.reduce((sum, row) => sum + row.voters, 0);
  const ballots = history.reduce((sum, row) => sum + row.ballots, 0);
  return (
    <ChartPanel
      title="Turnout from vote to vote"
      takeaway={`${countOf(ballots, 'ballot')} from ${countOf(voters, 'voter')} across ${countOf(history.length, 'vote')}, which is ${share(ballots, voters)}.`}
      summary={`Bars for each vote that has closed. ${history
        .map((row) => `${row.title}: ${share(row.ballots, row.voters)}`)
        .join('. ')}.`}
      footnote="Votes that have closed, oldest first, up to the last 12. Each bar is the share of the register that voted."
      numbers={
        <DataTable
          caption="Turnout from vote to vote, in numbers"
          captionHidden
          columns={pastColumns}
          rows={history}
          rowKey={(row) => row.id}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Turnout', fill: 'fill-accent' }]}
        max={100}
        rows={history.map((row) => ({
          key: row.id,
          label: row.title,
          values: [
            {
              value: row.voters === 0 ? 0 : (row.ballots / row.voters) * 100,
              text: share(row.ballots, row.voters),
            },
          ],
        }))}
      />
    </ChartPanel>
  );
}

function Pager({ query, list }: { query: VoteQuery; list: VoteList }) {
  if (list.pages <= 1) return null;
  const to = (page: number) => votesAddress({ ...query, page: String(page) });
  return (
    <nav aria-label="Pages of votes" className="flex flex-wrap items-center gap-4 text-body">
      {list.page > 1 && <Link to={to(list.page - 1)}>Previous page</Link>}
      <span className="text-muted">
        Page {list.page} of {list.pages}
      </span>
      {list.page < list.pages && <Link to={to(list.page + 1)}>Next page</Link>}
    </nav>
  );
}

function ListView({ query, list }: { query: VoteQuery; list: VoteList }) {
  const navigate = useNavigate();
  if (list.totals.votes === 0) {
    return (
      <EmptyState title="You have not held a vote yet" headingLevel="h2">
        <p>
          Put a round&rsquo;s shortlist to the people it is for. You choose who may vote and how,
          and staff still make every decision.
        </p>
      </EmptyState>
    );
  }
  const { totals } = list;
  return (
    <div className="flex flex-col gap-6">
      <Stats
        label="Community votes at a glance"
        items={[
          { label: 'Votes', value: number(totals.votes) },
          { label: 'Open now', value: number(totals.open) },
          {
            label: 'Ballots cast',
            value: number(totals.ballots),
            detail: `${number(totals.ballotsLastYear)} in the last 12 months`,
          },
        ]}
      />
      <Needs query={query} list={list} />
      <section aria-labelledby="vote-list" className="flex flex-col gap-4">
        <h2 id="vote-list" className="text-lg font-semibold tracking-tight text-ink">
          Every vote
        </h2>
        <Filters query={query} list={list} />
        {list.votes.length === 0 ? (
          <EmptyState title="No votes match" headingLevel="h3">
            <ClearList
              search
              onClear={() => {
                navigate(votesAddress({}));
              }}
            />
          </EmptyState>
        ) : (
          <>
            <p className="text-body text-muted">{countOf(list.matching, 'vote')}</p>
            <DataTable
              caption="Community votes"
              captionHidden
              columns={columns}
              rows={list.votes}
              rowKey={(row) => row.id}
            />
            <Pager query={query} list={list} />
          </>
        )}
      </section>
      <Turnout history={list.history} />
    </div>
  );
}

const loadFor = (search: string) => {
  const parsed = voteQuerySchema.safeParse(Object.fromEntries(new URLSearchParams(search)));
  return loadVotes(parsed.success ? parsed.data : {});
};

function Votes() {
  const canStart = useCan('grants.programmes.manage');
  const search = useSearch(voteQuerySchema);
  const query = search.success ? search.data : {};
  // Keyed by the address's own text, so the list reloads when a filter changes and not otherwise.
  const { state, retry } = useLoad(
    loadFor,
    new URLSearchParams(query as Record<string, string>).toString(),
  );
  const found = state.status === 'ready' ? state.value : null;
  useAnnounceFound(
    found,
    JSON.stringify({ ...query, page: undefined }),
    found && (found.votes.length === 0 ? 'No votes match' : countOf(found.matching, 'vote')),
  );
  return (
    <>
      <PageHeader
        title="Community votes"
        description="Rounds where the people the money is for say what they would fund. A vote never makes an award by itself."
        actions={
          canStart ? (
            <Link to={NEW_VOTE_PATH} className={buttonClassName('primary')}>
              New vote
            </Link>
          ) : undefined
        }
      />
      <WhenLoaded state={state} label="Loading the votes" retry={retry}>
        {(list) => <ListView query={query} list={list} />}
      </WhenLoaded>
    </>
  );
}

/** Every community vote, for anyone who can read submissions. */
export default function VotesPage() {
  return (
    <ReadPage title="Community votes">
      <Votes />
    </ReadPage>
  );
}
