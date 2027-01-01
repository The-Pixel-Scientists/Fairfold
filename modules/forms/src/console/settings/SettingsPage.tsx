// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  NotFoundPage,
  Notice,
  PageHeader,
  RadioGroup,
  SaidNotice,
  Textarea,
  useCan,
  useLoad,
  useTenantTimeZone,
  useWording,
  WhenLoaded,
  zoneWords,
} from '@pixel-scientists/ui';
import type { ErrorSummaryItem } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { SyntheticEvent } from 'react';

import {
  formKinds,
  getForm,
  respondentOptions,
  updateFormSettings,
} from '../../contracts/index.ts';
import type { Form, FormKind, Respondents } from '../../contracts/index.ts';
import { fromUkInput, toUkInput } from '../format.ts';
import { FormsPage, orMissing, useParam } from '../Page.tsx';
import { FORMS_PATH, formPath } from '../paths.ts';
import { kindKeys, monthsWords, respondentWords } from '../words.ts';
import { Actions, Restore } from './Actions.tsx';
import { FormHistory } from './History.tsx';
import { Retention } from './Retention.tsx';

const loadForm = (formId: string) => orMissing(call(getForm, { params: { formId } }));

const UNEXPECTED = 'Something went wrong. Try again.';

/** Where each problem is: the control a server field name such as `body.closesAt` is about. */
function controlOf(field: string): string {
  return `settings-${field.replace(/^body\./, '').split('.')[0] ?? ''}`;
}

/** What a failed call says, by control, in the words of the contract's catalogue. */
function problemsOf(error: unknown): ErrorSummaryItem[] {
  const found = asProblem(error);
  if (found === null) return [{ fieldId: 'settings-title', message: UNEXPECTED }];
  if (found.errors.length === 0) return [{ fieldId: 'settings-title', message: found.detail }];
  return found.errors.map(({ field, message }) => ({ fieldId: controlOf(field), message }));
}

/** The number a box holds, or null when it is empty. Text that is no number is a mistake. */
function placesOf(text: string): number | null | undefined {
  const typed = text.trim();
  if (typed === '') return null;
  return /^\d+$/.test(typed) ? Number(typed) : undefined;
}

const messageAt = (problems: readonly ErrorSummaryItem[], field: string) =>
  problems.find(({ fieldId }) => fieldId === `settings-${field}`)?.message;

/** The time a box holds, as UTC for the API, or null when it is empty. A box with text that is not a time is a mistake. */
function momentOf(local: string, zone: string): string | null | undefined {
  if (local === '') return null;
  return fromUkInput(local, zone) ?? undefined;
}

/** One thing that is on or off, with what it does underneath. */
function Setting({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Checkbox
        id={id}
        label={label}
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="text-body text-muted">
        {hint}
      </p>
    </div>
  );
}

/** Runs a save with when this page's copy of the form was last changed. Every save on the page moves it. */
type Opened = ReturnType<typeof useOpened>;

function Settings({
  form,
  opened,
  onSaved,
}: {
  form: Form;
  opened: Opened;
  onSaved: (form: Form) => void;
}) {
  // Opening and closing times are typed and shown on the funder's own wall clock.
  const zone = useTenantTimeZone();
  const [title, setTitle] = useState(form.title);
  const [description, setDescription] = useState(form.description);
  const word = useWording();
  const [respondents, setRespondents] = useState<Respondents>(form.respondents);
  const [kind, setKind] = useState<FormKind>(form.kind);
  const [opens, setOpens] = useState(toUkInput(form.opensAt, zone));
  const [closes, setCloses] = useState(toUkInput(form.closesAt, zone));
  const [confirmation, setConfirmation] = useState(form.confirmationMessage);
  const [places, setPlaces] = useState(
    form.responseLimit === null ? '' : String(form.responseLimit),
  );
  const [waitingList, setWaitingList] = useState(form.waitingList);
  const [oneEach, setOneEach] = useState(form.oneEach);
  const [closedMessage, setClosedMessage] = useState(form.closedMessage);
  const [sendReceipt, setSendReceipt] = useState(form.sendReceipt);
  const [followUp, setFollowUp] = useState(form.followUp);
  const [problems, setProblems] = useState<{ items: ErrorSummaryItem[]; count: number }>({
    items: [],
    count: 0,
  });
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event: SyntheticEvent) {
    event.preventDefault();
    if (busy) return;
    const opensAt = momentOf(opens, zone);
    const closesAt = momentOf(closes, zone);
    const responseLimit = placesOf(places);
    setSaved('');
    if (opensAt === undefined || closesAt === undefined || responseLimit === undefined) {
      const items: ErrorSummaryItem[] = [
        ...(opensAt === undefined
          ? [{ fieldId: 'settings-opensAt', message: 'Enter a date and a time.' }]
          : []),
        ...(closesAt === undefined
          ? [{ fieldId: 'settings-closesAt', message: 'Enter a date and a time.' }]
          : []),
        ...(responseLimit === undefined
          ? [{ fieldId: 'settings-responseLimit', message: 'Enter a whole number.' }]
          : []),
      ];
      setProblems(({ count }) => ({ items, count: count + 1 }));
      return;
    }
    setBusy(true);
    try {
      onSaved(
        await opened((options) =>
          call(
            updateFormSettings,
            {
              params: { formId: form.id },
              body: {
                title,
                description,
                respondents,
                kind,
                opensAt,
                closesAt,
                confirmationMessage: confirmation,
                responseLimit,
                // Only a form people sign in to answer knows who has answered it, and who to
                // tell when a place comes free.
                waitingList: waitingList && respondents === 'signed_in' && responseLimit !== null,
                oneEach: oneEach && respondents === 'signed_in',
                closedMessage,
                sendReceipt,
                followUp,
              },
            },
            options,
          ),
        ),
      );
      setProblems(({ count }) => ({ items: [], count }));
      setSaved('Settings saved.');
    } catch (error) {
      setProblems(({ count }) => ({ items: problemsOf(error), count: count + 1 }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void save(event)}
      className="flex max-w-2xl flex-col gap-5"
    >
      <ErrorSummary key={problems.count} errors={problems.items} />
      <FormField label="Title" id="settings-title" error={messageAt(problems.items, 'title')}>
        <Input
          value={title}
          maxLength={200}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
      </FormField>
      <FormField
        label="Description"
        optional
        hint="People see this under the title."
        id="settings-description"
        error={messageAt(problems.items, 'description')}
      >
        <Textarea
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
      </FormField>
      <RadioGroup
        legend="What the form is for"
        name="kind"
        id="settings-kind"
        value={kind}
        onValueChange={(value) => {
          setKind(value as FormKind);
        }}
        options={formKinds.map((value) => ({ value, label: word(kindKeys[value]) }))}
        hint="Staff see it in the list of forms, and can show only forms of one kind."
        error={messageAt(problems.items, 'kind')}
      />
      <RadioGroup
        legend="Who can answer"
        name="respondents"
        id="settings-respondents"
        value={respondents}
        onValueChange={(value) => {
          setRespondents(value as Respondents);
        }}
        options={respondentOptions.map((value) => ({ value, label: respondentWords[value] }))}
        hint="Forms that anyone can answer cannot ask for files or answers counted only in totals."
        error={messageAt(problems.items, 'respondents')}
      />
      {(respondents === 'signed_in') !== (form.respondents === 'signed_in') && (
        <Notice tone="info" title="The form’s link will change">
          Once you save, copy the new link from Share and send it to people again. The link you have
          shared so far will no longer open the form.
        </Notice>
      )}
      <FormField
        label="Opens"
        optional
        hint={`In ${zoneWords(zone)}. Leave empty to open when you publish.`}
        id="settings-opensAt"
        error={messageAt(problems.items, 'opensAt')}
      >
        <Input
          type="datetime-local"
          value={opens}
          onChange={(event) => {
            setOpens(event.target.value);
          }}
        />
      </FormField>
      <FormField
        label="Closes"
        optional
        hint={`In ${zoneWords(zone)}. Leave empty to keep the form open.`}
        id="settings-closesAt"
        error={messageAt(problems.items, 'closesAt')}
      >
        <Input
          type="datetime-local"
          value={closes}
          onChange={(event) => {
            setCloses(event.target.value);
          }}
        />
      </FormField>
      <FormField
        label="Places"
        optional
        hint={
          respondents === 'signed_in'
            ? 'How many responses the form takes, such as the seats at an event. Once they are all in, nobody else can answer, unless you keep a waiting list. Spam does not take a place.'
            : 'How many responses the form takes, such as the seats at an event. Once they are all in, nobody else can answer. To keep a waiting list, let only people who sign in answer, so that we can email them. Spam does not take a place.'
        }
        id="settings-responseLimit"
        error={messageAt(problems.items, 'responseLimit')}
      >
        <Input
          inputMode="numeric"
          className="max-w-32"
          value={places}
          onChange={(event) => {
            setPlaces(event.target.value);
          }}
        />
      </FormField>
      {respondents === 'signed_in' && places.trim() !== '' && (
        <Setting
          id="settings-waitingList"
          label="Keep a waiting list once the places are taken"
          hint="People can still answer, and are told that they are waiting. You choose who gets a place that comes free, and they are emailed."
          checked={waitingList}
          onChange={setWaitingList}
        />
      )}
      {respondents === 'signed_in' && (
        <Setting
          id="settings-oneEach"
          label="Take one response from each person"
          hint="Someone who has answered is shown what they said, and cannot answer again."
          checked={oneEach}
          onChange={setOneEach}
        />
      )}
      <FormField
        label="Message once the form is closed or full"
        optional
        hint="People who come too late read this. Say what they can do instead."
        id="settings-closedMessage"
        error={messageAt(problems.items, 'closedMessage')}
      >
        <Textarea
          value={closedMessage}
          onChange={(event) => {
            setClosedMessage(event.target.value);
          }}
        />
      </FormField>
      <FormField
        label="Confirmation message"
        optional
        hint="People see this after they send their answers."
        id="settings-confirmationMessage"
        error={messageAt(problems.items, 'confirmationMessage')}
      >
        <Textarea
          value={confirmation}
          onChange={(event) => {
            setConfirmation(event.target.value);
          }}
        />
      </FormField>
      {respondents !== 'anonymous' && (
        <Setting
          id="settings-sendReceipt"
          label="Email people to say their response has arrived"
          hint="Only people who sign in, because nobody else gives an address. It holds your confirmation message and a link to what they sent, never their answers."
          checked={sendReceipt}
          onChange={setSendReceipt}
        />
      )}
      <Setting
        id="settings-followUp"
        label="Follow up each response"
        hint="For enquiries and sign-ups. Each response starts as new, and staff say who has it and when it is done."
        checked={followUp}
        onChange={setFollowUp}
      />
      <SaidNotice>{saved}</SaidNotice>
      <div>
        <Button type="submit" variant="primary" aria-disabled={busy || undefined}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

/**
 * How long responses are kept. Only someone who may change it gets the box:
 * a shorter period destroys responses, so it is kept apart from building
 * forms, and anyone else is told the period and who to ask.
 */
function Kept({ form, opened }: { form: Form; opened: Opened }) {
  const allowed = useCan('forms.retention.manage');
  if (allowed) return <Retention form={form} opened={opened} />;
  return (
    <section aria-labelledby="retention-heading" className="flex max-w-2xl flex-col gap-3">
      <h2 id="retention-heading" className="text-lg font-semibold tracking-tight text-ink">
        How long responses are kept
      </h2>
      <p className="text-body text-ink">
        Responses are kept for {monthsWords(form.retentionMonths)}, then deleted.
      </p>
      <p className="text-body text-muted">
        To change this, ask someone at your organisation who can change how long form responses are
        kept.
      </p>
    </section>
  );
}

function Loaded({ form: loaded }: { form: Form }) {
  const [form, setForm] = useState(loaded);
  const opened = useOpened(loaded);
  // Closing or bringing back a form changes what the boxes should show, so they start again from it.
  const [changes, setChanges] = useState(0);
  const changed = (next: Form) => {
    setForm(next);
    setChanges((count) => count + 1);
    void opened(() => Promise.resolve(next));
  };
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Forms', to: FORMS_PATH },
          { label: form.title, to: formPath(form.id) },
          { label: 'Settings' },
        ]}
        title="Form settings"
        description="Who can answer, when the form is open, and how long responses are kept."
      />
      {form.archivedAt === null ? (
        <Settings key={changes} form={form} opened={opened} onSaved={setForm} />
      ) : (
        <Notice tone="info" title="This form is archived">
          <p>
            Nobody can answer it, and its questions and settings cannot be changed. Its responses
            are still here for as long as they are kept.
          </p>
          <Restore form={form} onChanged={changed} />
        </Notice>
      )}
      {/* Bringing a form back starts these again too, so what archiving it said has gone. */}
      <Actions key={`actions-${String(form.archivedAt)}`} form={form} onChanged={changed} />
      <Kept key={`kept-${String(changes)}`} form={form} opened={opened} />
      <FormHistory key={form.updatedAt} formId={form.id} />
    </>
  );
}

function Loader({ formId }: { formId: string }) {
  const { state, retry } = useLoad(loadForm, formId);
  return (
    <>
      {state.status !== 'ready' && <PageHeader title="Form settings" />}
      <WhenLoaded state={state} label="Loading settings" retry={retry}>
        {(form) => (form === null ? <NotFoundPage /> : <Loaded form={form} />)}
      </WhenLoaded>
    </>
  );
}

export default function SettingsPage() {
  return (
    <FormsPage>
      <Loader formId={useParam('formId')} />
    </FormsPage>
  );
}
