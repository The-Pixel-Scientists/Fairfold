// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risk register across every application and grant (#198): how many
// risks are open, how many are serious and how many are overdue a review at
// the top, then where the live ones sit on likelihood and impact, then each
// risk, highest rated first, linking to its grant or application.

import { csvDay } from '@pixel-scientists/domain/platform';
import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Stats,
  Tag,
  useListView,
  useLoad,
  useLocation,
  useTenantTimeZone,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { riskBand, riskBands, riskScales, riskStatuses } from '../../contracts/index.ts';
import type { RiskRegister, RiskRow, RiskStatus } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { placeOf, RiskMatrix } from './RiskMatrix.tsx';
import {
  bandTones,
  loadRiskRegister,
  ratingText,
  riskCategoryKeys,
  riskRecordPath,
  statusTones,
  trendText,
  useRiskCategoryWord,
} from './words.ts';

const wrap = 'block min-w-32 max-w-64 wrap-anywhere whitespace-normal';

const orgName = (row: RiskRow) =>
  row.submission.organisation.name === ''
    ? 'Unnamed organisation'
    : row.submission.organisation.name;

const ownerName = (row: RiskRow) =>
  row.owner === null ? 'No owner' : (row.owner.name ?? 'A former member');

const isOverdue = (row: RiskRow, now: string) =>
  row.status !== 'closed' && row.reviewOn !== null && row.reviewOn < now;

function RegisterView({ register }: { register: RiskRegister }) {
  const categoryWord = useRiskCategoryWord();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const now = useTenantToday();
  const live = register.risks.filter((row) => row.status !== 'closed');
  // The grid's occupied cells, most serious first, for the filter the grid's cells set (#317).
  const places = [...new Set(live.map((row) => placeOf(row.likelihood, row.impact)))]
    .map((place) => {
      const [likelihood = 0, impact = 0] = place.split('-').map(Number);
      const count = live.filter(
        (row) => row.likelihood === likelihood && row.impact === impact,
      ).length;
      return { place, likelihood, impact, count };
    })
    .sort((a, b) => b.likelihood * b.impact - a.likelihood * a.impact || b.impact - a.impact);
  const timeZone = useTenantTimeZone();
  const view = useListView({
    list: 'risks',
    noun: { one: 'risk', other: 'risks' },
    fileName: 'risk-register',
    rows: register.risks,
    search: {
      label: 'Risk or organisation',
      text: (row) => `${row.title} ${orgName(row)} ${row.submission.programme.title}`,
    },
    filters: [
      {
        key: 'category',
        label: 'Kind',
        all: 'Every kind',
        options: riskCategoryKeys.map((key) => ({ value: key, label: categoryWord(key) })),
        matches: (row, value) => row.category === value,
      },
      {
        key: 'band',
        label: 'Rating',
        all: 'Every rating',
        options: (Object.keys(riskBands) as (keyof typeof riskBands)[]).map((band) => ({
          value: band,
          label: riskBands[band],
        })),
        matches: (row, value) => riskBand(row.rating) === value,
      },
      {
        key: 'place',
        label: 'Likelihood and impact',
        all: 'Anywhere on the grid',
        options: places.map(({ place, likelihood, impact, count }) => ({
          value: place,
          label: `${riskScales.likelihood[likelihood - 1] ?? ''}, ${(riskScales.impact[impact - 1] ?? '').toLowerCase()} (${String(count)})`,
        })),
        matches: (row, value) =>
          row.status !== 'closed' && placeOf(row.likelihood, row.impact) === value,
      },
      {
        key: 'status',
        label: 'Status',
        all: 'Any status',
        options: (Object.keys(riskStatuses) as RiskStatus[]).map((status) => ({
          value: status,
          label: riskStatuses[status],
        })),
        matches: (row, value) => row.status === value,
      },
      {
        key: 'review',
        label: 'Review',
        all: 'Any review date',
        options: [{ value: 'overdue', label: 'Review overdue' }],
        matches: (row) => isOverdue(row, now),
      },
    ],
    sorts: {
      rating: (row) => row.rating,
      organisation: orgName,
      review: (row) => row.reviewOn ?? '9999-12-31',
    },
    csv: [
      { header: 'Risk', value: (row) => row.title },
      { header: 'Kind', value: (row) => categoryWord(row.category) },
      { header: 'Organisation', value: orgName },
      { header: 'Programme', value: (row) => row.submission.programme.title },
      { header: 'Round', value: (row) => row.submission.round.title },
      { header: 'Likelihood', value: (row) => row.likelihood },
      { header: 'Impact', value: (row) => row.impact },
      { header: 'Rating', value: (row) => row.rating },
      { header: 'Band', value: (row) => riskBands[riskBand(row.rating)] },
      { header: 'Status', value: (row) => riskStatuses[row.status] },
      { header: 'Owner', value: ownerName },
      { header: 'Next review', value: (row) => row.reviewOn ?? '' },
      { header: 'Last reviewed', value: (row) => csvDay(row.reviewedAt, timeZone) },
    ],
  });

  const columns: readonly Column<RiskRow>[] = [
    {
      key: 'risk',
      header: 'Risk',
      rowHeader: true,
      cell: (row) => (
        <span className={wrap}>
          <span className="block text-xs font-medium tracking-wide text-muted uppercase">
            {categoryWord(row.category)}
          </span>
          {row.title}
        </span>
      ),
    },
    {
      key: 'organisation',
      header: 'On',
      sortable: true,
      cell: (row) => (
        <span className={wrap}>
          <Link to={riskRecordPath(row)}>{orgName(row)}</Link>
          <span className="block text-sm text-muted">
            {row.submission.programme.title}, {row.submission.round.title}
          </span>
        </span>
      ),
    },
    {
      key: 'rating',
      header: 'Rating',
      sortable: true,
      cell: (row) => {
        const trend = trendText(row.rating, row.previousRating);
        return (
          <span className="flex flex-col items-start gap-1">
            <Tag tone={bandTones[riskBand(row.rating)]}>{ratingText(row.rating)}</Tag>
            {trend !== null && <span className="text-xs text-muted">{trend}</span>}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => <Tag tone={statusTones[row.status]}>{riskStatuses[row.status]}</Tag>,
    },
    { key: 'owner', header: 'Owner', cell: ownerName },
    {
      key: 'review',
      header: 'Next review',
      sortable: true,
      cell: (row) =>
        row.reviewOn === null ? (
          'Not set'
        ) : (
          <span className={isOverdue(row, now) ? 'font-medium text-danger' : undefined}>
            {formatDate(row.reviewOn)}
            {isOverdue(row, now) && <span className="block text-xs">Overdue</span>}
          </span>
        ),
    },
  ];

  if (register.risks.length === 0) {
    return (
      <EmptyState title="No risks are recorded yet" headingLevel="h2">
        <p>
          Record a risk from the Risks panel on any application or grant. Each one shows here,
          highest rated first, so the team can see what needs attention across every programme.
        </p>
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Stats
        label="The risk register at a glance"
        items={[
          {
            label: 'Open',
            value: String(register.totals.open),
            detail: `${String(register.totals.managed)} more being managed`,
          },
          {
            label: 'High or severe',
            value: String(register.totals.serious),
            detail: 'Open, rated 10 or more',
          },
          {
            label: 'Review overdue',
            value: String(register.totals.overdue),
            detail: 'Past the date set to look again',
          },
          {
            label: 'Closed',
            value: String(register.totals.closed),
            detail: 'Kept with their history',
          },
        ]}
      />
      {live.length > 0 && (
        <RiskMatrix
          risks={live}
          hrefFor={(place) => `${location.pathname}?place=${place}`}
          current={params.get('place') ?? undefined}
        />
      )}
      {view.toolbar}
      {view.rows.length === 0 ? (
        <EmptyState title="No risks match" headingLevel="h2">
          <p>Try other words, or clear the search and filters.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Risks across every application and grant"
          captionHidden
          columns={columns}
          rows={view.rows}
          rowKey={(row) => row.id}
          sort={view.sort}
          onSortChange={view.onSortChange}
        />
      )}
      {view.pager}
    </div>
  );
}

const everything = { status: 'all' } as const;

function Register() {
  const { state, retry } = useLoad(loadRiskRegister, everything);
  return (
    <>
      <PageHeader
        title="Risks"
        description="Every risk recorded on an application or grant. A risk's rating is its likelihood times its impact, each scored from 1 to 5: 15 or more is severe, 10 to 14 high, 5 to 9 medium."
      />
      <WhenLoaded state={state} label="Loading the risk register" retry={retry}>
        {(register) => <RegisterView register={register} />}
      </WhenLoaded>
    </>
  );
}

/** The funder's risk register across every application and grant. */
export default function RiskRegisterPage() {
  return (
    <ReadPage title="Risks">
      <Register />
    </ReadPage>
  );
}
