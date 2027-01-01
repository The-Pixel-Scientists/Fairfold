// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An event for members: when and where, how many places there are and what
// one costs, for everyone or for some grades.

import { call } from '@pixel-scientists/domain/api';
import { eventKinds } from '@pixel-scientists/engage/contracts';
import {
  Button,
  Checkbox,
  ErrorSummary,
  Panel,
  useLeaveGuard,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  inCurrency,
  LinkButton,
  minorOf,
  MoneyField,
  naming,
  TextField,
  topField,
  typedNumber,
  useOpened,
} from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { createMemberEvent, membershipMessages, updateMemberEvent } from '../contracts/index.ts';
import type { MemberChoices, MemberEvent, MemberEventInput } from '../contracts/index.ts';
import { eventPath, EVENTS_PATH } from './paths.ts';
import { useEventKindWord } from './words.ts';

const draftOf = (event: MemberEvent | undefined, currency: string) => ({
  title: event?.title ?? '',
  kind: event?.kind ?? '',
  startsOn: event?.startsOn ?? '',
  endsOn: event?.endsOn ?? '',
  startsTime: event?.startsTime ?? '',
  endsTime: event?.endsTime ?? '',
  place: event?.place ?? '',
  description: event?.description ?? '',
  capacity: typeof event?.capacity === 'number' ? String(event.capacity) : '',
  open: event?.open ?? true,
  closesOn: event?.closesOn ?? '',
  price: inCurrency(event?.priceMinor ?? null, currency),
  joiningWords: event?.joiningWords ?? '',
  /** What a place costs a grade with a price of its own, by the grade's id. */
  prices: Object.fromEntries(
    (event?.prices ?? []).map(({ gradeId, priceMinor }) => [
      gradeId,
      inCurrency(priceMinor, currency),
    ]),
  ) as Readonly<Record<string, unknown>>,
});

type Draft = ReturnType<typeof draftOf>;

const orNull = (value: string): string | null => (value === '' ? null : value);

const inputOf = (draft: Draft, choices: MemberChoices): MemberEventInput => ({
  title: draft.title,
  kind: draft.kind as MemberEventInput['kind'],
  startsOn: draft.startsOn,
  endsOn: orNull(draft.endsOn),
  startsTime: orNull(draft.startsTime),
  endsTime: orNull(draft.endsTime),
  place: draft.place,
  description: draft.description,
  capacity: draft.capacity.trim() === '' ? null : typedNumber(draft.capacity),
  open: draft.open,
  closesOn: orNull(draft.closesOn),
  priceMinor: minorOf('priceMinor', draft.price, membershipMessages.money) ?? 0,
  joiningWords: draft.joiningWords,
  prices: choices.grades.flatMap(({ id }) => {
    const priceMinor = minorOf(`price-${id}`, draft.prices[id], membershipMessages.money);
    return priceMinor === null ? [] : [{ gradeId: id, priceMinor }];
  }),
});

export function EventForm({ event, choices }: { event?: MemberEvent; choices: MemberChoices }) {
  const navigate = useNavigate();
  const kindWord = useEventKindWord();
  const [initial] = useState(() => draftOf(event, choices.currency));
  const [draft, setDraft] = useState(initial);
  const [savedTo, setSavedTo] = useState<string | null>(null);
  const opened = useOpened(event);
  useLeaveGuard(savedTo === null && draft !== initial);

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (savedTo !== null) navigate(savedTo);
  }, [savedTo, navigate]);

  const set =
    <K extends keyof Draft>(key: K) =>
    (value: Draft[K]) => {
      setDraft({ ...draft, [key]: value });
    };
  const form = useSubmit(
    [
      'title',
      'kind',
      'startsOn',
      'endsOn',
      'startsTime',
      'endsTime',
      'place',
      'description',
      'joiningWords',
      'capacity',
      'closesOn',
      'priceMinor',
      ...choices.grades.map(({ id }) => `price-${id}`),
      'prices',
    ],
    naming(topField, async () => {
      const body = inputOf(draft, choices);
      const saved =
        event === undefined
          ? await call(createMemberEvent, { body })
          : await opened((options) =>
              call(updateMemberEvent, { params: { eventId: event.id }, body }, options),
            );
      setSavedTo(eventPath(saved.id));
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="What and when">
        <div className="flex flex-col gap-5">
          <TextField
            form={form}
            id="title"
            label="Title"
            value={draft.title}
            onChange={set('title')}
          />
          <ChoiceField
            form={form}
            id="kind"
            label="Kind of event"
            value={draft.kind}
            onChange={set('kind')}
            options={eventKinds.map((value) => ({ value, label: kindWord(value) }))}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              form={form}
              id="startsOn"
              type="date"
              label="Day"
              value={draft.startsOn}
              onChange={set('startsOn')}
            />
            <TextField
              form={form}
              id="endsOn"
              type="date"
              label="Last day, if it is longer (optional)"
              value={draft.endsOn}
              onChange={set('endsOn')}
            />
            <TextField
              form={form}
              id="startsTime"
              type="time"
              label="Starts at (optional)"
              value={draft.startsTime}
              onChange={set('startsTime')}
            />
            <TextField
              form={form}
              id="endsTime"
              type="time"
              label="Ends at (optional)"
              value={draft.endsTime}
              onChange={set('endsTime')}
            />
          </div>
          <TextField
            form={form}
            id="place"
            label="Where (optional)"
            hint="An address, or Online."
            value={draft.place}
            onChange={set('place')}
          />
          <AreaField
            form={form}
            id="description"
            label="About it (optional)"
            hint="Members read this before they book."
            rows={6}
            value={draft.description}
            onChange={set('description')}
          />
          <AreaField
            form={form}
            id="joiningWords"
            label="For people with a place (optional)"
            hint="Such as how to join a call. Only someone who has booked reads it."
            value={draft.joiningWords}
            onChange={set('joiningWords')}
          />
        </div>
      </Panel>
      <Panel title="Booking">
        <div className="flex flex-col gap-5">
          <Checkbox
            label="Members can book on the portal"
            checked={draft.open}
            onCheckedChange={set('open')}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              form={form}
              id="capacity"
              type="number"
              label="Places (optional)"
              hint="Empty means no limit."
              value={draft.capacity}
              onChange={set('capacity')}
            />
            <TextField
              form={form}
              id="closesOn"
              type="date"
              label="Last day to book (optional)"
              hint="Empty means until it starts."
              value={draft.closesOn}
              onChange={set('closesOn')}
            />
          </div>
        </div>
      </Panel>
      <Panel title="What a place costs">
        <div className="flex flex-col gap-5">
          <MoneyField
            form={form}
            id="priceMinor"
            label="Price"
            hint="Empty means free. Someone who has booked already keeps the price they had."
            currency={choices.currency}
            value={draft.price}
            onChange={set('price')}
          />
          <fieldset id="prices" tabIndex={-1} className="flex min-w-0 flex-col gap-4">
            <legend className="mb-1 text-body font-medium text-ink">
              Another price for some grades (optional)
            </legend>
            <p className="text-sm text-muted">
              Leave a grade empty to charge it the price above. Enter 0 to make it free.
            </p>
            <div className="grid gap-5 sm:grid-cols-2">
              {choices.grades.map(({ id, name }) => (
                <MoneyField
                  key={id}
                  form={form}
                  id={`price-${id}`}
                  label={name}
                  currency={choices.currency}
                  value={draft.prices[id] ?? null}
                  onChange={(price) => {
                    set('prices')({ ...draft.prices, [id]: price });
                  }}
                />
              ))}
            </div>
          </fieldset>
        </div>
      </Panel>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {event === undefined ? 'Add event' : 'Save event'}
        </Button>
        <LinkButton to={event === undefined ? EVENTS_PATH : eventPath(event.id)}>Cancel</LinkButton>
      </div>
    </form>
  );
}
