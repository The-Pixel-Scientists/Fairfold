// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AddToCalendar,
  Button,
  EmptyState,
  Link,
  PageHeader,
  Tag,
  WhenLoaded,
  asProblem,
  buttonClassName,
  useLoad,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { PageCalendarEntry } from '@pixel-scientists/ui';
import { todayIn } from '@pixel-scientists/domain/platform';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import { Gate } from '../Gate.tsx';
import { loadVisits } from '../loaders.ts';
import { NEW_VISIT_PATH, organisationLookupsPath, visitPath } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import { formatDay, untilWords, visitTypeWords } from '../words.ts';

type Page = Awaited<ReturnType<typeof loadVisits>>;
type Summary = Page['visits'][number];

const first = () => loadVisits({});

function Section({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-lg font-semibold tracking-tight text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

const calendarEntry = (visit: Summary): PageCalendarEntry => ({
  id: `visit-${visit.id}`,
  title: `Monitoring visit: ${visit.organisationName}`,
  when: { startsOn: visit.visitedOn },
  to: visitPath(visit.id),
});

/** How far off a booked visit is, or that its day has passed without it being marked as made. */
function Until({ on }: { on: string }) {
  const today = todayIn(useTenantTimeZone());
  return (
    <span className="flex flex-wrap items-baseline gap-2">
      <Tag tone="info">Planned</Tag>
      <span className="text-muted">{untilWords(today, on)}</span>
    </span>
  );
}

/** Stacked items rather than a table, so the list reads in one column at any width. */
function Items({
  visits,
  aside,
}: {
  visits: readonly Summary[];
  aside: (visit: Summary) => ReactNode;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {visits.map((visit) => (
        <li
          key={visit.id}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-divider p-3"
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            <Link to={visitPath(visit.id)} className="font-medium break-words">
              {`${visit.organisationName}, ${formatDay(visit.visitedOn)}`}
            </Link>
            <p className="text-sm text-muted">
              {`${visitTypeWords[visit.type]}. `}
              <Link to={organisationLookupsPath(visit.organisationId)}>
                Registry details <span className="sr-only">for {visit.organisationName}</span>
              </Link>
            </p>
          </div>
          <span className="text-muted">{aside(visit)}</span>
        </li>
      ))}
    </ul>
  );
}

function List({ first: page }: { first: Page }) {
  const [visits, setVisits] = useState(page.visits);
  const [cursor, setCursor] = useState(page.nextCursor);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const today = todayIn(useTenantTimeZone());

  function more() {
    if (cursor === null) return;
    setFailed(null);
    loadVisits({ cursor }).then(
      (next) => {
        setVisits((current) => [...current, ...next.visits]);
        setCursor(next.nextCursor);
        setSaid(`Showing ${String(visits.length + next.visits.length)} visits.`);
      },
      (error: unknown) => {
        setFailed(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      },
    );
  }

  if (visits.length === 0) {
    return (
      <EmptyState
        title="No visits recorded yet"
        action={
          <Link to={NEW_VISIT_PATH} className={buttonClassName('primary')}>
            Record a visit
          </Link>
        }
      >
        <p>Record a monitoring visit to keep its findings, attendees and follow-up together.</p>
      </EmptyState>
    );
  }
  // Booked visits lead, soonest first; the ones made follow, newest first as the list reads.
  const planned = visits.filter((visit) => visit.planned).toReversed();
  const ahead = planned.filter(({ visitedOn }) => visitedOn >= today);
  const made = visits.filter((visit) => !visit.planned);
  return (
    <>
      {planned.length > 0 && (
        <Section title="Coming up">
          <Items visits={planned} aside={(visit) => <Until on={visit.visitedOn} />} />
          <AddToCalendar label="Add these to your calendar" entries={ahead.map(calendarEntry)} />
        </Section>
      )}
      {made.length > 0 && (
        <Section title="Made">
          <Items
            visits={made}
            aside={(visit) =>
              visit.openFollowUps === 0
                ? 'No open follow-ups'
                : `${String(visit.openFollowUps)} open ${visit.openFollowUps === 1 ? 'follow-up' : 'follow-ups'}`
            }
          />
        </Section>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
      {failed !== null && (
        <p role="alert" className="text-danger">
          {failed}
        </p>
      )}
      {cursor !== null && (
        <div>
          <Button onClick={more}>Show more visits</Button>
        </div>
      )}
    </>
  );
}

function Screen() {
  const { state, retry } = useLoad(first);
  return (
    <>
      <PageHeader
        title="Visits"
        description="Monitoring visits: those booked, soonest first, then those made, newest first."
        actions={
          <Link to={NEW_VISIT_PATH} className={buttonClassName('primary')}>
            Record a visit
          </Link>
        }
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading visits" retry={retry}>
        {(page) => <List first={page} />}
      </WhenLoaded>
    </>
  );
}

export default function VisitsPage() {
  return (
    <Gate permission="assure.visits.manage">
      <Screen />
    </Gate>
  );
}
