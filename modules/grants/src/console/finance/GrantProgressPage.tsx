// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How every live grant is doing, on one page: how many need attention and
// why, then each grant with what is late or waiting, how much of it is paid,
// when it ends and what its latest report says. A question chosen from the
// report form shows that one answer beside every grant, and counts them.

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  DataTable,
  EmptyState,
  FormField,
  HorizontalBars,
  Link,
  PageHeader,
  Panel,
  Select,
  Stats,
  Tag,
  buttonClassName,
  useListView,
  useLoad,
  useLocation,
  useNavigate,
  WhenLoaded,
  useCan,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo } from 'react';

import { grantCheckKeys, grantChecks, ratings, ratingWords } from '../../contracts/index.ts';
import type { GrantProgress, GrantProgressRow } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { submissionPath } from '../submissions/paths.ts';
import { formatDay } from '../submissions/words.tsx';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { RatingTag } from '../ratings/RatingTag.tsx';
import { useCaseOfficerWord } from '../wording.ts';
import { percent } from './dashboards.ts';
import { pounds } from './drafts.ts';
import { grantPath, GRANT_PROGRESS_PATH, GRANTS_PATH } from './paths.ts';
import {
  answerOrder,
  answerText,
  lateReportWords,
  loadProgress,
  needsOf,
  tallyOf,
} from './progress.ts';

const wrap = 'block min-w-32 max-w-44 whitespace-normal wrap-anywhere';
const narrow = 'block min-w-32 max-w-44 whitespace-normal wrap-anywhere';
const lateWords = 'mt-0.5 block max-w-56 text-sm whitespace-normal wrap-anywhere';

/** Whether the grants themselves open for this person, or only their figures show. */
const useOpensGrants = () => useCan('grants.applications.read');

const nameOf = (row: GrantProgressRow) =>
  row.organisation.name === '' ? 'Unnamed organisation' : row.organisation.name;

const officerOf = (row: GrantProgressRow) =>
  row.officer === null ? '' : (row.officer.name ?? 'Unnamed member');

/** One option for each different value of the rows, by name. */
function optionsOf(
  rows: readonly GrantProgressRow[],
  pick: (row: GrantProgressRow) => { value: string; label: string } | null,
) {
  const options = new Map<string, string>();
  for (const row of rows) {
    const option = pick(row);
    if (option !== null) options.set(option.value, option.label);
  }
  return [...options]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The address of the page with only this check's grants, keeping the question chosen. */
function checkSearch(search: string, check: string): string {
  const next = new URLSearchParams(search);
  next.set('check', check);
  next.delete('page');
  return `${GRANT_PROGRESS_PATH}?${next.toString()}`;
}

function Needs({ grants }: { grants: readonly GrantProgressRow[] }) {
  const { search } = useLocation();
  const rows = grantCheckKeys.map((key) => ({
    key,
    count: grants.filter((row) => row.checks[key] > 0).length,
  }));
  return (
    <Panel title="What needs attention">
      <HorizontalBars
        series={[{ name: 'Grants', fill: 'fill-accent' }]}
        max={Math.max(1, ...rows.map(({ count }) => count))}
        rows={rows.map(({ key, count }) => ({
          key,
          label:
            count === 0 ? (
              grantChecks[key]
            ) : (
              <Link to={checkSearch(search, key)}>{grantChecks[key]}</Link>
            ),
          values: [{ value: count, text: formatNumber(count) }],
        }))}
      />
      <p className="text-sm text-muted">
        Grants with at least one, out of {formatNumber(grants.length)}. A grant can be in more than
        one line.
      </p>
    </Panel>
  );
}

function Reported({ progress, question }: { progress: GrantProgress; question: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { grants, questions } = progress;
  const tally = question === '' ? null : tallyOf(grants);
  const answered = grants.filter((row) => (row.latestReport?.answer ?? null) !== null).length;
  const sent = grants.filter((row) => row.latestReport !== null).length;
  return (
    <Panel title="What grantees last reported">
      <FormField
        id="progress-question"
        label="Show the answer to"
        hint="From each grant's latest report, once it is sent. Choices, numbers, amounts and dates can be shown."
      >
        <Select
          value={question}
          onChange={(event) => {
            const next = new URLSearchParams(location.search);
            const chosen = event.currentTarget.value;
            if (chosen === '') next.delete('question');
            else next.set('question', chosen);
            // The report's column and the answer's take each other's place.
            if (['answer', 'report'].includes(next.get('sort') ?? '')) {
              next.delete('sort');
              next.delete('dir');
            }
            const text = next.toString();
            navigate(`${GRANT_PROGRESS_PATH}${text === '' ? '' : `?${text}`}`, { replace: true });
          }}
        >
          <option value="">No question</option>
          {questions.map((each) => (
            <option key={each} value={each}>
              {each}
            </option>
          ))}
        </Select>
      </FormField>
      {tally !== null && (
        <HorizontalBars
          series={[{ name: 'Grants', fill: 'fill-accent' }]}
          max={Math.max(1, ...tally.map(({ grants: count }) => count))}
          rows={tally.map(({ answer, grants: count }) => ({
            key: answer,
            label: answer,
            values: [{ value: count, text: formatNumber(count) }],
          }))}
        />
      )}
      <p className="text-sm text-muted">
        {question === ''
          ? `${formatNumber(sent)} of ${formatNumber(grants.length)} grants have sent a report.`
          : `${formatNumber(answered)} of ${formatNumber(grants.length)} grants have answered this.`}
      </p>
    </Panel>
  );
}

function useColumns(question: string, today: string): readonly Column<GrantProgressRow>[] {
  const officer = useCaseOfficerWord();
  const opens = useOpensGrants();
  return useMemo(
    () => [
      {
        key: 'grantee',
        header: 'Grantee',
        rowHeader: true,
        sortable: true,
        cell: (row) => (
          <span className={wrap}>
            {opens ? <Link to={grantPath(row.id)}>{nameOf(row)}</Link> : nameOf(row)}
            <span className="block text-sm text-muted">
              {row.programme.title}, {row.round.title}
            </span>
          </span>
        ),
      },
      {
        key: 'rating',
        header: 'Rating',
        sortable: true,
        cell: ({ rating }) => (
          <span className="block max-w-44 min-w-28 whitespace-normal wrap-anywhere">
            <RatingTag rating={rating.rating} byHand={rating.byHand} />
            {rating.reasons.length > 0 && rating.rating !== 'green' && (
              <span className="mt-0.5 block text-sm text-muted">
                {rating.reasons.map((reason) => (
                  <span key={reason} className="block">
                    {reason}
                  </span>
                ))}
              </span>
            )}
          </span>
        ),
      },
      {
        key: 'needs',
        header: 'Needs attention',
        sortable: true,
        cell: (row) => {
          const needs = needsOf(row.checks);
          return needs.length === 0 ? (
            <span className="text-muted">Nothing</span>
          ) : (
            <ul role="list" className="flex min-w-32 flex-col items-start gap-1">
              {needs.map(({ key, text }) => (
                <li key={key}>
                  <Tag>{text}</Tag>
                  {key === 'reports_late' &&
                    row.lateReport !== null &&
                    (opens ? (
                      <Link to={`${submissionPath(row.id)}#reports`} className={lateWords}>
                        {lateReportWords(row.lateReport, today)}{' '}
                        <span className="sr-only">{nameOf(row)}</span>
                      </Link>
                    ) : (
                      <span className={lateWords}>{lateReportWords(row.lateReport, today)}</span>
                    ))}
                </li>
              ))}
            </ul>
          );
        },
      },
      // The answer brings its own date, so the report's column gives way to it.
      question === ''
        ? {
            key: 'report',
            header: 'Latest report',
            sortable: true,
            cell: (row) =>
              row.latestReport === null ? (
                <span className={`${narrow} text-muted`}>
                  {row.sentBack === null ? (
                    'None sent yet'
                  ) : (
                    <>
                      Sent back on {formatDay(row.sentBack.at)}
                      <span className="block text-sm">{row.sentBack.title}</span>
                    </>
                  )}
                </span>
              ) : (
                <span className={narrow}>
                  {formatDay(row.latestReport.sentAt)}
                  <span className="block text-sm text-muted">{row.latestReport.title}</span>
                </span>
              ),
          }
        : {
            key: 'answer',
            header: 'Latest answer',
            sortable: true,
            cell: (row) => {
              if (row.latestReport === null) {
                return (
                  <span className="text-muted">
                    {row.sentBack === null ? 'No report yet' : 'Sent back'}
                  </span>
                );
              }
              const text = answerText(row.latestReport.answer);
              return (
                <span className={narrow}>
                  {text === '' ? (
                    <span className="text-muted">
                      {row.latestReport.asked ? 'Not answered' : 'Not asked'}
                    </span>
                  ) : (
                    text
                  )}
                  <span className="block text-sm text-muted">
                    {formatDay(row.latestReport.sentAt)}
                  </span>
                </span>
              );
            },
          },
      {
        key: 'paid',
        header: 'Paid',
        sortable: true,
        align: 'end',
        cell: (row) => (
          <span className="block whitespace-nowrap">
            {percent(row.paidMinor, row.awardMinor)}
            <span className="block text-sm text-muted">
              of {pounds(row.awardMinor, row.currency)}
            </span>
          </span>
        ),
      },
      {
        key: 'ends',
        header: 'Ends',
        sortable: true,
        cell: (row) =>
          row.endsOn === null ? (
            <span className="text-muted">Not recorded</span>
          ) : (
            formatDate(row.endsOn)
          ),
      },
      {
        key: 'officer',
        header: officer,
        sortable: true,
        cell: (row) =>
          officerOf(row) === '' ? (
            <span className="text-muted">Nobody yet</span>
          ) : (
            <span className="block min-w-20 max-w-24 whitespace-normal wrap-anywhere">
              {officerOf(row)}
            </span>
          ),
      },
    ],
    [officer, opens, question, today],
  );
}

function ProgressView({ progress, question }: { progress: GrantProgress; question: string }) {
  const tenantDay = useTenantDay();
  const { grants } = progress;
  const officer = useCaseOfficerWord();
  const columns = useColumns(question, progress.today);
  const needing = grants.filter((row) => needsOf(row.checks).length > 0).length;
  const view = useListView({
    list: 'grant_progress',
    noun: { one: 'grant', other: 'grants' },
    fileName: 'grant-progress',
    rows: grants,
    search: {
      label: 'Grantee',
      text: (row) => `${nameOf(row)} ${row.programme.title} ${row.round.title}`,
    },
    filters: [
      {
        key: 'check',
        label: 'Needs attention',
        all: 'Every live grant',
        options: [
          { value: 'any', label: 'For anything' },
          ...grantCheckKeys.map((key) => ({ value: key, label: grantChecks[key] })),
          { value: 'none', label: 'For nothing' },
        ],
        matches: (row, value) => {
          const needs = needsOf(row.checks);
          if (value === 'any') return needs.length > 0;
          if (value === 'none') return needs.length === 0;
          return needs.some(({ key }) => key === value);
        },
      },
      {
        key: 'rating',
        label: 'Rating',
        all: 'Any rating',
        options: [
          ...ratings.map((value) => ({ value, label: ratingWords[value].name })),
          { value: 'none', label: 'Not rated' },
        ],
        matches: ({ rating }, value) => (rating.rating ?? 'none') === value,
      },
      {
        key: 'programme',
        label: 'Programme',
        all: 'Every programme',
        options: optionsOf(grants, ({ programme }) => ({
          value: programme.id,
          label: programme.title,
        })),
        matches: (row, value) => row.programme.id === value,
      },
      {
        key: 'officer',
        label: officer,
        all: 'Anyone',
        options: [
          ...optionsOf(grants, (row) =>
            row.officer === null
              ? null
              : { value: row.officer.membershipId, label: officerOf(row) },
          ),
          ...(grants.some((row) => row.officer === null)
            ? [{ value: 'nobody', label: 'Nobody yet' }]
            : []),
        ],
        matches: (row, value) => (row.officer?.membershipId ?? 'nobody') === value,
      },
    ],
    sorts: {
      grantee: nameOf,
      rating: ({ rating: { rating } }) =>
        rating === null ? ratings.length : ratings.indexOf(rating),
      // The most first, which is what somebody sorting by it wants.
      needs: (row) => -needsOf(row.checks).length,
      ...(question !== '' && {
        answer: (row: GrantProgressRow) => answerOrder(row.latestReport?.answer ?? null),
      }),
      report: (row) => row.latestReport?.sentAt ?? '',
      paid: (row) => (row.awardMinor === 0 ? 0 : row.paidMinor / row.awardMinor),
      ends: (row) => row.endsOn ?? '9999-12-31',
      officer: officerOf,
    },
    csv: [
      { header: 'Grant id', value: (row) => row.id },
      { header: 'Grantee', value: nameOf },
      { header: 'Programme', value: (row) => row.programme.title },
      { header: 'Round', value: (row) => row.round.title },
      {
        header: 'Rating',
        value: ({ rating: { rating } }) =>
          rating === null ? 'Not rated' : ratingWords[rating].name,
      },
      // The screen says "set by hand" beside such a rating.
      { header: 'Rating set by hand', value: ({ rating }) => (rating.byHand ? 'Yes' : '') },
      { header: 'Reasons for the rating', value: ({ rating }) => rating.reasons.join('; ') },
      ...grantCheckKeys.map((key) => ({
        header: grantChecks[key],
        value: (row: GrantProgressRow) => row.checks[key],
      })),
      { header: 'Longest late report', value: (row) => row.lateReport?.title ?? '' },
      { header: 'Longest late report due', value: (row) => row.lateReport?.dueOn ?? '' },
      { header: 'Reminders sent about it', value: (row) => row.lateReport?.reminders ?? '' },
      { header: 'Report sent back', value: (row) => row.sentBack?.title ?? '' },
      {
        header: 'Sent back on',
        value: (row) => (row.sentBack === null ? '' : tenantDay(row.sentBack.at)),
      },
      { header: 'Latest report', value: (row) => row.latestReport?.title ?? '' },
      {
        header: 'Latest report sent',
        value: (row) => (row.latestReport === null ? '' : tenantDay(row.latestReport.sentAt)),
      },
      ...(question === ''
        ? []
        : [
            {
              header: question,
              value: (row: GrantProgressRow) => answerText(row.latestReport?.answer ?? null),
            },
          ]),
      { header: 'Awarded', value: (row) => pounds(row.awardMinor, row.currency) },
      { header: 'Paid', value: (row) => pounds(row.paidMinor, row.currency) },
      { header: 'Starts', value: (row) => row.startsOn ?? '' },
      { header: 'Ends', value: (row) => row.endsOn ?? '' },
      { header: officer, value: officerOf },
    ],
  });

  if (grants.length === 0) {
    return (
      <EmptyState title="No grants are live" headingLevel="h2">
        <p>
          A grant shows here once its decision is sent and any agreement is accepted, until it is
          closed.
        </p>
      </EmptyState>
    );
  }
  const late = grants.filter(({ checks }) => checks.reports_late + checks.payments_late > 0).length;
  return (
    <div className="flex flex-col gap-6">
      <Stats
        label="Live grants at a glance"
        items={[
          { label: 'Live grants', value: formatNumber(grants.length) },
          {
            label: 'Need attention',
            value: formatNumber(needing),
            detail: `${percent(needing, grants.length)} of live grants`,
          },
          {
            label: 'Something late',
            value: formatNumber(late),
            detail: 'A report or a payment',
          },
          {
            label: 'Nothing outstanding',
            value: formatNumber(grants.length - needing),
            detail: 'Up to date today',
          },
        ]}
      />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Needs grants={grants} />
        <Reported progress={progress} question={question} />
      </div>
      {view.toolbar}
      {view.rows.length === 0 ? (
        <EmptyState title="No grants match" headingLevel="h2">
          <p>Try other words, or clear the search and filters.</p>
        </EmptyState>
      ) : (
        <>
          <p className="max-w-prose text-sm text-muted">
            The rating follows the limits your organisation set. Needs attention lists everything
            late, waiting or high risk, so a grant can be green and still have something to do.
          </p>
          <DataTable
            caption="Live grants"
            captionHidden
            columns={columns}
            rows={view.rows}
            rowKey={(row) => row.id}
            sort={view.sort}
            onSortChange={view.onSortChange}
          />
        </>
      )}
      {view.pager}
    </div>
  );
}

function Progress() {
  const { search } = useLocation();
  const question = new URLSearchParams(search).get('question') ?? '';
  const { state, retry } = useLoad(loadProgress, question);
  const opens = useOpensGrants();
  return (
    <>
      <PageHeader
        title="How grants are doing"
        description="Every live grant on one page: what is late, what is waiting for your organisation, and what each grantee last reported."
        actions={
          opens && (
            <Link to={GRANTS_PATH} className={buttonClassName()}>
              Every grant and its amounts
            </Link>
          )
        }
      />
      <WhenLoaded state={state} label="Loading how grants are doing" retry={retry}>
        {(loaded) => <ProgressView {...loaded} />}
      </WhenLoaded>
    </>
  );
}

/** How every live grant is doing, for anyone who may see the figures. Only those who read submissions get links into them. */
export default function GrantProgressPage() {
  return (
    <ReadPage title="How grants are doing" what="grants" permission="grants.progress.read">
      <Progress />
    </ReadPage>
  );
}
