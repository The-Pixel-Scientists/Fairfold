// SPDX-License-Identifier: AGPL-3.0-or-later

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber, messages } from '@pixel-scientists/domain/platform';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Select,
  Textarea,
  useLeaveGuard,
  useNavigate,
  useSubmit,
  useTenantToday,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { createEvent, eventKinds, MAX_EVENT_DESCRIPTION, updateEvent } from '../contracts/index.ts';
import type { Event, EventChoices, EventKind } from '../contracts/index.ts';
import { useEventKindWord } from './eventWords.ts';
import { LinkButton } from './Page.tsx';
import { EVENTS_PATH, eventPath } from './paths.ts';
import { naming, topField } from './problems.ts';

/** The form's boxes, first first. */
const FIELDS = [
  'title',
  'kind',
  'startsOn',
  'endsOn',
  'place',
  'capacity',
  'programmeId',
  'registrationFormId',
  'description',
];

interface Draft {
  title: string;
  kind: string;
  startsOn: string;
  endsOn: string;
  place: string;
  capacity: string;
  programmeId: string;
  registrationFormId: string;
  description: string;
}

const draftOf = (event: Event | undefined, today: string): Draft => ({
  title: event?.title ?? '',
  kind: event?.kind ?? '',
  startsOn: event?.startsOn ?? today,
  endsOn: event?.endsOn ?? '',
  place: event?.place ?? '',
  capacity: event?.capacity === null || event === undefined ? '' : String(event.capacity),
  programmeId: event?.programmeId ?? '',
  registrationFormId: event?.registrationFormId ?? '',
  description: event?.description ?? '',
});

/** Makes an event or, given one, changes it, then opens the event's page. */
export function EventForm({ event, choices }: { event?: Event; choices: EventChoices }) {
  const navigate = useNavigate();
  const kindWord = useEventKindWord();
  const today = useTenantToday();
  const [initial] = useState(() => draftOf(event, today));
  const [draft, setDraft] = useState(initial);
  const [savedId, setSavedId] = useState<string | null>(null);
  useLeaveGuard(savedId === null && JSON.stringify(draft) !== JSON.stringify(initial));

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (savedId !== null) navigate(eventPath(savedId));
  }, [savedId, navigate]);

  const set = (key: keyof Draft) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };

  // A form linked to an archived form keeps showing it, so saving does not drop the link.
  const forms =
    event?.registrationForm !== null &&
    event?.registrationForm !== undefined &&
    !choices.registrationForms.some(({ id }) => id === event.registrationFormId)
      ? [...choices.registrationForms, event.registrationForm]
      : choices.registrationForms;

  const opened = useOpened(event);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const kind = eventKinds.find((value) => value === draft.kind);
      const capacity = draft.capacity.trim() === '' ? null : Number(draft.capacity.trim());
      const problems = [
        ...(kind === undefined
          ? [{ field: 'kind', message: 'Choose what kind of event it is.' }]
          : []),
        ...(capacity !== null && (!Number.isInteger(capacity) || capacity < 1)
          ? [
              {
                field: 'capacity',
                message: 'Enter the number of places as a whole number from 1, or leave it empty.',
              },
            ]
          : []),
      ];
      if (problems.length > 0) {
        throw new ProblemError(400, messages.fixFields, { errors: problems });
      }
      const body = {
        title: draft.title,
        kind: kind as EventKind,
        startsOn: draft.startsOn,
        endsOn: draft.endsOn === '' ? null : draft.endsOn,
        place: draft.place,
        description: draft.description,
        capacity,
        programmeId: draft.programmeId === '' ? null : draft.programmeId,
        registrationFormId: draft.registrationFormId === '' ? null : draft.registrationFormId,
      };
      setSavedId(
        event === undefined
          ? (await call(createEvent, { body })).id
          : (
              await opened((options) =>
                call(updateEvent, { params: { eventId: event.id }, body }, options),
              )
            ).id,
      );
    }),
  );

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="title" label="Title" error={form.errorFor('title')}>
        <Input
          value={draft.title}
          autoComplete="off"
          onChange={(change) => {
            set('title')(change.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id="kind" label="Kind of event" error={form.errorFor('kind')}>
        <Select
          value={draft.kind}
          onChange={(change) => {
            set('kind')(change.currentTarget.value);
          }}
        >
          <option value="">Choose one</option>
          {eventKinds.map((kind) => (
            <option key={kind} value={kind}>
              {kindWord(kind)}
            </option>
          ))}
        </Select>
      </FormField>
      <div className="grid gap-5 sm:grid-cols-2">
        <FormField id="startsOn" label="First day" error={form.errorFor('startsOn')}>
          <Input
            type="date"
            value={draft.startsOn}
            onChange={(change) => {
              set('startsOn')(change.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="endsOn"
          label="Last day (optional)"
          hint="Leave empty for an event on one day."
          error={form.errorFor('endsOn')}
        >
          <Input
            type="date"
            value={draft.endsOn}
            onChange={(change) => {
              set('endsOn')(change.currentTarget.value);
            }}
          />
        </FormField>
      </div>
      <FormField
        id="place"
        label="Where (optional)"
        hint="A venue and town, or say it is online."
        error={form.errorFor('place')}
      >
        <Input
          value={draft.place}
          autoComplete="off"
          onChange={(change) => {
            set('place')(change.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="capacity"
        label="Places (optional)"
        hint="How many people can come. Leave empty for no limit."
        error={form.errorFor('capacity')}
      >
        <Input
          inputMode="numeric"
          className="max-w-32"
          value={draft.capacity}
          onChange={(change) => {
            set('capacity')(change.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="programmeId"
        label="Programme (optional)"
        hint="The programme the event is part of, so it shows with that programme's work."
        error={form.errorFor('programmeId')}
      >
        <Select
          value={draft.programmeId}
          onChange={(change) => {
            set('programmeId')(change.currentTarget.value);
          }}
        >
          <option value="">No programme</option>
          {choices.programmes.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id="registrationFormId"
        label="Registration form (optional)"
        hint={
          forms.length === 0
            ? 'Make a form of the registration kind in Forms to take sign-ups online.'
            : 'People who sign in and send this form can be added as registered in one go.'
        }
        error={form.errorFor('registrationFormId')}
      >
        <Select
          value={draft.registrationFormId}
          onChange={(change) => {
            set('registrationFormId')(change.currentTarget.value);
          }}
        >
          <option value="">No registration form</option>
          {forms.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id="description"
        label="Description (optional)"
        hint={`What it is for and who it is for, up to ${formatNumber(MAX_EVENT_DESCRIPTION)} characters. Do not write about any one person here.`}
        error={form.errorFor('description')}
      >
        <Textarea
          rows={6}
          value={draft.description}
          onChange={(change) => {
            set('description')(change.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {event === undefined ? 'Make event' : 'Save changes'}
        </Button>
        <LinkButton to={event === undefined ? EVENTS_PATH : eventPath(event.id)}>Cancel</LinkButton>
      </div>
    </form>
  );
}
