// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The monitoring visit calendar (issue 186): a month at a time, each visit
// on its day, planned ones marked, with the planned visits still to come
// listed under it. A visit opens its own record.

import {
  Button,
  buttonClassName,
  Link,
  PageHeader,
  Panel,
  Tag,
  WhenLoaded,
  useAnnounceResult,
  useLoad,
  useTenantDay,
} from '@pixel-scientists/ui';
import { useState } from 'react';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import type { Visit } from '../../contracts/index.ts';
import { Gate } from '../Gate.tsx';
import { loadVisits } from '../loaders.ts';
import { NEW_VISIT_PATH, visitPath } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import { formatDay, visitTypeWords } from '../words.ts';

interface Summary {
  id: string;
  organisationName: string;
  visitedOn: string;
  planned: boolean;
  type: Visit['type'];
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTH_NAMES = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const two = (n: number) => String(n).padStart(2, '0');
const dayOf = (year: number, month: number, day: number) =>
  `${String(year)}-${two(month + 1)}-${two(day)}`;

/** Every visit in the month, reading page after page. */
async function monthVisits(key: string): Promise<Summary[]> {
  const [year = 0, month = 0] = key.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const from = `${key}-01`;
  const to = `${key}-${two(last)}`;
  const visits: Summary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const result = await loadVisits({ from, to, ...(cursor === undefined ? {} : { cursor }) });
    visits.push(...result.visits);
    if (result.nextCursor === null) break;
    cursor = result.nextCursor;
  }
  return visits;
}

const countOf = (visits: readonly Summary[]) =>
  visits.length === 0
    ? 'No visits this month.'
    : `${String(visits.length)} ${visits.length === 1 ? 'visit' : 'visits'} this month, ${String(visits.filter(({ planned }) => planned).length)} planned.`;

function Month({
  year,
  month,
  visits,
}: {
  year: number;
  month: number;
  visits: readonly Summary[];
}) {
  const tenantDay = useTenantDay();
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, index) => index + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, week) =>
    cells.slice(week * 7, week * 7 + 7),
  );
  // Today where the organisation is, not in UTC.
  const today = tenantDay(new Date());
  const on = (day: number) =>
    visits.filter(({ visitedOn }) => visitedOn === dayOf(year, month, day));

  return (
    <div
      role="region"
      aria-label={`Visits in ${MONTH_NAMES.format(first)}`}
      tabIndex={0}
      className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <table className="w-full min-w-[42rem] table-fixed border-collapse text-sm">
        <caption className="sr-only">{`Visits in ${MONTH_NAMES.format(first)}`}</caption>
        <thead>
          <tr>
            {WEEKDAYS.map((name) => (
              <th key={name} scope="col" className="p-2 text-left font-medium text-muted">
                <abbr title={name} className="no-underline">
                  {name.slice(0, 3)}
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, index) => (
            <tr key={index}>
              {week.map((day, at) =>
                day === null ? (
                  <td key={`blank-${String(at)}`} className="border border-divider bg-sunken" />
                ) : (
                  <td
                    key={day}
                    className="h-24 border border-divider p-2 align-top"
                    aria-current={dayOf(year, month, day) === today ? 'date' : undefined}
                  >
                    <span
                      className={
                        dayOf(year, month, day) === today ? 'font-semibold text-ink' : 'text-muted'
                      }
                    >
                      {day}
                    </span>
                    <ul className="mt-1 flex flex-col gap-1">
                      {on(day).map((visit) => (
                        <li key={visit.id}>
                          <Link to={visitPath(visit.id)} className="block leading-snug">
                            {visit.organisationName}
                            <span className="sr-only">{`, ${visitTypeWords[visit.type].toLowerCase()}`}</span>
                          </Link>
                          {visit.planned && <Tag tone="info">Planned</Tag>}
                        </li>
                      ))}
                    </ul>
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Calendar() {
  // The month it is where the organisation is: in UTC a new month starts an hour late all summer.
  const tenantDay = useTenantDay();
  const [shown, setShown] = useState(() => {
    const [year = 0, month = 1] = tenantDay(new Date()).split('-').map(Number);
    return { year, month: month - 1 };
  });
  const key = `${String(shown.year)}-${two(shown.month + 1)}`;
  const { state, retry } = useLoad(monthVisits, key);
  const move = (by: number) => {
    const next = new Date(Date.UTC(shown.year, shown.month + by, 1));
    setShown({ year: next.getUTCFullYear(), month: next.getUTCMonth() });
  };
  const title = MONTH_NAMES.format(new Date(Date.UTC(shown.year, shown.month, 1)));
  const visits = state.status === 'ready' ? state.value : null;
  useAnnounceResult(visits, visits && `${title}. ${countOf(visits)}`);

  return (
    <Panel
      title={title}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => {
              move(-1);
            }}
          >
            Previous month
          </Button>
          <Button
            onClick={() => {
              move(1);
            }}
          >
            Next month
          </Button>
        </div>
      }
    >
      <WhenLoaded state={state} label="Loading the visits" retry={retry}>
        {(visits) => (
          <div className="flex flex-col gap-4">
            <p className="text-body text-ink">{countOf(visits)}</p>
            <Month year={shown.year} month={shown.month} visits={visits} />
            {visits.some(({ planned }) => planned) && (
              <section className="flex flex-col gap-2">
                <h3 className="font-semibold text-ink">Planned this month</h3>
                <ul className="flex flex-col gap-1">
                  {[...visits]
                    .filter(({ planned }) => planned)
                    .sort((a, b) => a.visitedOn.localeCompare(b.visitedOn))
                    .map((visit) => (
                      <li key={visit.id}>
                        {formatDay(visit.visitedOn)}:{' '}
                        <Link to={visitPath(visit.id)}>{visit.organisationName}</Link>,{' '}
                        {visitTypeWords[visit.type].toLowerCase()}
                      </li>
                    ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </WhenLoaded>
    </Panel>
  );
}

/** Monitoring visits by month. */
export default function CalendarPage() {
  return (
    <Gate permission="assure.visits.manage">
      <PageHeader
        title="Visit calendar"
        description="Monitoring visits by month, planned and made. Plan a visit by recording it and ticking planned."
        actions={
          <Link to={NEW_VISIT_PATH} className={buttonClassName()}>
            Plan or record a visit
          </Link>
        }
      >
        <SectionNav />
      </PageHeader>
      <Calendar />
    </Gate>
  );
}
