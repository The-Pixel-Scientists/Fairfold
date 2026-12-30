// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  Link,
  PageHeader,
  Stats,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column, StatItem } from '@pixel-scientists/ui';
import { useCallback, useId } from 'react';
import type { ReactNode } from 'react';

import { Gate } from './Gate.tsx';
import { loadOverview, VISITS_AHEAD, type Overview } from './loaders.ts';
import {
  applicationPath,
  CHECKS_PATH,
  MATCHES_PATH,
  SHARED_DETAILS_PATH,
  VISIT_CALENDAR_PATH,
  visitPath,
} from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { formatDay, visitTypeWords } from './words.ts';

type Visit = NonNullable<Overview['upcoming']>[number];
type Check = NonNullable<Overview['checks']>['checks'][number];

/** How many rows each panel shows before it points to the full list. */
const SHOWN = 5;

const DAY = 86_400_000;
const daysFrom = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

function Section({
  title,
  more,
  children,
}: {
  title: string;
  more?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="text-lg font-semibold tracking-tight text-ink">
          {title}
        </h2>
        {more}
      </div>
      {children}
    </section>
  );
}

const organisationColumn: Column<Visit> = {
  key: 'organisation',
  header: 'Organisation',
  rowHeader: true,
  cell: (visit) => <Link to={visitPath(visit.id)}>{visit.organisationName}</Link>,
};

const typeColumn: Column<Visit> = {
  key: 'type',
  header: 'How',
  cell: (visit) => visitTypeWords[visit.type],
};

const upcomingColumns = (today: string): readonly Column<Visit>[] => [
  organisationColumn,
  {
    key: 'date',
    header: 'Date',
    cell: (visit) => {
      const days = daysFrom(today, visit.visitedOn);
      return (
        <span className="flex flex-wrap items-baseline gap-2">
          {formatDay(visit.visitedOn)}
          <Tag tone="info">
            {days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${String(days)} days`}
          </Tag>
        </span>
      );
    },
  },
  typeColumn,
];

const unwrittenColumns: readonly Column<Visit>[] = [
  organisationColumn,
  { key: 'date', header: 'Planned for', cell: (visit) => formatDay(visit.visitedOn) },
  typeColumn,
];

const checkColumns: readonly Column<Check>[] = [
  {
    key: 'organisation',
    header: 'Organisation',
    rowHeader: true,
    cell: (check) => (
      <Link to={applicationPath(check.applicationId)}>{check.organisationName}</Link>
    ),
  },
  { key: 'checklist', header: 'Check', cell: (check) => check.checklistName },
  {
    key: 'expires',
    header: 'Runs out',
    cell: (check) => (check.expiresOn === null ? '' : formatDay(check.expiresOn)),
  },
];

function figures(overview: Overview): StatItem[] {
  const items: StatItem[] = [];
  if (overview.matches !== null) {
    const { open, more } = overview.matches;
    items.push({
      label: 'Possible matches to review',
      value: `${String(open)}${more ? '+' : ''}`,
      detail: open === 0 ? 'Nothing waiting' : <Link to={MATCHES_PATH}>Review them</Link>,
    });
  }
  if (overview.checks !== null) {
    const { counts } = overview.checks;
    items.push(
      {
        label: 'Checks in progress',
        value: counts.in_progress,
        detail: <Link to={CHECKS_PATH}>All checks</Link>,
      },
      {
        label: 'Checks running out',
        value: counts.expiring + counts.expired,
        detail:
          counts.expired === 0 ? 'None has run out' : `${String(counts.expired)} already run out`,
      },
    );
  }
  // Only worth a figure when there is one: most funders never have a pair.
  if (overview.shared !== null && overview.shared.open > 0) {
    const { open, more } = overview.shared;
    items.push({
      label: 'Payees sharing bank details',
      value: `${String(open)}${more ? '+' : ''}`,
      detail: <Link to={SHARED_DETAILS_PATH}>Look into them</Link>,
    });
  }
  if (overview.upcoming !== null) {
    const next = overview.upcoming[0];
    items.push({
      label: 'Next visit',
      value: next === undefined ? 'None booked' : formatDay(next.visitedOn),
      detail:
        next === undefined ? `In the next ${String(VISITS_AHEAD)} days` : next.organisationName,
    });
  }
  return items;
}

function Waiting({ overview }: { overview: Overview }) {
  const { upcoming, unwritten, checks } = overview;
  const items = figures(overview);
  return (
    <>
      {items.length === 0 ? (
        <p className="text-body text-ink">
          Set up checklists and the rules for rating risk from the links above.
        </p>
      ) : (
        <Stats label="Due diligence at a glance" items={items} />
      )}
      {unwritten !== null && unwritten.length > 0 && (
        <Section title="Visits to write up">
          <p className="text-body text-ink">
            These visits were booked for a day that has passed. Record what you found, or change the
            date if the visit moved.
          </p>
          <DataTable
            caption="Visits to write up, one row for each visit"
            captionHidden
            columns={unwrittenColumns}
            rows={unwritten.slice(0, SHOWN)}
            rowKey={(visit) => visit.id}
          />
        </Section>
      )}
      {upcoming !== null && (
        <Section title="Next visits" more={<Link to={VISIT_CALENDAR_PATH}>Visit calendar</Link>}>
          {upcoming.length === 0 ? (
            <p className="text-body text-muted">
              No visit is booked in the next {String(VISITS_AHEAD)} days.
            </p>
          ) : (
            <DataTable
              caption="Next visits, one row for each visit"
              captionHidden
              columns={upcomingColumns(overview.today)}
              rows={upcoming.slice(0, SHOWN)}
              rowKey={(visit) => visit.id}
            />
          )}
        </Section>
      )}
      {checks !== null && checks.checks.length > 0 && (
        <Section title="Checks running out soon" more={<Link to={CHECKS_PATH}>All checks</Link>}>
          <DataTable
            caption="Checks running out soon, one row for each check"
            captionHidden
            columns={checkColumns}
            rows={checks.checks.slice(0, SHOWN)}
            rowKey={(check) => `${check.applicationId}:${check.checklistId}`}
          />
        </Section>
      )}
    </>
  );
}

function Landing() {
  const screening = useCan('assure.screening.read');
  const checks = useCan('assure.checklists.complete');
  const visits = useCan('assure.visits.manage');
  const duplicates = useCan('assure.duplicates.review');
  const today = useTenantToday();
  const { state, retry } = useLoad(
    useCallback(
      () => loadOverview({ screening, checks, visits, duplicates }, today),
      [screening, checks, visits, duplicates, today],
    ),
  );
  return (
    <>
      <PageHeader
        title="Due diligence"
        description="What is waiting across screening, checks and visits."
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading what is waiting" retry={retry}>
        {(overview) => <Waiting overview={overview} />}
      </WhenLoaded>
    </>
  );
}

/** Due diligence's landing page (#243): what waits across screening, checks and visits. */
export default function OverviewPage() {
  return (
    <Gate
      permission={['assure.screening.read', 'assure.checklists.complete', 'assure.visits.manage']}
    >
      <Landing />
    </Gate>
  );
}
