// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Members' events: those to come, with what a place costs this member, and
// the ones they have been to, each a step away from their development record.

import { wordingKeySchema } from '@pixel-scientists/domain/platform';
import {
  bookMyPlace,
  cancelMyPlace,
  formatDay,
  formatPrice,
  formatWhen,
  listMyEvents,
} from '@pixel-scientists/membership/contracts';
import type { MyEvent, MyEvents, MyPlace } from '@pixel-scientists/membership/contracts';
import {
  AddToCalendar,
  Button,
  Dialog,
  EmptyState,
  Link,
  RadioGroup,
  Tag,
  buttonLook,
  useWording,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../api.ts';
import { Block, Paragraphs } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { AskFirst, Card, OwnScreen, Said, useChange } from '../own/parts.tsx';
import type { Change } from '../own/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { MEMBER_EVENTS_PATH, MY_MEMBERSHIP_PATH, logEventPath } from '../paths.ts';
import { MemberPage } from './parts.tsx';

const readEvents = () => callApi(listMyEvents, {});

/** What the organisation calls a kind of event; one Fairfold does not ship shows as it is stored. */
function useKindWord(): (kind: string) => string {
  const word = useWording();
  return (kind) => {
    const key = wordingKeySchema.safeParse(`event_kind.${kind}`);
    return key.success ? word(key.data) : kind;
  };
}

type BookAs = MyEvent['bookAs'][number];

/** Taking a place: straight away for one membership, and which one first for more. */
function Book({
  event,
  currency,
  change,
}: {
  event: MyEvent;
  currency: string;
  change: Change<MyEvents>;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(event.bookAs[0]?.memberId ?? '');
  const chosen = event.bookAs.find(({ memberId }) => memberId === key);
  if (chosen === undefined) return null;
  const cost = ({ priceMinor }: BookAs) => formatPrice(priceMinor, currency);
  return (
    <>
      <Button
        variant="primary"
        className="w-full sm:w-auto"
        onClick={() => {
          setOpen(true);
        }}
      >
        Book a place <span className="sr-only">at {event.title}</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!change.pending) setOpen(next);
        }}
        title={`Book a place at ${event.title}?`}
        description={
          chosen.priceMinor === 0
            ? `${formatWhen(event)}. A place is free for you.`
            : `${formatWhen(event)}. A place costs you ${cost(chosen)}, and we will show you how to pay.`
        }
        actions={
          <>
            <Button
              variant="primary"
              aria-disabled={change.pending || undefined}
              onClick={() => {
                void change
                  .run(
                    () =>
                      callApi(bookMyPlace, {
                        params: { eventId: event.id },
                        body: { memberId: chosen.memberId },
                      }),
                    `You have a place at ${event.title}.`,
                  )
                  .then(() => {
                    setOpen(false);
                  });
              }}
            >
              Book my place
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setOpen(false);
              }}
            >
              Not now
            </Button>
          </>
        }
      >
        {event.bookAs.length > 1 && (
          <RadioGroup
            legend="Which membership is it for?"
            name={`book-${event.id}`}
            value={key}
            onValueChange={setKey}
            options={event.bookAs.map((as) => ({
              value: as.memberId,
              label: as.name ?? 'Your membership',
              hint: cost(as),
            }))}
          />
        )}
      </Dialog>
    </>
  );
}

/** What someone with a place reads: what is to pay, how to join, and the way out of it. */
function Place({
  event,
  place,
  change,
}: {
  event: MyEvent;
  place: MyPlace;
  change: Change<MyEvents>;
}) {
  const { charge } = place;
  return (
    <>
      {place.organisation !== null && (
        <p className="text-body text-muted">{`Booked through ${place.organisation}.`}</p>
      )}
      {charge?.status === 'open' && (
        <p className="max-w-prose text-body text-ink">
          {`There is ${formatPrice(charge.owedMinor, charge.currency)} to pay by ${formatDay(charge.dueOn)}. `}
          <Link to={MY_MEMBERSHIP_PATH}>See how to pay</Link>
        </p>
      )}
      {!event.over && event.joiningWords !== '' && (
        <div className="flex flex-col gap-2">
          <h4 className="text-body font-semibold text-ink">Joining</h4>
          <Paragraphs text={event.joiningWords} />
        </div>
      )}
      {!event.over && !event.cancelled && (
        <AddToCalendar
          entries={[
            {
              id: `member-event-${event.id}`,
              title: event.title,
              when: event,
              place: event.place,
              notes: event.joiningWords,
              to: MEMBER_EVENTS_PATH,
            },
          ]}
          about={event.title}
          className="w-full sm:w-auto"
        />
      )}
      {place.canCancel && (
        <div>
          <AskFirst
            label="Give up my place"
            about={`at ${event.title}`}
            title={`Give up your place at ${event.title}?`}
            description="Someone else can then book it. If you have not paid, there is nothing to pay."
            confirm="Give up my place"
            keep="Keep my place"
            pending={change.pending}
            action={() =>
              change.run(
                () => callApi(cancelMyPlace, { params: { eventId: event.id } }),
                `You have given up your place at ${event.title}.`,
              )
            }
          />
        </div>
      )}
    </>
  );
}

const leftWords = (left: number): string =>
  left === 0 ? 'Full' : left === 1 ? '1 place left' : `${String(left)} places left`;

function Coming({
  event,
  currency,
  change,
}: {
  event: MyEvent;
  currency: string;
  change: Change<MyEvents>;
}) {
  const kindWord = useKindWord();
  const { mine, placesLeft } = event;
  const prices = [...new Set(event.bookAs.map(({ priceMinor }) => priceMinor))];
  return (
    <Card>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <h3 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {event.title}
        </h3>
        <p className="text-body font-medium text-ink">{formatWhen(event)}</p>
        <p className="text-body text-muted [overflow-wrap:anywhere]">
          {[kindWord(event.kind), event.place].filter((text) => text !== '').join(', ')}
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {event.cancelled && <Tag tone="danger">Cancelled</Tag>}
          {!event.cancelled && mine !== null && <Tag tone="success">You have a place</Tag>}
          {!event.cancelled && mine === null && placesLeft !== null && (
            <Tag tone={placesLeft === 0 ? 'neutral' : 'info'}>{leftWords(placesLeft)}</Tag>
          )}
        </div>
      </div>
      {event.description !== '' && (
        <div className="flex flex-col gap-3">
          <Paragraphs text={event.description} />
        </div>
      )}
      {mine !== null ? (
        <Place event={event} place={mine} change={change} />
      ) : event.bookAs.length > 0 ? (
        <div className="flex flex-col gap-3 border-t border-divider pt-4">
          <p className="text-body text-ink">
            {[
              prices.length === 1 && prices[0] !== undefined
                ? prices[0] === 0
                  ? 'Free for you.'
                  : `${formatPrice(prices[0], currency)} for you.`
                : '',
              event.closesOn === null ? '' : `Book by ${formatDay(event.closesOn)}.`,
            ]
              .filter((text) => text !== '')
              .join(' ')}
          </p>
          <div>
            <Book event={event} currency={currency} change={change} />
          </div>
        </div>
      ) : (
        !event.cancelled &&
        placesLeft !== 0 && <p className="text-body text-muted">Booking has closed.</p>
      )}
    </Card>
  );
}

function Past({ event }: { event: MyEvent }) {
  const word = useWording();
  const { mine } = event;
  const came = mine?.attendance ?? null;
  return (
    <li className="flex flex-col items-start gap-1 py-4">
      <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{event.title}</h3>
      <p className="text-body text-muted">
        {[
          formatWhen(event),
          event.cancelled ? 'Cancelled' : came === null ? '' : word(`attendance.${came}`),
        ]
          .filter((text) => text !== '')
          .join(', ')}
      </p>
      {mine?.canLog === true && (
        <Link to={logEventPath(event.id)} className={standaloneLink}>
          Add to your development record
          <span className="sr-only">{`: ${event.title}`}</span>
        </Link>
      )}
      {mine?.logged === true && <p className="text-body text-muted">In your development record.</p>}
    </li>
  );
}

function Events({ first }: { first: MyEvents }) {
  const change = useChange(first);
  const { coming, past, currency } = change.data;
  if (coming.length === 0 && past.length === 0) {
    return (
      <EmptyState
        title="There are no events for you to book"
        action={
          <Link to={MY_MEMBERSHIP_PATH} {...buttonLook('secondary', 'w-full sm:w-auto')}>
            See your membership
          </Link>
        }
      >
        <p>Members who are up to date can book events here once there are some.</p>
      </EmptyState>
    );
  }
  return (
    <>
      <Said said={change.said} />
      <Block title="To come">
        {coming.length === 0 ? (
          <p className="text-body text-ink">There are no events to come at the moment.</p>
        ) : (
          <ul role="list" className="flex flex-col gap-4">
            {coming.map((event) => (
              <Coming key={event.id} event={event} currency={currency} change={change} />
            ))}
          </ul>
        )}
      </Block>
      {past.length > 0 && (
        <Block title="Those you had a place at">
          <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
            {past.map((event) => (
              <Past key={event.id} event={event} />
            ))}
          </ul>
        </Block>
      )}
    </>
  );
}

function YourEvents() {
  const { read, retry } = useRead(readEvents);
  return (
    <MemberPage title="Members' events" read={read} retry={retry}>
      {(events) => <Events first={events} />}
    </MemberPage>
  );
}

export default function EventsPage() {
  return (
    <OwnScreen>
      <YourEvents />
    </OwnScreen>
  );
}
