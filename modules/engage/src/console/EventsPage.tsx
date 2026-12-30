// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Stats,
  Tag,
  useCan,
  useListView,
  useLoad,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { LANGUAGE, formatNumber } from '@pixel-scientists/domain/platform';

import { eventKinds } from '../contracts/index.ts';
import type { EventList, EventSummary } from '../contracts/index.ts';
import { cameCount, eventDays, eventStage, useEventKindWord } from './eventWords.ts';
import { loadEvents } from './loaders.ts';
import { Gate, LinkButton, None, Section, EngageSections } from './Page.tsx';
import { ENGAGE_PATH, eventPath, NEW_EVENT_PATH } from './paths.ts';

const count = (n: number) => formatNumber(n);

/** "12 of 40 places", or the number alone with no limit. */
function placesText(row: EventSummary): string {
  const taken = row.counts.registered + row.counts.attended + row.counts.spoke;
  return row.capacity === null ? count(taken) : `${count(taken)} of ${count(row.capacity)}`;
}

function useColumns(): readonly Column<EventSummary>[] {
  const today = useTenantToday();
  const kindWord = useEventKindWord();
  return [
    {
      key: 'title',
      header: 'Event',
      rowHeader: true,
      sortable: true,
      cell: (row) => (
        <span className="flex min-w-48 max-w-96 flex-col wrap-anywhere whitespace-normal">
          <Link to={eventPath(row.id)}>{row.title}</Link>
          {row.programme !== null && (
            <span className="text-sm text-muted">{row.programme.title}</span>
          )}
        </span>
      ),
    },
    { key: 'kind', header: 'Kind', cell: (row) => <Tag tone="neutral">{kindWord(row.kind)}</Tag> },
    {
      key: 'startsOn',
      header: 'When',
      sortable: true,
      cell: (row) => <span className="whitespace-nowrap">{eventDays(row)}</span>,
    },
    {
      key: 'place',
      header: 'Where',
      cell: (row) =>
        row.place === '' ? (
          <None words="Not set" />
        ) : (
          <span className="block max-w-56 wrap-anywhere whitespace-normal break-words">
            {row.place}
          </span>
        ),
    },
    { key: 'booked', header: 'Booked', align: 'end', cell: placesText },
    {
      key: 'came',
      header: 'Came',
      align: 'end',
      cell: (row) =>
        eventStage(row, today).label === 'Coming up' ? (
          <None words="Not held yet" />
        ) : (
          count(cameCount(row.counts))
        ),
    },
    {
      key: 'stage',
      header: 'Status',
      cell: (row) => {
        const stage = eventStage(row, today);
        return <Tag tone={stage.tone}>{stage.label}</Tag>;
      },
    },
  ];
}

function EventTable({ caption, rows }: { caption: string; rows: readonly EventSummary[] }) {
  const kindWord = useEventKindWord();
  const columns = useColumns();
  const view = useListView({
    list: caption === 'Coming up' ? 'events_coming' : 'events_past',
    among: { title: caption, scope: caption === 'Coming up' ? 'coming' : 'past' },
    noun: { one: 'event', other: 'events' },
    rows,
    search: {
      label: 'Event, place or programme',
      text: (row) => `${row.title} ${row.place} ${row.programme?.title ?? ''}`,
    },
    filters: [
      {
        key: 'kind',
        label: 'Kind',
        all: 'Every kind',
        options: eventKinds.map((kind) => ({ value: kind, label: kindWord(kind) })),
        matches: (row, value) => row.kind === value,
      },
    ],
    sorts: {
      title: (row) => row.title.toLowerCase(),
      startsOn: (row) => row.startsOn,
    },
    csv: [
      { header: 'Event', value: (row) => row.title },
      { header: 'Kind', value: (row) => kindWord(row.kind) },
      { header: 'First day', value: (row) => row.startsOn },
      { header: 'Last day', value: (row) => row.endsOn ?? row.startsOn },
      { header: 'Where', value: (row) => row.place },
      { header: 'Programme', value: (row) => row.programme?.title ?? '' },
      { header: 'Places', value: (row) => row.capacity ?? '' },
      { header: 'Invited', value: (row) => row.counts.invited },
      { header: 'Registered', value: (row) => row.counts.registered },
      { header: 'Attended', value: (row) => row.counts.attended },
      { header: 'Spoke', value: (row) => row.counts.spoke },
      { header: 'Did not attend', value: (row) => row.counts.didNotAttend },
      { header: 'Cancelled', value: (row) => (row.cancelledAt === null ? 'No' : 'Yes') },
    ],
  });
  return (
    <div className="flex flex-col gap-4">
      {view.toolbar}
      <DataTable
        caption={`Events ${caption.toLocaleLowerCase(LANGUAGE)}`}
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(row) => row.id}
        sort={view.sort}
        onSortChange={view.onSortChange}
        empty={<p className="text-body text-muted">No events match.</p>}
      />
      {view.pager}
    </div>
  );
}

function Figures({ figures }: { figures: EventList['figures'] }) {
  return (
    <Stats
      label="Events at a glance"
      items={[
        { label: 'Coming up', value: count(figures.upcoming) },
        {
          label: 'Held in the last year',
          value: count(figures.heldLastYear),
          detail: 'Not counting cancelled events',
        },
        {
          label: 'People who came',
          value: count(figures.peopleLastYear),
          detail: `${count(figures.attendedLastYear)} places taken up in the last year`,
        },
        {
          label: 'Turnout',
          value: figures.turnoutPercent === null ? 'No data' : `${String(figures.turnoutPercent)}%`,
          detail: 'Of people who registered, how many came',
        },
      ]}
    />
  );
}

function Events() {
  const today = useTenantToday();
  const { state, retry } = useLoad(loadEvents);
  const manage = useCan('engage.events.manage');
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Communications', to: ENGAGE_PATH }, { label: 'Events' }]}
        title="Events"
        description="Convenings, workshops, briefings and visits: who you invited, who registered and who came. Each person's events show on their record in CRM."
        actions={
          manage && (
            <LinkButton to={NEW_EVENT_PATH} variant="primary">
              New event
            </LinkButton>
          )
        }
      >
        <EngageSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading events" retry={retry}>
        {({ figures, events, truncated }) => {
          if (events.length === 0) {
            return (
              <EmptyState
                title="No events yet"
                action={manage && <LinkButton to={NEW_EVENT_PATH}>Make an event</LinkButton>}
              >
                <p>
                  {manage
                    ? 'Make an event, link it to a programme or a registration form if it has one, then record who came.'
                    : 'Events appear here once someone who can make them adds one.'}
                </p>
              </EmptyState>
            );
          }
          const coming = events
            .filter(
              (event) => event.cancelledAt === null && (event.endsOn ?? event.startsOn) >= today,
            )
            .reverse();
          const past = events.filter((event) => !coming.includes(event));
          return (
            <div className="flex flex-col gap-8">
              <Figures figures={figures} />
              {truncated === true && (
                <Notice tone="warning" title="Only the newest events are listed">
                  There are more than {count(events.length)} events. The figures above count every
                  one; the lists below and their downloads hold the {count(events.length)} with the
                  latest dates.
                </Notice>
              )}
              <Section title="Coming up">
                {coming.length === 0 ? (
                  <p className="text-body text-muted">Nothing planned yet.</p>
                ) : (
                  <EventTable caption="Coming up" rows={coming} />
                )}
              </Section>
              <Section title="Held and cancelled">
                {past.length === 0 ? (
                  <p className="text-body text-muted">No events have been held yet.</p>
                ) : (
                  <EventTable caption="Held and cancelled" rows={past} />
                )}
              </Section>
            </div>
          );
        }}
      </WhenLoaded>
    </>
  );
}

/** The funder's events, the next first and then the latest held. */
export default function EventsPage() {
  return (
    <Gate permission="engage.mailings.read" title="Events">
      <Events />
    </Gate>
  );
}
