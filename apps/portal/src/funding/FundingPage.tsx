// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the funder funds, for anyone: `/what-we-fund` (ADR 0071). Released
// awards, which can be searched and narrowed by programme and year, and the
// latest stories. The filters live in the address, so a narrowed list can be
// shared.

import type { FundingPage as Page } from '@pixel-scientists/engage/contracts';
import {
  Button,
  FormField,
  Input,
  Link,
  NotFoundPage,
  Select,
  useNavigate,
  useSearch,
} from '@pixel-scientists/ui';
import type { SearchSchema } from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';
import { useCallback } from 'react';

import { Block } from '../apply/parts.tsx';
import { PublicRead } from '../browse/parts.tsx';
import { standaloneLink } from '../links.ts';
import { PageIntro } from '../PageColumn.tsx';
import { homeCrumb } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { FUNDED_STORIES_PATH, WHAT_WE_FUND_PATH } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { Pages, StoryCard } from './parts.tsx';
import { readFunding, readStories, type FundingFilters } from './reads.ts';
import { amountWords, counted, dayWords, yearWords } from './words.ts';

const TITLE = 'What we fund';
/** Awards on a page, as the API sends them. */
const PER_PAGE = 20;
/** Stories on this page; the rest are on their own. */
const STORIES = 3;

/** The filters in the address. Anything that is not one is left out, so an old link still opens. */
const filtersSchema: SearchSchema<FundingFilters> = {
  safeParse(input) {
    const { search, programme, year, page } = input as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    const number = Number(text(page));
    return {
      success: true,
      data: {
        search: text(search).trim().slice(0, 100),
        programme: /^[0-9a-f-]{36}$/i.test(text(programme)) ? text(programme) : '',
        year: /^(?:19|2\d)\d{2}$/.test(text(year)) ? text(year) : '',
        page: Number.isInteger(number) && number >= 1 && number <= 5000 ? number : 1,
      },
    };
  },
};

/** Whether the list is less than every award. */
const narrowed = ({ search, programme, year }: Omit<FundingFilters, 'page'>): boolean =>
  search !== '' || programme !== '' || year !== '';

/** This page's address with these filters. */
function withFilters({ search, programme, year, page }: FundingFilters): string {
  const query = new URLSearchParams({
    ...(search === '' ? {} : { search }),
    ...(programme === '' ? {} : { programme }),
    ...(year === '' ? {} : { year }),
    ...(page === 1 ? {} : { page: String(page) }),
  }).toString();
  return query === '' ? WHAT_WE_FUND_PATH : `${WHAT_WE_FUND_PATH}?${query}`;
}

function Filters({ page, filters }: { page: Page; filters: FundingFilters }) {
  const navigate = useNavigate();
  return (
    <form
      role="search"
      aria-label="Awards"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const text = (name: string) => {
          const value = data.get(name);
          return typeof value === 'string' ? value.trim() : '';
        };
        navigate(
          withFilters({
            search: text('search'),
            programme: text('programme'),
            year: text('year'),
            page: 1,
          }),
        );
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="search" label="Organisation" className="sm:col-span-2">
          <Input type="search" name="search" defaultValue={filters.search} maxLength={100} />
        </FormField>
        <FormField id="programme" label="Programme">
          <Select name="programme" defaultValue={filters.programme}>
            <option value="">Every programme</option>
            {page.programmes.map(({ id, title, awards }) => (
              <option key={id} value={id}>
                {title} ({formatNumber(awards)})
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="year" label="Year">
          <Select name="year" defaultValue={filters.year}>
            <option value="">Every year</option>
            {page.years.map(({ year, awards }) => (
              <option key={year} value={String(year)}>
                {yearWords(year, page.yearStartMonth)} ({formatNumber(awards)})
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" className="w-full sm:w-auto">
          Show awards
        </Button>
        {narrowed(filters) && (
          <Link to={WHAT_WE_FUND_PATH} className={standaloneLink}>
            Clear
          </Link>
        )}
      </div>
    </form>
  );
}

/** "312 awards to 240 organisations, £4,120,000 in all." */
function foundWords(page: Page): string {
  const totals = page.amounts.flatMap(
    ({ amountMinor, currency }) => amountWords(amountMinor, currency) ?? [],
  );
  return `${counted(page.found, 'award', 'awards')}${
    page.recipients === 0 ? '' : ` to ${counted(page.recipients, 'organisation', 'organisations')}`
  }${totals.length === 0 ? '' : `, ${totals.join(' and ')} in all`}.`;
}

function Awards({ page, filters }: { page: Page; filters: FundingFilters }) {
  const isNarrowed = narrowed(filters);
  if (page.found === 0 && !isNarrowed && page.programmes.length === 0) {
    return (
      <Block title="Awards">
        <p className="text-body text-ink">No awards have been published yet.</p>
      </Block>
    );
  }
  return (
    <Block title="Awards">
      <Filters key={withFilters(filters)} page={page} filters={filters} />
      <p role="status" className="text-body text-ink">
        {page.found === 0 ? 'No awards match. Try fewer filters.' : foundWords(page)}
      </p>
      {page.awards.length > 0 && (
        <ul role="list" aria-label="Awards" className="flex flex-col border-t border-divider">
          {page.awards.map((award, index) => {
            const amount = amountWords(award.amountMinor, award.currency);
            return (
              // An award has no id here, and the list is read whole, so its place is its key.
              <li
                key={`${award.awardedOn}-${String(index)}`}
                className="flex flex-col gap-1 border-b border-divider py-4 sm:flex-row sm:justify-between sm:gap-6"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="font-semibold text-ink [overflow-wrap:anywhere]">
                    {award.recipient ?? 'An individual'}
                  </p>
                  <p className="text-body text-muted [overflow-wrap:anywhere]">
                    {award.programme}, {award.round}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col gap-0.5 sm:items-end">
                  {amount !== null && (
                    <p className="font-semibold text-ink tabular-nums">{amount}</p>
                  )}
                  <p className="text-body text-muted">
                    <time dateTime={award.awardedOn}>{dayWords(award.awardedOn)}</time>
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pages
        label="Pages of awards"
        page={filters.page}
        pages={Math.ceil(page.found / PER_PAGE)}
        toPage={(next) => withFilters({ ...filters, page: next })}
      />
    </Block>
  );
}

/** The latest stories. If they can't be read the awards still can, so nothing is said. */
function LatestStories() {
  const slug = useTenantSlug();
  const { read } = useRead(useCallback(() => readStories(slug, 1), [slug]));
  if (read.status !== 'ready' || read.data.stories.length === 0) return null;
  const { found, stories } = read.data;
  return (
    <Block title="Stories">
      <ul role="list" className="flex flex-col gap-4">
        {stories.slice(0, STORIES).map((story) => (
          <StoryCard key={story.id} story={story} heading="h3" />
        ))}
      </ul>
      {found > STORIES && (
        <Link to={FUNDED_STORIES_PATH} className={standaloneLink}>
          All {formatNumber(found)} stories
        </Link>
      )}
    </Block>
  );
}

const crumbs = [homeCrumb, { label: TITLE }];

export default function FundingPage() {
  const slug = useTenantSlug();
  const parsed = useSearch(filtersSchema);
  const { search, programme, year, page } = parsed.success
    ? parsed.data
    : { search: '', programme: '', year: '', page: 1 };
  const { read, retry } = useRead(
    useCallback(
      () => readFunding(slug, { search, programme, year, page }),
      [slug, search, programme, year, page],
    ),
  );
  return (
    <PublicRead title={TITLE} breadcrumbs={crumbs} read={read} retry={retry}>
      {({ page: found }) =>
        found === null ? (
          <NotFoundPage />
        ) : (
          <>
            <PageIntro title={found.heading} breadcrumbs={[homeCrumb, { label: found.heading }]}>
              {found.introduction !== '' && (
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{found.introduction}</p>
              )}
            </PageIntro>
            {found.showsStories && page === 1 && !narrowed({ search, programme, year }) && (
              <LatestStories />
            )}
            {found.showsAwards && (
              <Awards page={found} filters={{ search, programme, year, page }} />
            )}
          </>
        )
      }
    </PublicRead>
  );
}
