// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Appointments, those ahead first. Whoever books one tells the person, in the
// way the case says is safe. All Fairfold ever sends is a reminder, and only
// where the service sends them and the person agreed.

import { call } from '@pixel-scientists/domain/api';
import {
  AddToCalendar,
  Button,
  DataTable,
  EmptyState,
  Notice,
  Tag,
  useSession,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addCaseAppointment,
  appointmentStates,
  caseMessages,
  isLive,
  updateCaseAppointment,
} from '../../contracts/index.ts';
import type { AppointmentState, CaseAppointment } from '../../contracts/index.ts';
import { lastField, naming, refuse, wholeOrNull } from '../forms.ts';
import {
  FormDialog,
  LongBox,
  nameOf,
  None,
  RowButton,
  Section,
  SelectBox,
  TextBox,
} from '../Page.tsx';
import { calendarEntry, CALENDAR_HINT } from '../calendar.ts';
import { instantIn, localAt } from '../times.ts';
import {
  appointmentWords,
  counted,
  daysBefore,
  formatMoment,
  labelOf,
  offered,
  reminderWords,
} from '../words.ts';
import type { PartProps } from './CasePage.tsx';

/** The signed-in member's own name in the list of people, so a new appointment starts with them. */
function useMe(members: PartProps['choices']['options']['members']): string {
  const { state } = useSession();
  const id = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  return members.some((member) => member.id === id) ? (id ?? '') : '';
}

function AppointmentDialog({
  record,
  choices,
  appointment,
  onChanged,
  onClose,
}: PartProps & { appointment: CaseAppointment | null; onClose: () => void }) {
  const zone = useTenantTimeZone();
  const me = useMe(choices.options.members);
  const [kind, setKind] = useState(appointment?.kind ?? '');
  const [startsAt, setStartsAt] = useState(
    appointment === null ? '' : localAt(zone, new Date(appointment.startsAt)),
  );
  const opened = useOpened(appointment);
  const [minutes, setMinutes] = useState(String(appointment?.minutes ?? 60));
  const [place, setPlace] = useState(appointment?.place ?? '');
  const [memberId, setMemberId] = useState(appointment?.member.id ?? me);
  const [note, setNote] = useState(appointment?.note ?? '');
  const [state, setState] = useState<AppointmentState>(appointment?.state ?? 'booked');
  const form = useSubmit(
    ['state', 'kind', 'startsAt', 'minutes', 'place', 'memberId', 'note'],
    naming(lastField, async () => {
      const at = instantIn(startsAt, zone);
      if (at === null) refuse([{ field: 'body.startsAt', message: caseMessages.startsAt }]);
      const body = {
        kind,
        startsAt: at ?? '',
        minutes: wholeOrNull(minutes) ?? Number.NaN,
        place,
        memberId,
        note,
        state,
      };
      onChanged(
        appointment === null
          ? await call(addCaseAppointment, { params: { caseId: record.id }, body })
          : await opened((options) =>
              call(
                updateCaseAppointment,
                { params: { caseId: record.id, appointmentId: appointment.id }, body },
                options,
              ),
            ),
      );
      onClose();
    }),
  );
  const members = choices.options.members.map(({ id, name }) => ({
    value: id,
    label: name ?? 'Not named yet',
  }));
  const remindsAt = record.client?.emailReminders === true ? record.reminderDays : null;
  const reminded =
    appointment?.state === 'booked' && appointment.reminder?.state === 'sent'
      ? appointment.reminder.startsAt
      : null;
  const gone =
    appointment !== null && !members.some(({ value }) => value === appointment.member.id);
  return (
    <FormDialog
      title={appointment === null ? 'Book an appointment' : 'Change this appointment'}
      {...(appointment === null
        ? {
            description:
              remindsAt !== null
                ? `Let them know yourself. Fairfold only emails them a reminder, ${daysBefore(remindsAt)}.`
                : 'They are not told by Fairfold. Let them know yourself.',
          }
        : {})}
      submit={appointment === null ? 'Book it' : 'Save appointment'}
      form={form}
      onClose={onClose}
    >
      {reminded !== null && (
        <Notice tone="info" title="They have been sent a reminder">
          <p>
            {`It was for ${formatMoment(reminded, zone)}. If you move or cancel the appointment, tell them yourself.`}
          </p>
        </Notice>
      )}
      {appointment !== null && (
        <SelectBox
          id="state"
          label="What happened"
          value={state}
          options={appointmentStates.map((value) => ({
            value,
            label: value === 'booked' ? 'Still to come' : appointmentWords[value].label,
          }))}
          error={form.errorFor('state')}
          onChange={(next) => {
            setState(next as AppointmentState);
          }}
        />
      )}
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <SelectBox
          id="kind"
          label="Kind"
          value={kind}
          none="Choose one"
          options={offered(choices.lists, 'appointmentKinds', appointment?.kind).map(
            ({ code, label }) => ({ value: code, label }),
          )}
          error={form.errorFor('kind')}
          onChange={setKind}
        />
        <SelectBox
          id="memberId"
          label="With"
          value={memberId}
          none="Choose someone"
          options={
            gone
              ? [{ value: appointment.member.id, label: nameOf(appointment.member) }, ...members]
              : members
          }
          error={form.errorFor('memberId')}
          onChange={setMemberId}
        />
        <TextBox
          id="startsAt"
          label="Starts"
          type="datetime-local"
          value={startsAt}
          error={form.errorFor('startsAt')}
          onChange={setStartsAt}
        />
        <TextBox
          id="minutes"
          label="Minutes"
          inputMode="numeric"
          value={minutes}
          error={form.errorFor('minutes')}
          onChange={setMinutes}
        />
      </div>
      <TextBox
        id="place"
        label="Where"
        optional
        value={place}
        error={form.errorFor('place')}
        onChange={setPlace}
      />
      <LongBox
        id="note"
        label="Anything to know beforehand"
        optional
        rows={3}
        value={note}
        error={form.errorFor('note')}
        onChange={setNote}
      />
    </FormDialog>
  );
}

export function Appointments(part: PartProps) {
  const { record, choices } = part;
  const zone = useTenantTimeZone();
  const [asked, setAsked] = useState<{ appointment: CaseAppointment | null } | null>(null);
  const [now] = useState(() => Date.now());
  const may = record.can.work && isLive(record.state);
  const ahead = record.appointments
    .filter(({ state, startsAt }) => state === 'booked' && Date.parse(startsAt) >= now)
    .reverse();
  const mine = useMe(choices.options.members);
  const withMe = ahead.filter(({ member }) => member.id === mine);
  const past = record.appointments.filter((item) => !ahead.includes(item));
  const columns: readonly Column<CaseAppointment>[] = [
    {
      key: 'when',
      header: 'When',
      rowHeader: true,
      cell: (row) => formatMoment(row.startsAt, zone),
    },
    {
      key: 'kind',
      header: 'Kind',
      cell: (row) => labelOf(choices.lists, 'appointmentKinds', row.kind),
    },
    { key: 'with', header: 'With', cell: (row) => nameOf(row.member) },
    {
      key: 'minutes',
      header: 'Length',
      cell: (row) => counted(row.minutes, 'minute', 'minutes'),
    },
    {
      key: 'place',
      header: 'Where',
      cell: (row) =>
        row.place === '' ? (
          <None said="Nowhere set" />
        ) : (
          <span className="block min-w-32 wrap-anywhere whitespace-normal">{row.place}</span>
        ),
    },
    {
      key: 'state',
      header: 'Status',
      cell: (row) => {
        const reminder = reminderWords(row, zone);
        return (
          <span className="flex flex-col items-start gap-1">
            {row.state === 'booked' && Date.parse(row.startsAt) < now ? (
              <Tag tone="warning">Say if they came</Tag>
            ) : (
              <Tag tone={appointmentWords[row.state].tone}>{appointmentWords[row.state].label}</Tag>
            )}
            {reminder !== null && (
              <span className="min-w-32 text-sm wrap-anywhere whitespace-normal text-muted">
                {reminder}
              </span>
            )}
          </span>
        );
      },
    },
    ...(may
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: CaseAppointment) => (
              <RowButton
                label="Change"
                target={`the appointment on ${formatMoment(row.startsAt, zone)}`}
                onClick={() => {
                  setAsked({ appointment: row });
                }}
              />
            ),
          },
        ]
      : []),
  ];
  const book = may && (
    <Button
      variant="primary"
      onClick={() => {
        setAsked({ appointment: null });
      }}
    >
      Book an appointment
    </Button>
  );
  const table = (caption: string, rows: readonly CaseAppointment[]) => (
    <DataTable
      caption={caption}
      captionHidden
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
    />
  );
  return (
    <div className="flex flex-col gap-stack">
      {record.appointments.length === 0 ? (
        <EmptyState title="No appointments yet" action={book}>
          <p>Book the first one, then say afterwards whether they came.</p>
        </EmptyState>
      ) : (
        <>
          <Section title="Coming up" action={book}>
            {ahead.length === 0 ? (
              <p className="text-body text-muted">Nothing is booked.</p>
            ) : (
              table('Appointments ahead, soonest first', ahead)
            )}
            {withMe.length > 0 && (
              <div className="flex flex-col gap-2">
                <AddToCalendar
                  label="Add yours to your calendar"
                  entries={withMe.map((item) => calendarEntry(item, record))}
                />
                <p className="text-sm text-muted">{CALENDAR_HINT}</p>
              </div>
            )}
          </Section>
          {past.length > 0 && (
            <Section title="Before now">
              {table('Earlier appointments, newest first', past)}
            </Section>
          )}
        </>
      )}
      {asked !== null && (
        <AppointmentDialog
          {...part}
          appointment={asked.appointment}
          onClose={() => {
            setAsked(null);
          }}
        />
      )}
    </div>
  );
}
