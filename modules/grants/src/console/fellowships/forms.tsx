// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms on a fellowship's page (#119). Each saves on its own and hands
// back the whole fellowship, so every part of the page shows what was saved.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  CurrencyInput,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  PickerFrame,
  Select,
  Textarea,
  useSubmit,
  useWording,
} from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import { refuseFields, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  addDays,
  addFellowshipPerson,
  changeFellowship,
  changeFellowshipPerson,
  daysFrom,
  fellowshipOutcomeKeys,
  fellowshipReasonKeys,
  fellowshipRoleKeys,
  layOutStipend,
  planFellowshipReviews,
  recordFellowshipReview,
  reviewDates,
  setFellowship,
  stipendEvery,
  stipendInstalments,
} from '../../contracts/index.ts';
import type {
  FellowshipChange,
  FellowshipChangeInput,
  FellowshipDetail,
  FellowshipPerson,
  FellowshipReview,
  FellowshipView,
  StipendEvery,
} from '../../contracts/index.ts';
import { countOf, formatDate } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { PartyPicker } from '../partners/PartyPicker.tsx';
import type { Found } from '../partners/PartyPicker.tsx';
import { naming, topField } from '../programme/problems.ts';
import { useFellowshipWord } from './words.ts';

export interface FormProps {
  readonly submissionId: string;
  readonly onSaved: (view: FellowshipView, said: string) => void;
  readonly onCancel: () => void;
}

/** The id of the control a field of the request is typed in. */
const boxId = (field: string) => `fellowship-${field}`;

function useFellowshipForm(
  fields: readonly string[],
  save: () => Promise<FellowshipView>,
  onSaved: FormProps['onSaved'],
  said: string,
): UseSubmit {
  return useSubmit(
    fields.map(boxId),
    naming(
      (field) => boxId(topField(field)),
      async () => {
        onSaved(await save(), said);
      },
    ),
  );
}

function FormFrame({
  label,
  form,
  submit,
  onCancel,
  extra,
  children,
}: {
  label: string;
  form: UseSubmit;
  submit: string;
  onCancel: () => void;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <form
      noValidate
      aria-label={label}
      onSubmit={form.onSubmit}
      className="flex flex-col gap-4 rounded-lg border border-divider p-4"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {children}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {submit}
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
        {extra}
      </div>
    </form>
  );
}

/** Someone or somewhere chosen from CRM, with a way to choose again. */
function Chosen({
  label,
  hint,
  kind,
  field,
  chosen,
  error,
  onChange,
}: {
  label: string;
  hint: string;
  kind: 'party.organisation' | 'party.person';
  field: string;
  chosen: Found | null;
  error?: string | undefined;
  onChange: (found: Found | null) => void;
}) {
  return (
    <PickerFrame id={boxId(field)} error={error}>
      {chosen === null ? (
        <PartyPicker label={label} hint={hint} kind={kind} onPick={onChange} />
      ) : (
        <p className="flex flex-wrap items-center gap-3 text-body">
          <span>
            {label}: <strong className="font-medium">{chosen.label}</strong>
          </span>
          <Button
            variant="quiet"
            onClick={() => {
              onChange(null);
            }}
          >
            Choose another
          </Button>
        </p>
      )}
    </PickerFrame>
  );
}

function WordSelect({
  field,
  label,
  kind,
  keys,
  value,
  onChange,
  hint,
}: {
  field: string;
  label: string;
  kind: 'role' | 'outcome' | 'reason';
  keys: readonly string[];
  value: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  const word = useFellowshipWord();
  return (
    <FormField id={boxId(field)} label={label} hint={hint} className="w-full max-w-sm">
      <Select
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        {keys.map((key) => (
          <option key={key} value={key}>
            {word(kind, key)}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

const nameOrGone = (name: string) => (name === '' ? 'Name gone' : name);

/** Sets a fellowship up, or changes what may change after that. */
export function DetailsForm({
  submissionId,
  view,
  onSaved,
  onCancel,
}: FormProps & { view: FellowshipView }) {
  const words = useWording();
  const before = view.fellowship;
  const host = before === null ? view.suggestedHost : before.host;
  const [title, setTitle] = useState(before?.title ?? '');
  const [hostOrganisation, setHost] = useState<Found | null>(
    host === null ? null : { id: host.id, label: nameOrGone(host.name) },
  );
  const [startsOn, setStartsOn] = useState<string | null>(before?.startsOn ?? null);
  const [endsOn, setEndsOn] = useState<string | null>(before?.endsOn ?? null);
  const [timePercent, setTimePercent] = useState(String(before?.timePercent ?? 100));
  const [cohort, setCohort] = useState(before?.cohort ?? '');
  const opened = useOpened({ updatedAt: view.updatedAt ?? null });
  const datesFixed = (before?.changes.length ?? 0) > 0;
  const form = useFellowshipForm(
    ['title', 'hostOrganisationId', 'startsOn', 'endsOn', 'timePercent', 'cohort'],
    () => {
      const body = {
        title,
        hostOrganisationId: hostOrganisation?.id ?? null,
        startsOn: startsOn ?? '',
        endsOn: endsOn ?? '',
        timePercent: Number(timePercent),
        cohort,
      };
      return opened((options) => call(setFellowship, { params: { submissionId }, body }, options));
    },
    onSaved,
    before === null ? 'The fellowship is set up.' : 'The details are saved.',
  );
  return (
    <FormFrame
      label={before === null ? 'Set up the fellowship' : 'Change the details'}
      form={form}
      submit={before === null ? 'Set up the fellowship' : 'Save the details'}
      onCancel={onCancel}
    >
      <FormField
        id={boxId('title')}
        label="Title (optional)"
        hint="What the fellow is working on."
        error={form.errorFor(boxId('title'))}
      >
        <Input
          value={title}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
        />
      </FormField>
      <Chosen
        label={words('fellowship.host')}
        hint="Search CRM for an organisation by name. Leave it empty if they work independently."
        kind="party.organisation"
        field="hostOrganisationId"
        chosen={hostOrganisation}
        error={form.errorFor(boxId('hostOrganisationId'))}
        onChange={setHost}
      />
      {datesFixed ? (
        <p className="text-body text-muted">
          The dates have changed since the fellowship was set up, so they now move only by recording
          another change.
        </p>
      ) : (
        <>
          <DateInput
            legend="First day"
            id={boxId('startsOn')}
            error={form.errorFor(boxId('startsOn'))}
            value={startsOn}
            onChange={setStartsOn}
          />
          <DateInput
            legend="Last day"
            id={boxId('endsOn')}
            error={form.errorFor(boxId('endsOn'))}
            value={endsOn}
            onChange={setEndsOn}
          />
        </>
      )}
      <FormField
        id={boxId('timePercent')}
        label="Hours, as a percentage of full time"
        hint="100 for full time, 50 for half."
        error={form.errorFor(boxId('timePercent'))}
        className="w-full max-w-sm"
      >
        <Input
          inputMode="numeric"
          value={timePercent}
          onChange={(event) => {
            setTimePercent(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id={boxId('cohort')}
        label="Cohort"
        hint="Who they started with. Left empty, the year the fellowship starts."
        error={form.errorFor(boxId('cohort'))}
        className="w-full max-w-sm"
      >
        <Input
          value={cohort}
          onChange={(event) => {
            setCohort(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormFrame>
  );
}

/** Adds someone who supports the fellow, or changes when and how they do. */
export function PersonForm({
  submissionId,
  fellowship,
  person,
  onSaved,
  onCancel,
}: FormProps & { fellowship: FellowshipDetail; person: FellowshipPerson | null }) {
  const [chosen, setChosen] = useState<Found | null>(null);
  const [role, setRole] = useState<string>(person?.role ?? fellowshipRoleKeys[0]);
  const [startsOn, setStartsOn] = useState<string | null>(person?.startsOn ?? fellowship.startsOn);
  const [endsOn, setEndsOn] = useState<string | null>(person?.endsOn ?? null);
  const known = role as (typeof fellowshipRoleKeys)[number];
  const opened = useOpened(person && { updatedAt: person.updatedAt ?? null });
  const form = useFellowshipForm(
    ['personId', 'role', 'startsOn', 'endsOn'],
    () => {
      if (person === null && chosen === null) {
        refuseFields([{ field: 'personId', message: 'Choose the person.' }]);
      }
      return person === null
        ? call(addFellowshipPerson, {
            params: { submissionId },
            body: { personId: chosen?.id ?? '', role: known, startsOn: startsOn ?? '' },
          })
        : opened((options) =>
            call(
              changeFellowshipPerson,
              {
                params: { submissionId, fellowshipPersonId: person.id },
                body: {
                  role: known,
                  startsOn: startsOn ?? '',
                  endsOn: endsOn === '' ? null : endsOn,
                },
              },
              options,
            ),
          );
    },
    onSaved,
    person === null ? 'The person is added.' : 'The change is saved.',
  );
  const name = person === null ? '' : nameOrGone(person.person.name);
  return (
    <FormFrame
      label={person === null ? 'Add a person' : `Change ${name}`}
      form={form}
      submit={person === null ? 'Add the person' : 'Save the change'}
      onCancel={onCancel}
    >
      {person === null && (
        <Chosen
          label="Person"
          hint="Search CRM for a person by name."
          kind="party.person"
          field="personId"
          chosen={chosen}
          error={form.errorFor(boxId('personId'))}
          onChange={setChosen}
        />
      )}
      <WordSelect
        field="role"
        label="Role"
        kind="role"
        keys={fellowshipRoleKeys}
        value={role}
        onChange={setRole}
      />
      <DateInput
        legend="First day in the role"
        id={boxId('startsOn')}
        error={form.errorFor(boxId('startsOn'))}
        value={startsOn}
        onChange={setStartsOn}
      />
      {person !== null && (
        <DateInput
          legend="Last day in the role (optional)"
          id={boxId('endsOn')}
          hint="Fill this in when they stop, so the record keeps who supported the fellow and when."
          error={form.errorFor(boxId('endsOn'))}
          value={endsOn}
          onChange={setEndsOn}
        />
      )}
    </FormFrame>
  );
}

/** Plans one review, or the whole set through the fellowship. */
export function ReviewsForm({
  submissionId,
  fellowship,
  onSaved,
  onCancel,
}: FormProps & { fellowship: FellowshipDetail }) {
  const [every, setEvery] = useState('6');
  const [title, setTitle] = useState('Progress review');
  const [dueOn, setDueOn] = useState<string | null>(null);
  const spread = every === 'once' ? [] : reviewDates(fellowship, Number(every));
  const reviews =
    every === 'once'
      ? [{ title, dueOn: dueOn ?? '' }]
      : spread.map((day, index) => ({
          title: spread.length === 1 ? title : `${title} ${String(index + 1)}`,
          dueOn: day,
        }));
  const form = useFellowshipForm(
    ['every', 'title', 'dueOn'],
    () => call(planFellowshipReviews, { params: { submissionId }, body: { reviews } }),
    onSaved,
    reviews.length === 1 ? 'The review is planned.' : 'The reviews are planned.',
  );
  // The request names a review by its place; the one date typed here has one box.
  const problem = form.errors[0]?.message;
  return (
    <FormFrame
      label="Plan reviews"
      form={form}
      submit={
        reviews.length === 1 ? 'Plan the review' : `Plan ${countOf(reviews.length, 'review')}`
      }
      onCancel={onCancel}
    >
      <FormField id={boxId('every')} label="How often" className="w-full max-w-sm">
        <Select
          value={every}
          onChange={(event) => {
            setEvery(event.currentTarget.value);
          }}
        >
          <option value="3">Every 3 months</option>
          <option value="6">Every 6 months</option>
          <option value="12">Every year</option>
          <option value="once">Once, on a day you choose</option>
        </Select>
      </FormField>
      <FormField id={boxId('title')} label="Title" className="w-full max-w-sm">
        <Input
          value={title}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
        />
      </FormField>
      {every === 'once' ? (
        <DateInput
          legend="Due"
          id={boxId('dueOn')}
          error={problem}
          value={dueOn}
          onChange={setDueOn}
        />
      ) : (
        <p className="text-body text-muted">
          {spread.map(formatDate).join(', ')}. The last falls on the final day.
        </p>
      )}
    </FormFrame>
  );
}

/** Records a review as held, for good. */
export function OutcomeForm({
  submissionId,
  review,
  today,
  onSaved,
  onCancel,
}: FormProps & { review: FellowshipReview; today: string }) {
  const [heldOn, setHeldOn] = useState<string | null>(today);
  const [outcome, setOutcome] = useState<string>(fellowshipOutcomeKeys[0]);
  const [note, setNote] = useState('');
  const form = useFellowshipForm(
    ['heldOn', 'outcome', 'note'],
    () =>
      call(recordFellowshipReview, {
        params: { submissionId, fellowshipReviewId: review.id },
        body: {
          heldOn: heldOn ?? '',
          outcome: outcome as (typeof fellowshipOutcomeKeys)[number],
          note,
        },
      }),
    onSaved,
    'The review is recorded.',
  );
  return (
    <FormFrame
      label={`Record ${review.title}`}
      form={form}
      submit="Record the review"
      onCancel={onCancel}
    >
      <p className="text-body text-muted">A review cannot be changed once it is recorded.</p>
      <DateInput
        legend="Held on"
        id={boxId('heldOn')}
        error={form.errorFor(boxId('heldOn'))}
        value={heldOn}
        onChange={setHeldOn}
      />
      <WordSelect
        field="outcome"
        label="How it went"
        hint="The fellow sees this."
        kind="outcome"
        keys={fellowshipOutcomeKeys}
        value={outcome}
        onChange={setOutcome}
      />
      <FormField
        id={boxId('note')}
        label="Note (optional)"
        hint="For your team. The fellow does not see it here, but it is theirs if they ask for their data."
        error={form.errorFor(boxId('note'))}
      >
        <Textarea
          rows={4}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormFrame>
  );
}

const changeForms = {
  extension: {
    label: 'Extend the fellowship',
    submit: 'Extend',
    said: 'The fellowship is extended.',
    reason: 'more_time',
  },
  pause: {
    label: 'Pause the fellowship',
    submit: 'Pause',
    said: 'The pause is recorded.',
    reason: 'agreed_leave',
  },
  return: {
    label: 'Record the return',
    submit: 'Record the return',
    said: 'The return is recorded.',
    reason: 'agreed_leave',
  },
  early_end: {
    label: 'End the fellowship early',
    submit: 'End it early',
    said: 'The new last day is recorded.',
    reason: 'new_role',
  },
} as const;

/** Extends, pauses, resumes or ends a fellowship early. Money already scheduled stays as it is. */
export function ChangeForm({
  submissionId,
  fellowship,
  kind,
  pause,
  today,
  onSaved,
  onCancel,
}: FormProps & {
  fellowship: FellowshipDetail;
  kind: FellowshipChange['kind'];
  /** The pause a return would end. */
  pause: FellowshipChange | undefined;
  today: string;
}) {
  const words = changeForms[kind];
  const [reason, setReason] = useState<string>(
    kind === 'return' && pause !== undefined ? pause.reason : words.reason,
  );
  const [effectiveOn, setEffectiveOn] = useState<string | null>(today);
  const [expectedBackOn, setExpectedBackOn] = useState<string | null>(null);
  const [typedEnd, setTypedEnd] = useState<string | null>(null);
  // A return usually moves the end on by as long as the fellow was away.
  const away =
    kind === 'return' && pause !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(effectiveOn ?? '')
      ? Math.max(0, daysFrom(pause.effectiveOn, effectiveOn ?? ''))
      : 0;
  const suggestedEnd = kind === 'return' ? addDays(fellowship.endsOn, away) : null;
  const endsOn = typedEnd ?? suggestedEnd;
  const form = useFellowshipForm(
    ['effectiveOn', 'expectedBackOn', 'endsOn', 'reason'],
    () => {
      const key = reason as (typeof fellowshipReasonKeys)[number];
      const day = effectiveOn ?? '';
      const bodies: Record<FellowshipChange['kind'], FellowshipChangeInput> = {
        extension: { kind: 'extension', reason: key, endsOn: endsOn ?? '' },
        pause: {
          kind: 'pause',
          reason: key,
          effectiveOn: day,
          expectedBackOn: expectedBackOn === '' ? null : expectedBackOn,
        },
        return: { kind: 'return', reason: key, effectiveOn: day, endsOn: endsOn ?? '' },
        early_end: { kind: 'early_end', reason: key, endsOn: endsOn ?? '' },
      };
      return call(changeFellowship, { params: { submissionId }, body: bodies[kind] });
    },
    onSaved,
    words.said,
  );
  return (
    <FormFrame label={words.label} form={form} submit={words.submit} onCancel={onCancel}>
      {(kind === 'pause' || kind === 'return') && (
        <DateInput
          legend={kind === 'pause' ? 'First day away' : 'First day back'}
          id={boxId('effectiveOn')}
          error={form.errorFor(boxId('effectiveOn'))}
          value={effectiveOn}
          onChange={setEffectiveOn}
        />
      )}
      {kind === 'pause' && (
        <DateInput
          legend="Expected back (optional)"
          id={boxId('expectedBackOn')}
          error={form.errorFor(boxId('expectedBackOn'))}
          value={expectedBackOn}
          onChange={setExpectedBackOn}
        />
      )}
      {kind !== 'pause' && (
        <DateInput
          legend="New last day"
          id={boxId('endsOn')}
          hint={
            kind === 'return'
              ? `It was ${formatDate(fellowship.endsOn)}. This adds the ${countOf(away, 'day')} away; change it if you agreed something else.`
              : `It is ${formatDate(fellowship.endsOn)} now.`
          }
          error={form.errorFor(boxId('endsOn'))}
          value={endsOn}
          onChange={setTypedEnd}
        />
      )}
      <p className="text-body text-muted">
        The fellow gets an email with the new dates, without the reason.
        {kind === 'early_end' && ' Reviews planned for after the new last day are called off.'}
      </p>
      <WordSelect
        field="reason"
        label="Reason"
        hint="A broad reason is enough. Do not record health or family details here."
        kind="reason"
        keys={fellowshipReasonKeys}
        value={reason}
        onChange={setReason}
      />
    </FormFrame>
  );
}

/** Pence from what CurrencyInput gives, or NaN for the server to name. */
const minorOf = (value: unknown) =>
  typeof value === 'object' && value !== null && 'amountMinor' in value
    ? Number(value.amountMinor)
    : Number.NaN;

/** Adds equal instalments to the award's payment schedule, showing them first. */
export function StipendForm({
  submissionId,
  fellowship,
  stipend,
  onSaved,
  onCancel,
}: FormProps & { fellowship: FellowshipDetail; stipend: FellowshipView['stipend'] }) {
  const left = Math.max(0, (stipend.awardMinor ?? 0) - stipend.scheduledMinor);
  const { currency } = stipend;
  const [total, setTotal] = useState<unknown>({ amountMinor: left, currency });
  const [firstOn, setFirstOn] = useState<string | null>(fellowship.startsOn);
  const [every, setEvery] = useState<StipendEvery>(3);
  const totalMinor = minorOf(total);
  const instalments =
    Number.isSafeInteger(totalMinor) && /^\d{4}-\d{2}-\d{2}$/.test(firstOn ?? '')
      ? stipendInstalments(totalMinor, firstOn ?? '', fellowship.endsOn, every)
      : [];
  const [first] = instalments;
  const last = instalments.at(-1);
  const form = useFellowshipForm(
    ['totalMinor', 'firstOn', 'everyMonths'],
    () =>
      call(layOutStipend, {
        params: { submissionId },
        body: { totalMinor, firstOn: firstOn ?? '', everyMonths: every },
      }),
    onSaved,
    'The instalments are on the payment schedule.',
  );
  return (
    <FormFrame
      label="Lay out the instalments"
      form={form}
      submit="Add to the payment schedule"
      onCancel={onCancel}
    >
      <FormField
        id={boxId('totalMinor')}
        label="Total to divide"
        hint={`${pounds(left, currency)} of the award is not scheduled yet.`}
        error={form.errorFor(boxId('totalMinor'))}
        className="w-56"
      >
        <CurrencyInput value={total} onChange={setTotal} currency={currency} />
      </FormField>
      <DateInput
        legend="First instalment"
        id={boxId('firstOn')}
        error={form.errorFor(boxId('firstOn'))}
        value={firstOn}
        onChange={setFirstOn}
      />
      <FormField
        id={boxId('everyMonths')}
        label="Paid"
        error={form.errorFor(boxId('everyMonths'))}
        className="w-full max-w-sm"
      >
        <Select
          value={String(every)}
          onChange={(event) => {
            setEvery(Number(event.currentTarget.value) as StipendEvery);
          }}
        >
          {Object.entries(stipendEvery).map(([months, words]) => (
            <option key={months} value={months}>
              {words}
            </option>
          ))}
        </Select>
      </FormField>
      {first !== undefined && last !== undefined && (
        <p role="status" className="text-body text-muted">
          {countOf(instalments.length, 'instalment')} of {pounds(first.amountMinor, currency)}
          {last.amountMinor !== first.amountMinor &&
            `, the last ${pounds(last.amountMinor, currency)}`}
          , from {formatDate(first.dueOn)} to {formatDate(last.dueOn)}. Nothing is paid until your
          team approves each payment.
        </p>
      )}
    </FormFrame>
  );
}
