// SPDX-License-Identifier: AGPL-3.0-or-later

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber, messages } from '@pixel-scientists/domain/platform';
import {
  AddToCalendar,
  Button,
  DataTable,
  FormField,
  Link,
  Meter,
  Notice,
  PageHeader,
  Select,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useListView,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { PersonField, useOpened } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addAttendee,
  attendanceStatuses,
  cancelEvent,
  changeAttendee,
  removeAttendee,
  removeEvent,
  takeRegistrations,
} from '../contracts/index.ts';
import type { AttendanceStatus, Attendee, Event, RegistrationsTaken } from '../contracts/index.ts';
import {
  attendanceTones,
  cameCount,
  eventDays,
  eventStage,
  useAttendanceWord,
  useEventKindWord,
} from './eventWords.ts';
import { EventHistory } from './History.tsx';
import { loadEvent } from './loaders.ts';
import { ConfirmDialog, FormDialog, Gate, LinkButton, None, Section, useParam } from './Page.tsx';
import {
  crmOrganisationPath,
  crmPersonPath,
  editEventPath,
  eventPath,
  ENGAGE_PATH,
  EVENTS_PATH,
  formPagePath,
  programmePagePath,
} from './paths.ts';
import { OrganisationField } from './OrganisationField.tsx';
import { naming, topField } from './problems.ts';
import { formatMoment } from './words.ts';

const count = (n: number) => formatNumber(n);

const sourceWords = { staff: 'Added by staff', registration_form: 'Registration form' } as const;

function StatusSelect({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}) {
  const word = useAttendanceWord();
  return (
    <FormField id="status" label="Their part" error={error}>
      <Select
        value={value}
        onChange={(change) => {
          onChange(change.currentTarget.value);
        }}
      >
        <option value="">Choose one</option>
        {attendanceStatuses.map((status) => (
          <option key={status} value={status}>
            {word(status)}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

const chooseStatus = (value: string): AttendanceStatus => {
  const status = attendanceStatuses.find((each) => each === value);
  if (status === undefined) {
    throw new ProblemError(400, messages.fixFields, {
      errors: [
        {
          field: 'status',
          message: 'Choose invited, registered, attended, spoke or did not attend.',
        },
      ],
    });
  }
  return status;
};

/** Whether the event has started, so "came" is the step most likely next. */
const started = (event: Event, today: string) => eventStage(event, today).label !== 'Coming up';

function AddAttendee({
  event,
  onSaved,
  onClose,
}: {
  event: Event;
  onSaved: (event: Event) => void;
  onClose: () => void;
}) {
  const [person, setPerson] = useState<FoundPerson | null>(null);
  const [organisation, setOrganisation] = useState<FoundPerson | null>(null);
  const today = useTenantToday();
  const [status, setStatus] = useState<string>(started(event, today) ? 'attended' : 'registered');
  const form = useSubmit(
    ['personId', 'organisationId', 'status'],
    naming(topField, async () => {
      if (person === null) {
        throw new ProblemError(400, messages.fixFields, {
          errors: [{ field: 'personId', message: 'Choose a person from the search results.' }],
        });
      }
      onSaved(
        await call(addAttendee, {
          params: { eventId: event.id },
          body: {
            personId: person.id,
            organisationId: organisation?.id ?? null,
            status: chooseStatus(status),
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Add a person"
      description="Anyone in the shared record. Add the organisation they came for, if there is one, so the event shows on its record too."
      submit="Add person"
      form={form}
      onClose={onClose}
    >
      <PersonField person={person} onChange={setPerson} error={form.errorFor('personId')} />
      <OrganisationField
        organisation={organisation}
        onChange={setOrganisation}
        error={form.errorFor('organisationId')}
        hint="Search CRM by name. Leave empty if they came for themselves."
      />
      <StatusSelect value={status} onChange={setStatus} error={form.errorFor('status')} />
    </FormDialog>
  );
}

function ChangeAttendee({
  event,
  attendee,
  onSaved,
  onClose,
}: {
  event: Event;
  attendee: Attendee;
  onSaved: (event: Event) => void;
  onClose: () => void;
}) {
  const [organisation, setOrganisation] = useState<FoundPerson | null>(
    attendee.organisationId === null
      ? null
      : { id: attendee.organisationId, label: attendee.organisationName ?? 'Unnamed organisation' },
  );
  const [status, setStatus] = useState<string>(attendee.status);
  const opened = useOpened(attendee);
  const form = useSubmit(
    ['organisationId', 'status'],
    naming(topField, async () => {
      onSaved(
        await opened((options) =>
          call(
            changeAttendee,
            {
              params: { eventId: event.id, attendeeId: attendee.id },
              body: { organisationId: organisation?.id ?? null, status: chooseStatus(status) },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog
      title={`Change ${attendee.personName ?? 'this person'}'s part`}
      submit="Save change"
      form={form}
      onClose={onClose}
    >
      <StatusSelect value={status} onChange={setStatus} error={form.errorFor('status')} />
      <OrganisationField
        organisation={organisation}
        onChange={setOrganisation}
        error={form.errorFor('organisationId')}
        hint="Search CRM by name. Leave empty if they came for themselves."
      />
    </FormDialog>
  );
}

function Figures({ event }: { event: Event }) {
  const today = useTenantToday();
  const { counts } = event;
  const booked = counts.registered + counts.attended + counts.spoke + counts.didNotAttend;
  return (
    <div className="flex flex-col gap-3">
      <Stats
        label="Who is coming and who came"
        items={[
          { label: 'Invited', value: count(counts.invited), detail: 'No answer yet' },
          { label: 'Registered', value: count(booked), detail: 'Said they would come' },
          {
            label: 'Came',
            value: started(event, today) ? count(cameCount(counts)) : 'Not held yet',
            detail: counts.spoke > 0 ? `${count(counts.spoke)} spoke or led a session` : undefined,
          },
          {
            label: 'Did not come',
            value: started(event, today) ? count(counts.didNotAttend) : 'Not held yet',
          },
        ]}
      />
      {event.capacity !== null && (
        <Meter
          label="Places taken"
          valueText={`${count(booked)} of ${count(event.capacity)}`}
          value={Math.min(booked, event.capacity)}
          max={event.capacity}
          tone={booked >= event.capacity ? 'warning' : 'accent'}
        />
      )}
    </div>
  );
}

function PeopleTable({
  event,
  manage,
  onChange,
  onRemove,
}: {
  event: Event;
  manage: boolean;
  onChange: (attendee: Attendee) => void;
  onRemove: (attendee: Attendee) => void;
}) {
  const word = useAttendanceWord();
  // A member who cannot open CRM records sees names without links to them.
  const crm = useCan('crm.records.read');
  const open = manage && event.cancelledAt === null;
  const columns: readonly Column<Attendee>[] = [
    {
      key: 'person',
      header: 'Person',
      rowHeader: true,
      sortable: true,
      cell: (row) =>
        row.current && crm ? (
          <Link to={crmPersonPath(row.personId)}>{row.personName ?? 'No name on record'}</Link>
        ) : row.current ? (
          (row.personName ?? <None words="No name on record" />)
        ) : (
          <span className="flex flex-col">
            {row.personName ?? <None words="No name on record" />}
            <span className="text-sm text-muted">No longer on record</span>
          </span>
        ),
    },
    {
      key: 'organisation',
      header: 'Organisation',
      sortable: true,
      cell: (row) =>
        row.organisationId === null ? (
          <None words="None" />
        ) : (
          <span className="block max-w-56 wrap-anywhere whitespace-normal">
            {crm ? (
              <Link to={crmOrganisationPath(row.organisationId)}>
                {row.organisationName ?? 'Unnamed organisation'}
              </Link>
            ) : (
              (row.organisationName ?? 'Unnamed organisation')
            )}
          </span>
        ),
    },
    {
      key: 'status',
      header: 'Part',
      sortable: true,
      cell: (row) => <Tag tone={attendanceTones[row.status]}>{word(row.status)}</Tag>,
    },
    { key: 'source', header: 'Added from', cell: (row) => sourceWords[row.source] },
    ...(open
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: Attendee) => (
              <span className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    onChange(row);
                  }}
                >
                  Change <span className="sr-only">{row.personName ?? 'this person'}</span>
                </Button>
                <Button
                  variant="dangerOutline"
                  onClick={() => {
                    onRemove(row);
                  }}
                >
                  Remove <span className="sr-only">{row.personName ?? 'this person'}</span>
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];
  const view = useListView({
    list: 'event_people',
    noun: { one: 'person', other: 'people' },
    // Named for the event, so the files of two events can be told apart.
    fileName: `people ${event.title} ${event.startsOn}`,
    rows: event.attendees,
    search: {
      label: 'Person or organisation',
      text: (row) => `${row.personName ?? ''} ${row.organisationName ?? ''}`,
    },
    filters: [
      {
        key: 'part',
        label: 'Part',
        all: 'Every part',
        options: attendanceStatuses.map((status) => ({ value: status, label: word(status) })),
        matches: (row, value) => row.status === value,
      },
    ],
    sorts: {
      person: (row) => (row.personName ?? '').toLowerCase(),
      organisation: (row) => (row.organisationName ?? '').toLowerCase(),
      status: (row) => attendanceStatuses.indexOf(row.status),
    },
    csv: [
      { header: 'Person', value: (row) => row.personName ?? '' },
      { header: 'Organisation', value: (row) => row.organisationName ?? '' },
      { header: 'Part', value: (row) => word(row.status) },
      { header: 'Added from', value: (row) => sourceWords[row.source] },
    ],
  });
  return (
    <div className="flex flex-col gap-4">
      {view.toolbar}
      <DataTable
        caption="People recorded against this event"
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(row) => row.id}
        sort={view.sort}
        onSortChange={view.onSortChange}
        empty={<p className="text-body text-muted">No one matches.</p>}
      />
      {view.pager}
    </div>
  );
}

type Asking =
  | { kind: 'add' }
  | { kind: 'change'; attendee: Attendee }
  | { kind: 'remove-person'; attendee: Attendee }
  | { kind: 'sign-ups' }
  | { kind: 'cancel' }
  | { kind: 'remove' };

function takenWords({ added, already, anonymous }: RegistrationsTaken): string {
  const parts = [
    added === 0
      ? 'No one new to add.'
      : `${count(added)} ${added === 1 ? 'person' : 'people'} added as registered.`,
  ];
  if (already > 0) parts.push(`${count(already)} already recorded or no longer on record.`);
  if (anonymous > 0) {
    parts.push(
      `${count(anonymous)} sent the form without signing in, so it names no one: add them by hand from the form's responses.`,
    );
  }
  return parts.join(' ');
}

function EventView({ initial }: { initial: Event }) {
  const today = useTenantToday();
  const navigate = useNavigate();
  const manage = useCan('engage.events.manage');
  // A member who cannot open the programme or the form sees its name without a link to it.
  const programmes = useCan('grants.programmes.manage');
  const forms = useCan('forms.forms.manage');
  const kindWord = useEventKindWord();
  const [event, setEvent] = useState(initial);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const close = () => {
    setAsking(null);
  };
  const saved = (next: Event) => {
    setEvent(next);
    close();
  };
  const params = { eventId: event.id };
  const stage = eventStage(event, today);
  const open = event.cancelledAt === null;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Communications', to: ENGAGE_PATH },
          { label: 'Events', to: EVENTS_PATH },
          { label: event.title },
        ]}
        title={event.title}
        eyebrow={
          <span className="flex flex-wrap gap-2">
            <Tag tone="neutral">{kindWord(event.kind)}</Tag>
            <Tag tone={stage.tone}>{stage.label}</Tag>
          </span>
        }
        description={`${eventDays(event)}${event.place === '' ? '' : `, ${event.place}`}`}
        actions={
          manage &&
          open && (
            <>
              <Button
                variant="primary"
                onClick={() => {
                  setAsking({ kind: 'add' });
                }}
              >
                Add a person
              </Button>
              <LinkButton to={editEventPath(event.id)}>Edit</LinkButton>
              {event.counts.total === 0 ? (
                <Button
                  variant="dangerOutline"
                  onClick={() => {
                    setAsking({ kind: 'remove' });
                  }}
                >
                  Remove event
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setAsking({ kind: 'cancel' });
                  }}
                >
                  Cancel event
                </Button>
              )}
            </>
          )
        }
      />
      {!open && event.cancelledAt !== null && (
        <Notice tone="warning" title="This event was cancelled">
          Cancelled {formatMoment(event.cancelledAt)}. Everyone who had been recorded against it
          stays on record. Make a new event if it is rearranged.
        </Notice>
      )}
      {taken !== null && (
        <Notice tone="success" title="Sign-ups taken in">
          {taken}
        </Notice>
      )}
      <Figures event={event} />
      <Section title="About the event">
        <SummaryList
          items={[
            { term: 'When', value: eventDays(event) },
            { term: 'Where', value: event.place === '' ? 'Not set' : event.place },
            {
              term: 'Places',
              value: event.capacity === null ? 'No limit' : count(event.capacity),
            },
            {
              term: 'Programme',
              value:
                event.programme === null ? (
                  'Not part of a programme'
                ) : !programmes ? (
                  event.programme.title
                ) : (
                  <Link to={programmePagePath(event.programme.id)}>{event.programme.title}</Link>
                ),
            },
            {
              term: 'Registration form',
              value:
                event.registrationForm === null ? (
                  'None. People are added by hand.'
                ) : (
                  <span className="flex flex-wrap items-center gap-3">
                    {forms ? (
                      <Link to={formPagePath(event.registrationForm.id)}>
                        {event.registrationForm.title}
                      </Link>
                    ) : (
                      event.registrationForm.title
                    )}
                    {manage && open && (
                      <Button
                        onClick={() => {
                          setAsking({ kind: 'sign-ups' });
                        }}
                      >
                        Take in sign-ups
                      </Button>
                    )}
                  </span>
                ),
            },
          ]}
        />
        {open && (event.endsOn ?? event.startsOn) >= today && (
          <AddToCalendar
            entries={[
              {
                id: `event-${event.id}`,
                title: event.title,
                when: { startsOn: event.startsOn, endsOn: event.endsOn },
                place: event.place,
                to: eventPath(event.id),
              },
            ]}
          />
        )}
        {event.description !== '' && (
          <div className="max-w-3xl whitespace-pre-wrap break-words text-body text-ink">
            {event.description}
          </div>
        )}
      </Section>
      <Section title="People">
        {event.attendees.length === 0 ? (
          <p className="text-body text-muted">
            {manage && open
              ? 'No one recorded yet. Add the people you invited, or take in sign-ups from the registration form.'
              : 'No one recorded yet.'}
          </p>
        ) : (
          <PeopleTable
            event={event}
            manage={manage}
            onChange={(attendee) => {
              setAsking({ kind: 'change', attendee });
            }}
            onRemove={(attendee) => {
              setAsking({ kind: 'remove-person', attendee });
            }}
          />
        )}
      </Section>
      <EventHistory eventId={event.id} />
      {asking?.kind === 'add' && <AddAttendee event={event} onSaved={saved} onClose={close} />}
      {asking?.kind === 'change' && (
        <ChangeAttendee event={event} attendee={asking.attendee} onSaved={saved} onClose={close} />
      )}
      {asking?.kind === 'remove-person' && (
        <ConfirmDialog
          title={`Remove ${asking.attendee.personName ?? 'this person'}?`}
          description="Use this only for someone recorded in error. If they did not come, change their part to say so instead, so the record shows it."
          submit="Remove"
          tone="danger"
          onClose={close}
          action={async () => {
            saved(
              await call(removeAttendee, {
                params: { eventId: event.id, attendeeId: asking.attendee.id },
              }),
            );
          }}
        />
      )}
      {asking?.kind === 'sign-ups' && (
        <ConfirmDialog
          title="Take in sign-ups?"
          description="Everyone who signed in and sent the registration form is added as registered. People already recorded are left as they are."
          submit="Take in sign-ups"
          onClose={close}
          action={async () => {
            const result = await call(takeRegistrations, { params });
            setTaken(takenWords(result));
            saved(result.event);
          }}
        />
      )}
      {asking?.kind === 'cancel' && (
        <ConfirmDialog
          title="Cancel this event?"
          description="Everyone recorded against it stays on record, and it can no longer be changed. Tell the people who registered yourself: cancelling sends nothing."
          submit="Cancel event"
          tone="danger"
          onClose={close}
          action={async () => {
            saved(await call(cancelEvent, { params }));
          }}
        />
      )}
      {asking?.kind === 'remove' && (
        <ConfirmDialog
          title="Remove this event?"
          description="No one is recorded against it, so nothing else is lost. You cannot undo this."
          submit="Remove event"
          tone="danger"
          onClose={close}
          action={async () => {
            await call(removeEvent, { params });
            navigate(EVENTS_PATH);
          }}
        />
      )}
    </>
  );
}

function LoadedEvent({ eventId }: { eventId: string }) {
  const { state, retry } = useLoad(loadEvent, eventId);
  return (
    <WhenLoaded state={state} label="Loading the event" retry={retry}>
      {(event) => <EventView initial={event} />}
    </WhenLoaded>
  );
}

/** One event: the figures first, then what it is, then everyone recorded against it. */
export default function EventPage() {
  return (
    <Gate permission="engage.mailings.read" title="Event">
      <LoadedEvent eventId={useParam('eventId')} />
    </Gate>
  );
}
