// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One shift: who has a place, who could take one, and, once it has started,
// who came and the time they gave.

import { call } from '@pixel-scientists/domain/api';
import { instantAt, localAt } from '@pixel-scientists/domain/platform';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  Checkbox,
  DataTable,
  ErrorSummary,
  Input,
  Link,
  Meter,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  SaidNotice,
  Select,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  ConfirmDialog,
  FormDialog,
  None,
  TextField,
  chosen,
  count,
  counted,
  naming,
  refuseFields,
  topField,
  useParam,
  hasChanged,
  useOpened,
} from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  bookVolunteer,
  cancelVolunteerShift,
  formatShift,
  getVolunteerShiftHistory,
  hoursText,
  recordAttendance,
  updateVolunteerShift,
} from '../contracts/index.ts';
import type { Booking, BookingStatus, Shift } from '../contracts/index.ts';
import { loadShift } from './loaders.ts';
import { Gate } from './Page.tsx';
import { rolePath, SHIFTS_PATH, VOLUNTEERS_PATH } from './paths.ts';
import { nameOf, VolunteerLink } from './PersonName.tsx';
import { bookingWords } from './words.ts';

interface DialogProps {
  shift: Shift;
  onSaved: (shift: Shift) => void;
  onClose: () => void;
}

function BookDialog({ shift, onSaved, onClose }: DialogProps) {
  const [volunteerId, setVolunteerId] = useState('');
  const [goAhead, setGoAhead] = useState(false);
  const clash = shift.available.find((entry) => entry.volunteerId === volunteerId)?.clash === true;
  const form = useSubmit(
    ['volunteerId', 'goAhead'],
    naming(topField, async () => {
      onSaved(
        await call(bookVolunteer, {
          params: { shiftId: shift.id },
          body: { volunteerId: chosen('volunteerId', volunteerId, 'Choose someone.'), goAhead },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Give someone a place"
      description="People active in the role with no place on this shift yet."
      submit="Give place"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="volunteerId"
        label="Volunteer"
        value={volunteerId}
        onChange={(value) => {
          setVolunteerId(value);
          setGoAhead(false);
        }}
        options={shift.available.map((entry) => ({
          value: entry.volunteerId,
          label: `${entry.name ?? 'No name on record'}${entry.clash ? ' (has another shift then)' : ''}`,
        }))}
      />
      {clash && (
        <Notice tone="warning" title="They have a place on another shift that overlaps">
          <Checkbox
            id="goAhead"
            label="Give them this place too"
            checked={goAhead}
            onCheckedChange={setGoAhead}
          />
        </Notice>
      )}
    </FormDialog>
  );
}

function ChangeDialog({ shift, onSaved, onClose }: DialogProps) {
  const timeZone = useTenantTimeZone();
  const [starts, ends] = [shift.startsAt, shift.endsAt].map((at) =>
    localAt(timeZone, new Date(at)),
  );
  const [draft, setDraft] = useState({
    startsAt: starts ?? '',
    endsAt: ends ?? '',
    place: shift.place,
    places: String(shift.places),
    note: shift.note,
  });
  const [selfBooking, setSelfBooking] = useState(shift.selfBooking);
  const set = (key: keyof typeof draft) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const opened = useOpened(shift);
  const form = useSubmit(
    ['startsAt', 'endsAt', 'places', 'place', 'note'],
    naming(topField, async () => {
      const startsAt = instantAt(timeZone, draft.startsAt);
      const endsAt = instantAt(timeZone, draft.endsAt);
      refuseFields([
        ...(startsAt === null ? [{ field: 'startsAt', message: 'Enter when it starts.' }] : []),
        ...(endsAt === null ? [{ field: 'endsAt', message: 'Enter when it ends.' }] : []),
      ]);
      if (startsAt === null || endsAt === null) return;
      onSaved(
        await opened((options) =>
          call(
            updateVolunteerShift,
            {
              params: { shiftId: shift.id },
              body: {
                startsAt: startsAt.toISOString(),
                endsAt: endsAt.toISOString(),
                place: draft.place,
                places: Number(draft.places),
                note: draft.note,
                selfBooking,
              },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog
      title="Change shift"
      description="Only this shift changes, not the others made with it. Tell the people on it if you move it."
      submit="Save changes"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="startsAt"
        type="datetime-local"
        label="Starts"
        value={draft.startsAt}
        onChange={set('startsAt')}
      />
      <TextField
        form={form}
        id="endsAt"
        type="datetime-local"
        label="Ends"
        value={draft.endsAt}
        onChange={set('endsAt')}
      />
      <TextField
        form={form}
        id="places"
        type="number"
        label="People needed"
        value={draft.places}
        onChange={set('places')}
      />
      <TextField
        form={form}
        id="place"
        label="Where (optional)"
        value={draft.place}
        onChange={set('place')}
      />
      <AreaField
        form={form}
        id="note"
        label="Note for volunteers (optional)"
        rows={3}
        value={draft.note}
        onChange={set('note')}
      />
      <Checkbox
        id="selfBooking"
        label="Volunteers active in the role can take a place on the portal"
        checked={selfBooking}
        onCheckedChange={setSelfBooking}
      />
    </FormDialog>
  );
}

function CancelDialog({ shift, onSaved, onClose }: DialogProps) {
  const [series, setSeries] = useState(false);
  const form = useSubmit([], async () => {
    onSaved(await call(cancelVolunteerShift, { params: { shiftId: shift.id }, body: { series } }));
  });
  return (
    <FormDialog
      title="Cancel this shift?"
      description="Anyone with a place sees that it is cancelled on the portal. Fairfold does not email them, so tell them yourself if it is soon."
      submit="Cancel shift"
      tone="danger"
      form={form}
      onClose={onClose}
    >
      {shift.seriesToCome > 0 && (
        <Checkbox
          id="series"
          label={`Cancel the ${counted(shift.seriesToCome, 'shift', 'shifts')} after it that were made with it, too`}
          checked={series}
          onCheckedChange={setSeries}
        />
      )}
    </FormDialog>
  );
}

type Mark = Readonly<{ status: BookingStatus; hours: string }>;

const hoursOf = (minutes: number): string => String(Math.round((minutes / 60) * 100) / 100);

/** Everyone with a place, and once the shift has started, a way to record who came. */
function PeopleOn({
  shift,
  manage,
  onSaved,
}: {
  shift: Shift;
  manage: boolean;
  onSaved: (words: string) => (shift: Shift) => void;
}) {
  const [now] = useState(() => Date.now());
  const started = Date.parse(shift.startsAt) <= now;
  const open = manage && shift.status === 'planned';
  const usual = Math.round((Date.parse(shift.endsAt) - Date.parse(shift.startsAt)) / 60_000);
  const [marks, setMarks] = useState<ReadonlyMap<string, Mark>>(new Map());
  // The list grows while this page is open, so the copy is the one shown now. Once somebody has
  // been told it is out of date, the next save is theirs to make.
  const [told, setTold] = useState(false);
  const markOf = (booking: Booking): Mark =>
    marks.get(booking.id) ?? {
      status: booking.status,
      hours: hoursOf(booking.minutes ?? Math.min(usual, 1440)),
    };
  const mark = (booking: Booking, change: Partial<Mark>) => {
    setMarks(new Map(marks).set(booking.id, { ...markOf(booking), ...change }));
  };
  const save = async (entries: readonly (readonly [Booking, Mark])[], words: string) => {
    const people = entries.map(([booking, { status, hours }]) => ({
      bookingId: booking.id,
      status,
      minutes: status === 'attended' ? Math.round(Number(hours) * 60) : null,
    }));
    refuseFields(
      people.flatMap(({ bookingId, minutes }) =>
        minutes === null || (Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440)
          ? []
          : [
              {
                field: `hours-${bookingId}`,
                message: 'Enter the hours they gave as a number up to 24, such as 2.5.',
              },
            ],
      ),
    );
    try {
      const saved = await call(
        recordAttendance,
        { params: { shiftId: shift.id }, body: { people } },
        told ? {} : { openedAt: shift.attendanceUpdatedAt },
      );
      setTold(false);
      setMarks(new Map());
      onSaved(words)(saved);
    } catch (error) {
      if (hasChanged(error)) setTold(true);
      throw error;
    }
  };
  const placed = shift.bookings.filter(({ status }) => status !== 'cancelled');
  const form = useSubmit(
    placed.map(({ id }) => `hours-${id}`),
    async () => {
      await save(
        placed.map((booking) => [booking, markOf(booking)] as const),
        'Attendance is saved. The time given counts as confirmed hours.',
      );
    },
  );
  const [removing, setRemoving] = useState<Booking | null>(null);

  const columns: readonly Column<Booking>[] = [
    {
      key: 'person',
      header: 'Volunteer',
      rowHeader: true,
      cell: (row) => (
        <span className="flex flex-col gap-1">
          <VolunteerLink volunteerId={row.volunteerId} person={row.person} />
          {row.clash && row.status === 'booked' && (
            <span>
              <Tag tone="warning">Has another shift then</Tag>
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: started ? 'Did they come?' : 'Place',
      cell: (row) =>
        started && open && row.status !== 'cancelled' ? (
          <Select
            aria-label={`Did ${nameOf(row.person)} come?`}
            value={markOf(row).status}
            onChange={(event) => {
              const status = (['booked', 'attended', 'missed'] as const).find(
                (value) => value === event.currentTarget.value,
              );
              if (status !== undefined) mark(row, { status });
            }}
          >
            <option value="booked">Not recorded yet</option>
            <option value="attended">Came</option>
            <option value="missed">Did not come</option>
          </Select>
        ) : (
          <Tag tone={bookingWords[row.status].tone}>{bookingWords[row.status].label}</Tag>
        ),
    },
    {
      key: 'hours',
      header: 'Hours given',
      cell: (row) => {
        if (started && open && markOf(row).status === 'attended') {
          return (
            <Input
              id={`hours-${row.id}`}
              aria-label={`Hours ${nameOf(row.person)} gave`}
              inputMode="decimal"
              autoComplete="off"
              className="w-24"
              value={markOf(row).hours}
              onChange={(event) => {
                mark(row, { hours: event.currentTarget.value });
              }}
            />
          );
        }
        return row.minutes === null ? <None words="None yet" /> : hoursText(row.minutes);
      },
    },
    {
      key: 'source',
      header: 'How they got it',
      cell: (row) => (row.source === 'portal' ? 'Took it on the portal' : 'Given by staff'),
    },
    ...(open && !started
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: Booking) =>
              row.status === 'booked' && (
                <Button
                  onClick={() => {
                    setRemoving(row);
                  }}
                >
                  Take off <span className="sr-only">{nameOf(row.person)}</span>
                </Button>
              ),
          },
        ]
      : []),
  ];

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <DataTable
        caption="People with a place on this shift"
        captionHidden
        columns={columns}
        rows={shift.bookings}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">No one has a place yet.</p>}
      />
      {started && open && placed.length > 0 && (
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save attendance
          </Button>
          {placed.some((booking) => markOf(booking).status === 'booked') && (
            <Button
              onClick={() => {
                setMarks(
                  new Map(
                    placed.map((booking) => {
                      const current = markOf(booking);
                      return [
                        booking.id,
                        current.status === 'booked'
                          ? { ...current, status: 'attended' as const }
                          : current,
                      ];
                    }),
                  ),
                );
              }}
            >
              Mark everyone else as came
            </Button>
          )}
        </div>
      )}
      {removing !== null && (
        <ConfirmDialog
          title={`Take ${nameOf(removing.person)} off this shift?`}
          description="Their place opens up again. Tell them yourself: Fairfold does not email them."
          submit="Take off"
          onClose={() => {
            setRemoving(null);
          }}
          action={async () => {
            await save(
              [[removing, { status: 'cancelled', hours: '' }]],
              'They no longer have a place.',
            );
            setRemoving(null);
          }}
        />
      )}
    </form>
  );
}

function History({ shiftId }: { shiftId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getVolunteerShiftHistory, { params: { shiftId }, query }),
    [shiftId],
  );
  return <RecordHistory load={load} what="this shift" />;
}

function ShiftView({ initial }: { initial: Shift }) {
  const timeZone = useTenantTimeZone();
  const manage = useCan('volunteers.records.manage');
  const [shift, setShift] = useState(initial);
  const [asking, setAsking] = useState<'book' | 'change' | 'cancel' | null>(null);
  const [said, setSaid] = useState('');
  const [now] = useState(() => Date.now());
  const when = formatShift(shift, timeZone);
  useRecordTitle(when);
  const cancelled = shift.status === 'cancelled';
  const toCome = Date.parse(shift.startsAt) > now;
  const day = localAt(timeZone, new Date(shift.startsAt)).slice(0, 10);
  const saved = (words: string) => (next: Shift) => {
    setShift(next);
    setSaid(words);
    setAsking(null);
  };
  const dialog = {
    shift,
    onClose: () => {
      setAsking(null);
    },
  };
  return (
    <>
      <PageHeader
        title={shift.role.title}
        description={when}
        eyebrow={
          cancelled ? (
            <Tag tone="neutral">Cancelled</Tag>
          ) : (
            <Tag tone={toCome ? 'info' : 'neutral'}>{toCome ? 'Coming up' : 'Started or past'}</Tag>
          )
        }
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'Shifts', to: `${SHIFTS_PATH}?week=${day}` },
          { label: when },
        ]}
        actions={
          manage &&
          !cancelled && (
            <>
              {shift.taken < shift.places && shift.available.length > 0 && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setAsking('book');
                  }}
                >
                  Give someone a place
                </Button>
              )}
              {toCome && (
                <>
                  <Button
                    onClick={() => {
                      setAsking('change');
                    }}
                  >
                    Change shift
                  </Button>
                  <Button
                    variant="dangerOutline"
                    onClick={() => {
                      setAsking('cancel');
                    }}
                  >
                    Cancel shift
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      <SaidNotice>{said}</SaidNotice>
      <Meter
        label="Places taken"
        value={Math.min(shift.taken, shift.places)}
        max={shift.places}
        valueText={`${count(shift.taken)} of ${count(shift.places)}`}
        tone={shift.taken >= shift.places ? 'success' : 'warning'}
      />
      <Panel title="People">
        <PeopleOn key={shift.updatedAt} shift={shift} manage={manage} onSaved={saved} />
      </Panel>
      <Panel title="About the shift">
        <SummaryList
          items={[
            {
              term: 'Role',
              value: <Link to={rolePath(shift.role.id)}>{shift.role.title}</Link>,
            },
            { term: 'Where', value: shift.place === '' ? 'Not said' : shift.place },
            {
              term: 'Note for volunteers',
              value:
                shift.note === '' ? (
                  'None'
                ) : (
                  <span className="whitespace-pre-line">{shift.note}</span>
                ),
            },
            {
              term: 'Who fills it',
              value: shift.selfBooking
                ? 'Volunteers in the role take a place on the portal, or staff give them one'
                : 'Staff only',
            },
            ...(shift.seriesId === null
              ? []
              : [
                  {
                    term: 'Repeats',
                    value:
                      shift.seriesToCome === 0
                        ? 'The last of a weekly run'
                        : `Weekly, with ${count(shift.seriesToCome)} more after it`,
                  },
                ]),
            {
              term: 'Rota',
              value: <Link to={`${SHIFTS_PATH}?week=${day}`}>See the week it is in</Link>,
            },
          ]}
        />
      </Panel>
      <History key={shift.updatedAt} shiftId={shift.id} />
      {asking === 'book' && <BookDialog {...dialog} onSaved={saved('They have a place.')} />}
      {asking === 'change' && <ChangeDialog {...dialog} onSaved={saved('The shift is changed.')} />}
      {asking === 'cancel' && <CancelDialog {...dialog} onSaved={saved('It is cancelled.')} />}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadShift, useParam('shiftId'));
  return (
    <WhenLoaded state={state} label="Loading the shift" retry={retry}>
      {(shift) => <ShiftView key={shift.id} initial={shift} />}
    </WhenLoaded>
  );
}

export default function ShiftPage() {
  return (
    <Gate permission="volunteers.records.read" title="Shift">
      <Loaded />
    </Gate>
  );
}
