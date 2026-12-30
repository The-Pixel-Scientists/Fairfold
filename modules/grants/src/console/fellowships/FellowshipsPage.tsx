// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every fellowship (#119): how many are under way, what needs doing, each
// fellow, and the cohorts over the years. The server pages and filters the
// list, so it holds as many fellows as a funder has ever had.

import { call } from '@pixel-scientists/domain/api';
import { csvDay, recordListDownload } from '@pixel-scientists/domain/platform';
import {
  Button,
  ChartPanel,
  DataTable,
  EmptyState,
  FormField,
  HorizontalBars,
  Input,
  Link,
  Notice,
  PageHeader,
  Select,
  Stats,
  Tag,
  saveText,
  useCan,
  useLoad,
  useNavigate,
  useSearch,
  useTenantTimeZone,
  useWording,
  WhenLoaded,
  ClearList,
  useAnnounceFound,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  fellowshipNeeds,
  fellowshipQuerySchema,
  fellowshipStandings,
  fellowshipStandingSchema,
} from '../../contracts/index.ts';
import type {
  FellowshipCohort,
  FellowshipList,
  FellowshipNeed,
  FellowshipQuery,
  FellowshipRow,
} from '../../contracts/index.ts';
import { countOf, formatDate } from '../assessment/words.ts';
import { PROGRAMMES_PATH } from '../programme/paths.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { fellowshipsCsv } from './fellowshipsCsv.ts';
import { fellowshipPath, fellowshipsAddress, loadFellowships, standingTones } from './words.ts';

const wrap = 'block min-w-36 max-w-64 wrap-anywhere whitespace-normal';

const needWords: Record<FellowshipNeed, { title: (count: number) => string; detail: string }> = {
  set_up: {
    title: (count) => `${countOf(count, 'award')} to set up`,
    detail: 'Awarded, with no host or dates yet.',
  },
  review_overdue: {
    title: (count) => `${countOf(count, 'fellowship')} with a review overdue`,
    detail: 'A planned progress review has passed its date with nothing recorded.',
  },
  late_back: {
    title: (count) => `${countOf(count, 'pause')} past the expected return`,
    detail: 'Record the return, or check when it will be.',
  },
  ending: {
    title: (count) => `${countOf(count, 'fellowship')} ending within 90 days`,
    detail: 'Hold the last review, or agree an extension.',
  },
};

function Needs({ query, list }: { query: FellowshipQuery; list: FellowshipList }) {
  const waiting = (Object.keys(fellowshipNeeds) as FellowshipNeed[]).filter(
    (need) => list.totals.needs[need] > 0,
  );
  return (
    <section aria-labelledby="fellowship-needs" className="flex flex-col gap-3">
      <h2 id="fellowship-needs" className="text-lg font-semibold tracking-tight text-ink">
        What needs doing
      </h2>
      {waiting.length === 0 ? (
        <p className="text-body text-muted">Nothing is waiting on you.</p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {waiting.map((need) => (
            <li key={need}>
              <Notice
                tone={need === 'ending' ? 'info' : 'warning'}
                title={needWords[need].title(list.totals.needs[need])}
                action={
                  <Link to={fellowshipsAddress({ programme: query.programme, need })}>
                    Show {list.totals.needs[need] === 1 ? 'it' : 'them'}
                    <span className="sr-only"> ({fellowshipNeeds[need].toLowerCase()})</span>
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

function Filters({ query, list }: { query: FellowshipQuery; list: FellowshipList }) {
  const navigate = useNavigate();
  const words = useWording();
  const [typed, setTyped] = useState(query.q ?? '');
  // The words follow the address, so a search cleared from elsewhere on the page empties the box too.
  const [searched, setSearched] = useState(query.q ?? '');
  if (searched !== (query.q ?? '')) {
    setSearched(query.q ?? '');
    setTyped(query.q ?? '');
  }
  const go = (change: Partial<FellowshipQuery>) => {
    const next = { ...query, page: undefined, ...change };
    navigate(
      fellowshipsAddress(
        Object.fromEntries(Object.entries(next).filter(([, value]) => Boolean(value))),
      ),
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
        <FormField
          id="fellowships-q"
          label={`${words('fellowship.fellow')}, title or host`}
          className="w-60 min-w-0"
        >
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
        <FormField id="fellowships-programme" label="Programme" className="w-56">
          <Select
            value={query.programme ?? ''}
            onChange={(event) => {
              go({ programme: event.currentTarget.value, cohort: undefined });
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
      <FormField id="fellowships-cohort" label="Cohort" className="w-40">
        <Select
          value={query.cohort ?? ''}
          onChange={(event) => {
            go({ cohort: event.currentTarget.value });
          }}
        >
          <option value="">Every cohort</option>
          {list.cohorts.map(({ cohort }) => (
            <option key={cohort} value={cohort}>
              {cohort}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="fellowships-standing" label="Standing" className="w-44">
        <Select
          value={query.standing ?? ''}
          onChange={(event) => {
            const chosen = fellowshipStandingSchema.safeParse(event.currentTarget.value);
            go({ standing: chosen.success ? chosen.data : undefined });
          }}
        >
          <option value="">Any standing</option>
          {fellowshipStandingSchema.options.map((standing) => (
            <option key={standing} value={standing}>
              {fellowshipStandings[standing]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="fellowships-need" label="Needs doing" className="w-56">
        <Select
          value={query.need ?? ''}
          onChange={(event) => {
            const need = event.currentTarget.value;
            go({ need: need in fellowshipNeeds ? (need as FellowshipNeed) : undefined });
          }}
        >
          <option value="">Anything or nothing</option>
          {(Object.keys(fellowshipNeeds) as FellowshipNeed[]).map((need) => (
            <option key={need} value={need}>
              {fellowshipNeeds[need]}
            </option>
          ))}
        </Select>
      </FormField>
    </div>
  );
}

function Download({ query, matching }: { query: FellowshipQuery; matching: number }) {
  const allowed = useCan('platform.lists.download');
  const words = useWording();
  const timeZone = useTenantTimeZone();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  if (!allowed || matching === 0) return null;
  // The cohort is the funder's own words, so the download records only that one was chosen.
  const filters = [
    ...(['programme', 'standing', 'need'] as const).flatMap((key) =>
      query[key] === undefined ? [] : [`${key}=${query[key]}`],
    ),
    ...(query.cohort ? ['cohort=one'] : []),
  ];
  const download = async () => {
    await call(recordListDownload, {
      body: { list: 'fellowships', rows: matching, filters, searched: Boolean(query.q) },
    });
    const list = await loadFellowships({ ...query, page: undefined, all: 'yes' });
    saveText(
      `fellowships-${csvDay(new Date(), timeZone)}.csv`,
      fellowshipsCsv(list.fellowships, words('fellowship.fellow'), words('fellowship.host')),
      'text/csv;charset=utf-8',
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      {state === 'failed' && (
        <p role="alert" className="text-body text-danger">
          The download did not work, so no file was made. Try again.
        </p>
      )}
      <Button
        variant="secondary"
        aria-disabled={state === 'busy' || undefined}
        onClick={() => {
          if (state === 'busy') return;
          setState('busy');
          download().then(
            () => {
              setState('idle');
            },
            () => {
              setState('failed');
            },
          );
        }}
      >
        Download CSV <span className="sr-only">of {countOf(matching, 'fellowship')}</span>
      </Button>
    </div>
  );
}

function useColumns(): readonly Column<FellowshipRow>[] {
  const words = useWording();
  return [
    {
      key: 'fellow',
      header: words('fellowship.fellow'),
      rowHeader: true,
      cell: (row) => (
        <span className={wrap}>
          <Link to={fellowshipPath(row.submissionId)}>{row.fellow || 'Name gone'}</Link>
          <span className="block text-sm text-muted">
            {row.title === '' ? row.programme.title : row.title}
          </span>
        </span>
      ),
    },
    {
      key: 'standing',
      header: 'Standing',
      cell: (row) =>
        row.standing === null ? (
          <Tag tone="warning">To set up</Tag>
        ) : (
          <span className="flex flex-col items-start gap-1">
            <Tag tone={standingTones[row.standing]}>{fellowshipStandings[row.standing]}</Tag>
            {row.lateBack && <span className="text-xs text-danger">Past the expected return</span>}
          </span>
        ),
    },
    {
      key: 'host',
      header: words('fellowship.host'),
      cell: (row) => <span className={wrap}>{row.host ?? 'Not set'}</span>,
    },
    { key: 'cohort', header: 'Cohort', cell: (row) => row.cohort ?? 'Not set' },
    {
      key: 'dates',
      header: 'Dates',
      cell: (row) =>
        row.startsOn === null || row.endsOn === null ? (
          'Not set'
        ) : (
          <span className="block min-w-28 whitespace-normal">
            {formatDate(row.startsOn)}
            <span className="block text-sm text-muted">to {formatDate(row.endsOn)}</span>
          </span>
        ),
    },
    {
      key: 'review',
      header: 'Next review',
      cell: (row) =>
        row.nextReview === null ? (
          <span className="text-muted">None planned</span>
        ) : (
          <span className={row.nextReview.overdue ? 'font-medium text-danger' : undefined}>
            {formatDate(row.nextReview.dueOn)}
            {row.nextReview.overdue && <span className="block text-xs">Overdue</span>}
          </span>
        ),
    },
  ];
}

function Cohorts({ query, cohorts }: { query: FellowshipQuery; cohorts: FellowshipCohort[] }) {
  if (cohorts.length === 0) return null;
  const all = cohorts.reduce((sum, row) => sum + row.fellows, 0);
  const extended = cohorts.reduce((sum, row) => sum + row.extended, 0);
  const columns: readonly Column<FellowshipCohort>[] = [
    {
      key: 'cohort',
      header: 'Cohort',
      rowHeader: true,
      cell: (row) => (
        <Link to={fellowshipsAddress({ programme: query.programme, cohort: row.cohort })}>
          {row.cohort}
        </Link>
      ),
    },
    { key: 'fellows', header: 'Started', align: 'end', cell: (row) => row.fellows },
    { key: 'upcoming', header: 'Not started', align: 'end', cell: (row) => row.upcoming },
    { key: 'current', header: 'Under way', align: 'end', cell: (row) => row.current },
    { key: 'finished', header: 'Finished', align: 'end', cell: (row) => row.finished },
    { key: 'early', header: 'Ended early', align: 'end', cell: (row) => row.endedEarly },
    { key: 'extended', header: 'Extended', align: 'end', cell: (row) => row.extended },
    { key: 'hosts', header: 'Hosts', align: 'end', cell: (row) => row.hosts },
  ];
  return (
    <ChartPanel
      title="Cohorts over the years"
      takeaway={`${countOf(all, 'fellowship')} in ${countOf(cohorts.length, 'cohort')}. ${
        extended === 0 ? 'None has been extended.' : `${String(extended)} extended.`
      }`}
      summary={`Bars for ${countOf(cohorts.length, 'cohort')}. ${cohorts
        .map((row) => `${row.cohort}: ${countOf(row.fellows, 'fellowship')}`)
        .join('. ')}.`}
      footnote="A cohort is the year a fellowship starts, unless you name it something else."
      numbers={
        <DataTable
          caption="Cohorts over the years, in numbers"
          captionHidden
          columns={columns}
          rows={cohorts}
          rowKey={(row) => row.cohort}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Fellowships', fill: 'fill-accent' }]}
        max={Math.max(1, ...cohorts.map((row) => row.fellows))}
        rows={cohorts.slice(0, 12).map((row) => ({
          key: row.cohort,
          label: row.cohort,
          values: [{ value: row.fellows, text: String(row.fellows) }],
        }))}
      />
    </ChartPanel>
  );
}

function Pager({ query, list }: { query: FellowshipQuery; list: FellowshipList }) {
  if (list.pages <= 1) return null;
  const to = (page: number) => fellowshipsAddress({ ...query, page: String(page) });
  return (
    <nav aria-label="Pages of fellowships" className="flex flex-wrap items-center gap-4 text-body">
      {list.page > 1 && <Link to={to(list.page - 1)}>Previous page</Link>}
      <span className="text-muted">
        Page {list.page} of {list.pages}
      </span>
      {list.page < list.pages && <Link to={to(list.page + 1)}>Next page</Link>}
    </nav>
  );
}

function ListView({ query, list }: { query: FellowshipQuery; list: FellowshipList }) {
  const navigate = useNavigate();
  const columns = useColumns();
  const canSetUp = useCan('grants.programmes.manage');
  if (!list.hasProgramme) {
    return (
      <EmptyState
        title="You have no fellowship programme yet"
        headingLevel="h2"
        action={canSetUp ? <Link to={PROGRAMMES_PATH}>Go to Programmes</Link> : undefined}
      >
        <p>
          Choose Fellowship as the kind when you set up a programme. Everyone you award in it shows
          here, with their host, dates, reviews and stipend.
        </p>
      </EmptyState>
    );
  }
  const { totals } = list;
  const everyone = totals.current + totals.upcoming + totals.ended + totals.needs.set_up;
  if (everyone === 0) {
    return (
      <EmptyState title="Nobody has been awarded a fellowship yet" headingLevel="h2">
        <p>A fellowship shows here once a decision awards an application an amount.</p>
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <Stats
        label="Fellowships at a glance"
        items={[
          {
            label: 'Under way',
            value: String(totals.current),
            detail: totals.paused === 0 ? 'None paused' : `${String(totals.paused)} paused`,
          },
          { label: 'Not started', value: String(totals.upcoming) },
          { label: 'Ended', value: String(totals.ended), detail: 'Finished or ended early' },
          {
            label: 'Cohorts',
            value: String(list.cohorts.length),
            detail:
              list.cohorts[0] === undefined ? undefined : `Latest is ${list.cohorts[0].cohort}`,
          },
        ]}
      />
      <Needs query={query} list={list} />
      <section aria-labelledby="fellowship-list" className="flex flex-col gap-4">
        <h2 id="fellowship-list" className="text-lg font-semibold tracking-tight text-ink">
          Every fellowship
        </h2>
        <Filters query={query} list={list} />
        {list.fellowships.length === 0 ? (
          <EmptyState title="No fellowships match" headingLevel="h3">
            <ClearList
              search
              onClear={() => {
                navigate(fellowshipsAddress({}));
              }}
            />
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-body text-muted">{countOf(list.matching, 'fellowship')}</p>
              <Download query={query} matching={list.matching} />
            </div>
            <DataTable
              caption="Fellowships"
              captionHidden
              columns={columns}
              rows={list.fellowships}
              rowKey={(row) => row.submissionId}
            />
            <Pager query={query} list={list} />
          </>
        )}
      </section>
      <Cohorts query={query} cohorts={list.cohorts} />
    </div>
  );
}

const loadFor = (search: string) => {
  const parsed = fellowshipQuerySchema.safeParse(Object.fromEntries(new URLSearchParams(search)));
  return loadFellowships(parsed.success ? parsed.data : {});
};

function Fellowships() {
  const search = useSearch(fellowshipQuerySchema);
  const query = search.success ? search.data : {};
  // Keyed by the address's own text, so the list reloads when a filter changes and not otherwise.
  const { state, retry } = useLoad(loadFor, new URLSearchParams(query).toString());
  const found = state.status === 'ready' ? state.value : null;
  useAnnounceFound(
    found,
    JSON.stringify({ ...query, page: undefined }),
    found &&
      (found.fellowships.length === 0
        ? 'No fellowships match'
        : countOf(found.matching, 'fellowship')),
  );
  return (
    <>
      <PageHeader
        title="Fellowships"
        description="Everyone awarded a fellowship: where they are based, when they start and finish, and which reviews are due."
      />
      <WhenLoaded state={state} label="Loading the fellowships" retry={retry}>
        {(list) => <ListView query={query} list={list} />}
      </WhenLoaded>
    </>
  );
}

/** Every fellowship, for anyone who can read submissions. */
export default function FellowshipsPage() {
  return (
    <ReadPage title="Fellowships">
      <Fellowships />
    </ReadPage>
  );
}
