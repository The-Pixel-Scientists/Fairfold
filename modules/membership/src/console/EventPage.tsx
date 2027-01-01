// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One event for members: who has a place and what they owe for it, giving
// and cancelling places, and recording who came.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  BulkActionBar,
  Button,
  DataTable,
  Link,
  PageHeader,
  Panel,
  SaidNotice,
  Stats,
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
  ChoiceField,
  chosen,
  ConfirmDialog,
  count,
  counted,
  FormDialog,
  hasChanged,
  LinkButton,
  money,
  naming,
  named,
  None,
  PickedField,
  Section,
  topField,
  useParam,
} from '@pixel-scientists/ui/tool';
import type { Found } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  attendances,
  bookMemberPlace,
  cancelMemberEvent,
  cancelMemberPlace,
  formatDay,
  formatPrice,
  formatWhen,
  recordMemberAttendance,
} from '../contracts/index.ts';
import type { Attendance, EventBooking, MemberEvent, Party } from '../contracts/index.ts';
import { findMembers, loadContacts, loadEvent } from './loaders.ts';
import { Gate } from './Page.tsx';
import { chargePath, editEventPath, EVENTS_PATH, MEMBERSHIP_PATH } from './paths.ts';
import { MemberLink, placesTaken } from './tables.tsx';
import { useAttendanceWord, useEventKindWord } from './words.ts';

/** Who is coming for a member organisation: one of its contacts. */
function WhoField({
  form,
  organisationId,
  value,
  onChange,
}: {
  form: Parameters<typeof ChoiceField>[0]['form'];
  organisationId: string;
  value: string;
  onChange: (personId: string) => void;
}) {
  const { state, retry } = useLoad(loadContacts, organisationId);
  return (
    <WhenLoaded state={state} label="Loading its contacts" retry={retry}>
      {({ people }) => (
        <ChoiceField
          form={form}
          id="personId"
          label="Who is coming"
          hint="People the shared record says are contacts of this organisation."
          value={value}
          onChange={onChange}
          options={named(people)}
        />
      )}
    </WhenLoaded>
  );
}

type FoundMember = Found & Readonly<{ party?: Party }>;

function PlaceDialog({
  event,
  onSaved,
  onClose,
}: {
  event: MemberEvent;
  onSaved: (event: MemberEvent) => void;
  onClose: () => void;
}) {
  const [member, setMember] = useState<FoundMember | null>(null);
  const [personId, setPersonId] = useState('');
  const organisation = member?.party?.kind === 'organisation' ? member.party : null;
  const form = useSubmit(
    ['memberId', 'personId'],
    naming(topField, async () => {
      const memberId = chosen('memberId', member?.id ?? '', 'Choose a member.');
      onSaved(
        await call(bookMemberPlace, {
          params: { eventId: event.id },
          body: {
            memberId,
            personId:
              organisation === null ? null : chosen('personId', personId, 'Choose who is coming.'),
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Give a member a place"
      description="They are asked for what a place costs their grade."
      submit="Give them a place"
      form={form}
      onClose={onClose}
    >
      <PickedField
        id="memberId"
        label="Member"
        hint="Search by name. Only members whose membership is up to date or just late can have a place."
        another="Choose another member"
        find={findMembers}
        picked={member}
        onChange={(next) => {
          setMember(next);
          setPersonId('');
        }}
        error={form.errorFor('memberId')}
      />
      {organisation !== null && (
        <WhoField
          key={organisation.id}
          form={form}
          organisationId={organisation.id}
          value={personId}
          onChange={setPersonId}
        />
      )}
    </FormDialog>
  );
}

const nobody: ReadonlySet<string> = new Set();

function Places({
  event,
  begun,
  onSaved,
}: {
  event: MemberEvent;
  /** Whether its first day has come, so who came can be recorded. */
  begun: boolean;
  onSaved: (event: MemberEvent, words: string) => void;
}) {
  const manage = useCan('membership.events.manage') && !event.cancelled;
  const attendanceWord = useAttendanceWord();
  const [selected, setSelected] = useState(nobody);
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<EventBooking | null>(null);
  const [recording, setRecording] = useState<Attendance | null>(null);
  // The list can change while this page is open, so the copy is the one shown now. Once somebody has
  // been told it is out of date, the next save is theirs to make.
  const [told, setTold] = useState(false);
  const recordable = manage && begun;
  const who = (row: EventBooking) => row.person ?? 'Someone no longer on record';
  const columns: readonly Column<EventBooking>[] = [
    { key: 'person', header: 'Who', rowHeader: true, cell: who },
    { key: 'member', header: 'Member', cell: (row) => <MemberLink member={row.member} /> },
    {
      key: 'owes',
      header: 'Payment',
      cell: (row) =>
        row.chargeId === null ? (
          <None words="Free" />
        ) : (
          <Link to={chargePath(row.chargeId)}>
            {row.owedMinor === 0 ? 'Settled' : `Owes ${money(row.owedMinor, event.currency)}`}
            <span className="sr-only">{` for ${who(row)}`}</span>
          </Link>
        ),
    },
    {
      key: 'came',
      header: 'Did they come?',
      cell: (row) =>
        row.attendance === null || row.attendance === 'registered' ? (
          begun ? (
            <Tag tone="warning">To record</Tag>
          ) : (
            <None words="Not yet" />
          )
        ) : (
          attendanceWord(row.attendance)
        ),
    },
    ...(manage && !begun
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: EventBooking) => (
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setCancelling(row);
                }}
              >
                Cancel place<span className="sr-only">{` of ${who(row)}`}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];
  const params = { eventId: event.id };
  return (
    <Section title="Members with a place">
      {manage && !begun && (
        <div>
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Give a member a place
          </Button>
        </div>
      )}
      {recordable && (
        <BulkActionBar
          count={selected.size}
          noun={{ one: 'person', other: 'people' }}
          onClear={() => {
            setSelected(nobody);
          }}
        >
          {attendances.map((attendance) => (
            <Button
              key={attendance}
              disabled={selected.size === 0}
              onClick={() => {
                setRecording(attendance);
              }}
            >
              {`Record: ${attendanceWord(attendance)}`}
            </Button>
          ))}
        </BulkActionBar>
      )}
      <DataTable
        caption="Members with a place, and whether they came"
        captionHidden
        columns={columns}
        rows={event.bookings}
        rowKey={(row) => row.id}
        {...(recordable
          ? {
              selection: {
                selected,
                onSelectedChange: setSelected,
                label: (row: EventBooking) => `Select ${who(row)}`,
              },
            }
          : {})}
        empty={<p className="text-body text-muted">No member has a place yet.</p>}
      />
      {event.taken > event.booked && (
        <p className="text-sm text-muted">
          {`${counted(event.taken - event.booked, 'other person has', 'other people have')} a place through Communications.`}
        </p>
      )}
      {adding && (
        <PlaceDialog
          event={event}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(next) => {
            setAdding(false);
            onSaved(next, 'They have a place.');
          }}
        />
      )}
      {recording !== null && (
        <ConfirmDialog
          title={`Record “${attendanceWord(recording)}” for ${counted(selected.size, 'person', 'people')}?`}
          description="You can record it again if it is wrong."
          submit="Record it"
          onClose={() => {
            setRecording(null);
          }}
          action={async () => {
            const next = await call(
              recordMemberAttendance,
              { params, body: { bookingIds: [...selected], attendance: recording } },
              told ? {} : { openedAt: event.attendanceUpdatedAt },
            ).catch((error: unknown) => {
              if (hasChanged(error)) setTold(true);
              throw error;
            });
            setTold(false);
            setRecording(null);
            setSelected(nobody);
            onSaved(next, 'Recorded.');
          }}
        />
      )}
      {cancelling !== null && (
        <ConfirmDialog
          title={`Cancel ${who(cancelling)}’s place?`}
          description="What they were asked for it is cancelled too. If they have paid, refund it first."
          submit="Cancel place"
          tone="danger"
          onClose={() => {
            setCancelling(null);
          }}
          action={async () => {
            const next = await call(cancelMemberPlace, {
              params: { ...params, bookingId: cancelling.id },
            });
            setCancelling(null);
            onSaved(next, 'The place is cancelled.');
          }}
        />
      )}
    </Section>
  );
}

function EventView({ initial }: { initial: MemberEvent }) {
  const today = todayIn(useTenantTimeZone());
  const manage = useCan('membership.events.manage');
  const kindWord = useEventKindWord();
  const [event, setEvent] = useState(initial);
  const [cancelling, setCancelling] = useState(false);
  const [said, setSaid] = useState('');
  useRecordTitle(event.title);
  const begun = event.startsOn <= today;
  const over = (event.endsOn ?? event.startsOn) < today;
  const saved = (next: MemberEvent, words: string) => {
    setEvent(next);
    setSaid(words);
  };
  return (
    <>
      <PageHeader
        title={event.title}
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Events', to: EVENTS_PATH },
          { label: event.title },
        ]}
        eyebrow={
          event.cancelled ? (
            <Tag tone="danger">Cancelled</Tag>
          ) : over ? (
            <Tag tone="neutral">Over</Tag>
          ) : event.open ? (
            <Tag tone="success">Open to book</Tag>
          ) : (
            <Tag tone="neutral">Booking is closed</Tag>
          )
        }
        description={`${kindWord(event.kind)}, ${formatWhen(event)}${event.place === '' ? '' : `, ${event.place}`}.`}
        actions={
          manage &&
          !event.cancelled && (
            <>
              <LinkButton to={editEventPath(event.id)}>Change event</LinkButton>
              {!over && (
                <Button
                  variant="dangerOutline"
                  onClick={() => {
                    setCancelling(true);
                  }}
                >
                  Cancel event
                </Button>
              )}
            </>
          )
        }
      />
      <SaidNotice>{said}</SaidNotice>
      <Stats
        label="Places"
        items={[
          { label: 'Places taken', value: placesTaken(event) },
          { label: 'Members with a place', value: count(event.booked) },
          ...(begun
            ? [
                {
                  label: 'Came',
                  value: count(event.came),
                  detail: event.toRecord === 0 ? undefined : `${count(event.toRecord)} to record`,
                },
              ]
            : []),
        ]}
      />
      <Panel title="About it">
        <div className="flex flex-col gap-5">
          {event.description !== '' && (
            <p className="max-w-prose whitespace-pre-line text-body text-ink">
              {event.description}
            </p>
          )}
          <SummaryList
            items={[
              { term: 'A place costs', value: formatPrice(event.priceMinor, event.currency) },
              ...event.prices.map(({ grade, priceMinor }) => ({
                term: grade,
                value: formatPrice(priceMinor, event.currency),
              })),
              {
                term: 'Last day to book',
                value: event.closesOn === null ? 'The day it starts' : formatDay(event.closesOn),
              },
              ...(event.joiningWords === ''
                ? []
                : [
                    {
                      term: 'For people with a place',
                      value: <span className="whitespace-pre-line">{event.joiningWords}</span>,
                    },
                  ]),
            ]}
          />
        </div>
      </Panel>
      <Places event={event} begun={begun} onSaved={saved} />
      {cancelling && (
        <ConfirmDialog
          title={`Cancel ${event.title}?`}
          description="Everyone with a place is told by email if your settings say so. What they have not paid is cancelled, and what they have paid stays for you to refund."
          submit="Cancel event"
          tone="danger"
          onClose={() => {
            setCancelling(false);
          }}
          action={async () => {
            const next = await call(cancelMemberEvent, { params: { eventId: event.id } });
            setCancelling(false);
            saved(next, 'The event is cancelled.');
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadEvent, useParam('eventId'));
  return (
    <WhenLoaded state={state} label="Loading the event" retry={retry}>
      {(event) => <EventView key={event.id} initial={event} />}
    </WhenLoaded>
  );
}

export default function EventPage() {
  return (
    <Gate permission="membership.records.read" title="Event for members">
      <Loaded />
    </Gate>
  );
}
