// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The rota a week at a time, a column for each day with who is on, or the
// same shifts as a list over a longer span. Two views need more than a
// week: places to fill soon, and shifts whose attendance is not recorded.

import { addDays, localAt, todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  EmptyState,
  Link,
  LoadingState,
  PageHeader,
  Tag,
  useCan,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import { formatDay } from '../contracts/index.ts';
import type { RoleSummary, ShiftSummary } from '../contracts/index.ts';
import { aDay, anId, FilterSelect, oneOf, useFilters } from './filters.tsx';
import { loadRoles, pageOfShifts } from './loaders.ts';
import { usePaged } from './paged.ts';
import { PagedTable } from './PagedTable.tsx';
import { Gate, LinkButton } from './Page.tsx';
import { NEW_SHIFT_PATH, shiftPath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { PlacesTaken, shiftColumns } from './tables.tsx';
import { counted } from './words.ts';

const views = {
  '': 'The rota, a week at a time',
  unfilled: 'Places to fill in the next four weeks',
  unrecorded: 'Attendance still to record',
  year: 'Every shift in the next year',
} as const;

type View = keyof typeof views;

const known = { show: oneOf(['unfilled', 'unrecorded', 'year']), role: anId, week: aDay };

/** The Monday of the week a day is in. */
export function mondayOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

const dayName = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

function ShiftCard({ shift, timeZone }: { shift: ShiftSummary; timeZone: string }) {
  const [from, to] = [shift.startsAt, shift.endsAt].map((at) =>
    localAt(timeZone, new Date(at)).slice(11),
  );
  const cancelled = shift.status === 'cancelled';
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-divider bg-surface p-2.5 text-sm">
      <Link to={shiftPath(shift.id)} className="font-semibold">
        <span className="tabular-nums">{`${from ?? ''} to ${to ?? ''}`}</span>
        <span className="block font-medium wrap-anywhere">{shift.role.title}</span>
      </Link>
      {shift.place !== '' && <span className="text-muted wrap-anywhere">{shift.place}</span>}
      {cancelled ? (
        <span>
          <Tag tone="neutral">Cancelled</Tag>
        </span>
      ) : (
        <>
          {shift.people.length > 0 && (
            <ul aria-label="On this shift" className="text-ink">
              {shift.people.map((person) => (
                <li key={person.volunteerId} className="wrap-anywhere">
                  {person.name ?? 'No name on record'}
                </li>
              ))}
            </ul>
          )}
          <PlacesTaken shift={shift} />
        </>
      )}
    </div>
  );
}

function Week({
  monday,
  role,
  onMove,
}: {
  monday: string;
  role: string | undefined;
  onMove: (monday: string) => void;
}) {
  const timeZone = useTenantTimeZone();
  const paged = usePaged(
    pageOfShifts,
    JSON.stringify({
      from: monday,
      to: addDays(monday, 6),
      ...(role === undefined ? {} : { role }),
    }),
  );
  const { status, hasMore, loadingMore, more, moreProblem } = paged;
  // A week is shown whole, so its later pages are read without being asked for.
  useEffect(() => {
    if (status === 'ready' && hasMore && !loadingMore && moreProblem === null) more();
  }, [status, hasMore, loadingMore, moreProblem, more]);
  const thisWeek = mondayOf(todayIn(timeZone));
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const today = todayIn(timeZone);
  return (
    <section aria-label={`Week of ${formatDay(monday)}`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="me-2 text-lg font-semibold tracking-tight text-ink">
          {`Week of ${formatDay(monday)}`}
        </h2>
        <Button
          onClick={() => {
            onMove(addDays(monday, -7));
          }}
        >
          Week before
        </Button>
        {monday !== thisWeek && (
          <Button
            onClick={() => {
              onMove(thisWeek);
            }}
          >
            This week
          </Button>
        )}
        <Button
          onClick={() => {
            onMove(addDays(monday, 7));
          }}
        >
          Week after
        </Button>
        <p role="status" className="text-sm text-muted">
          {status === 'ready' && counted(paged.first?.total ?? 0, 'shift', 'shifts')}
        </p>
      </div>
      {status === 'loading' ? (
        <LoadingState label="Loading the week" className="rounded-lg bg-surface" />
      ) : status === 'failed' ? (
        <EmptyState
          title="We could not load this week"
          action={<Button onClick={paged.retry}>Try again</Button>}
        >
          <p>{paged.message}</p>
        </EmptyState>
      ) : (
        <ol className="grid gap-3 lg:grid-cols-7">
          {days.map((day) => {
            const shifts = paged.items.filter(
              ({ startsAt }) => localAt(timeZone, new Date(startsAt)).slice(0, 10) === day,
            );
            return (
              <li
                key={day}
                className="flex min-w-0 flex-col gap-2 rounded-lg border border-divider bg-sunken p-2"
              >
                <h3
                  className="px-1 text-sm font-semibold text-ink"
                  {...(day === today ? { 'aria-current': 'date' as const } : {})}
                >
                  {dayName(day)}
                  {day === today && <span className="font-normal text-muted">, today</span>}
                </h3>
                {shifts.length === 0 ? (
                  <p className="px-1 pb-1 text-sm text-muted">No shifts</p>
                ) : (
                  shifts.map((shift) => (
                    <ShiftCard key={shift.id} shift={shift} timeZone={timeZone} />
                  ))
                )}
              </li>
            );
          })}
        </ol>
      )}
      {moreProblem !== null && (
        <p role="alert" className="font-medium text-danger">
          {`Some of this week’s shifts are missing here. ${moreProblem}`}
        </p>
      )}
    </section>
  );
}

function spanOf(view: Exclude<View, ''>, today: string) {
  if (view === 'unfilled') return { from: today, to: addDays(today, 28), unfilled: 'yes' };
  if (view === 'unrecorded') return { from: addDays(today, -365), to: today, unrecorded: 'yes' };
  return { from: today, to: addDays(today, 365) };
}

function ShiftList({ view, role }: { view: Exclude<View, ''>; role: string | undefined }) {
  const timeZone = useTenantTimeZone();
  const [today] = useState(() => todayIn(timeZone));
  const paged = usePaged(
    pageOfShifts,
    JSON.stringify({ ...spanOf(view, today), ...(role === undefined ? {} : { role }) }),
  );
  return (
    <PagedTable
      paged={paged}
      label="Loading shifts"
      caption={views[view]}
      columns={shiftColumns(timeZone)}
      rowKey={(row) => row.id}
      empty={
        <p className="text-body text-muted">
          {view === 'unfilled'
            ? 'Every place in the next four weeks is taken.'
            : view === 'unrecorded'
              ? 'Attendance is recorded for every shift that has ended.'
              : 'No shifts are planned.'}
        </p>
      }
    />
  );
}

function Shifts({ roles }: { roles: readonly RoleSummary[] }) {
  const timeZone = useTenantTimeZone();
  const [filters, change] = useFilters(known);
  const view = (filters.show ?? '') as View;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-4">
        <FilterSelect
          label="Show"
          all={views['']}
          value={view}
          options={(['unfilled', 'unrecorded', 'year'] as const).map((value) => ({
            value,
            label: views[value],
          }))}
          onChange={(show) => {
            change({ show, week: '' });
          }}
        />
        <FilterSelect
          label="Role"
          all="Every role"
          value={filters.role}
          options={roles.map(({ id, title }) => ({ value: id, label: title }))}
          onChange={(role) => {
            change({ role });
          }}
        />
      </div>
      {view === '' ? (
        <Week
          monday={mondayOf(filters.week ?? todayIn(timeZone))}
          role={filters.role}
          onMove={(week) => {
            change({ week });
          }}
        />
      ) : (
        <ShiftList key={view} view={view} role={filters.role} />
      )}
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadRoles);
  return (
    <WhenLoaded state={state} label="Loading shifts" retry={retry}>
      {({ roles }) => <Shifts roles={roles} />}
    </WhenLoaded>
  );
}

export default function ShiftsPage() {
  const manage = useCan('volunteers.records.manage');
  return (
    <Gate permission="volunteers.records.read" title="Shifts">
      <PageHeader
        title="Shifts"
        description="When people are needed, who has a place, and the places still to fill."
        actions={manage && <LinkButton to={NEW_SHIFT_PATH}>Make a shift</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
