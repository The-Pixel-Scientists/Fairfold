// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a member does to money owed from its page, each in a dialog: record
// what came in, agree new dates, get in touch, put the details right, and
// close what will not be paid.

import {
  CurrencyInput,
  DateInput,
  FormDialog,
  FormField,
  Input,
  LoadingState,
  Notice,
  Select,
  Textarea,
  useLoad,
  useSubmit,
  useTenantToday,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { chaseWays, financeMessages, financeRefusals } from '../contracts/index.ts';
import type { ChaseWay, OwedDetail, OwedKind, OwedReminderChoices } from '../contracts/index.ts';
import { draftDue, dueFields, duesOf } from './dates.ts';
import { DatesEditor } from './DatesEditor.tsx';
import {
  askWriteOff,
  cancelOwed,
  changeOwed,
  loadReminderChoices,
  noteChase,
  planOwed,
  receiveOwed,
  sendReminder,
} from './loaders.ts';
import { minorOf, refuse } from './owed-parts.tsx';
import { count, pounds } from './words.ts';

export interface OwedDialogProps {
  owed: OwedDetail;
  onClose: () => void;
  onSaved: (owed: OwedDetail, notice: string) => void;
}

export function ReceiptDialog({ owed, onClose, onSaved }: OwedDialogProps) {
  const today = useTenantToday();
  const [amount, setAmount] = useState<unknown>(null);
  const [receivedOn, setReceivedOn] = useState<string | null>(today);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const form = useSubmit(['amountMinor', 'receivedOn', 'reference', 'note'], async () => {
    const amountMinor = minorOf(amount) ?? refuse('amountMinor', financeMessages.owedReceived);
    const saved = await receiveOwed(owed.id, {
      amountMinor,
      receivedOn: receivedOn ?? '',
      reference: reference.trim() === '' ? null : reference,
      note,
    });
    onSaved(
      saved,
      saved.leftMinor === 0
        ? `${pounds(amountMinor, owed.currency)} recorded. All of it has now come in.`
        : `${pounds(amountMinor, owed.currency)} recorded. ${pounds(saved.leftMinor, owed.currency)} is still owed.`,
    );
  });
  return (
    <FormDialog
      title="Record money that came in"
      description={`${pounds(owed.leftMinor, owed.currency)} is still owed. What comes in covers the oldest date first.${
        owed.grant === null ? '' : ' It is recorded on the grant as well.'
      }`}
      submit="Record it"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="amountMinor"
        label="How much came in"
        error={form.errorFor('amountMinor')}
        className="w-52"
      >
        <CurrencyInput value={amount} onChange={setAmount} currency={owed.currency} />
      </FormField>
      <DateInput
        id="receivedOn"
        legend="When it reached your bank"
        value={receivedOn ?? ''}
        error={form.errorFor('receivedOn')}
        onChange={setReceivedOn}
      />
      <FormField
        id="reference"
        label="Reference on your bank statement"
        optional
        error={form.errorFor('reference')}
      >
        <Input
          value={reference}
          autoComplete="off"
          maxLength={60}
          onChange={(event) => {
            setReference(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id="note" label="Note" optional error={form.errorFor('note')}>
        <Textarea
          rows={2}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

export function PlanDialog({ owed, onClose, onSaved }: OwedDialogProps) {
  const { amountMinor, currency } = owed;
  const [dates, setDates] = useState(() =>
    (owed.plans[0]?.dates ?? []).map((due) =>
      draftDue(due.dueOn, { amountMinor: due.amountMinor, currency }),
    ),
  );
  const [reason, setReason] = useState('');
  const form = useSubmit([...dueFields(dates), 'reason'], async () => {
    onSaved(
      await planOwed(owed.id, { dates: duesOf(dates, amountMinor), reason }),
      'New dates saved. The ones they replace stay on the record.',
    );
  });
  return (
    <FormDialog
      title="Agree new dates"
      description={`The dates cover the whole ${pounds(amountMinor, currency)}, with what has already come in taken off the oldest first.`}
      submit="Save the dates"
      form={form}
      onClose={onClose}
    >
      <DatesEditor
        dates={dates}
        onChange={setDates}
        total={amountMinor}
        currency={currency}
        form={form}
      />
      <FormField id="reason" label="Why the dates have changed" error={form.errorFor('reason')}>
        <Textarea
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

export function DetailsDialog({
  owed,
  kinds,
  onClose,
  onSaved,
}: OwedDialogProps & { kinds: readonly OwedKind[] }) {
  const [kindKey, setKindKey] = useState(owed.kind.key);
  const [reference, setReference] = useState(owed.reference);
  const [agreedOn, setAgreedOn] = useState<string | null>(owed.agreedOn);
  const [reason, setReason] = useState(owed.reason);
  const opened = useOpened(owed);
  const form = useSubmit(['kindKey', 'reference', 'agreedOn', 'reason'], async () => {
    onSaved(
      await opened((options) =>
        changeOwed(owed.id, { kindKey, reference, agreedOn: agreedOn ?? '', reason }, options),
      ),
      'Details saved.',
    );
  });
  return (
    <FormDialog
      title="Change the details"
      description="Who owes it and how much stay as they were recorded. If either is wrong, cancel this and record it again."
      submit="Save the details"
      form={form}
      onClose={onClose}
    >
      <FormField id="kindKey" label="What kind of money it is" error={form.errorFor('kindKey')}>
        <Select
          value={kindKey}
          onChange={(event) => {
            setKindKey(event.currentTarget.value);
          }}
        >
          {kinds
            .filter((kind) => !kind.archived || kind.key === owed.kind.key)
            .map((kind) => (
              <option key={kind.key} value={kind.key}>
                {kind.label}
              </option>
            ))}
        </Select>
      </FormField>
      <FormField id="reference" label="Your reference" error={form.errorFor('reference')}>
        <Input
          value={reference}
          autoComplete="off"
          maxLength={60}
          onChange={(event) => {
            setReference(event.currentTarget.value);
          }}
        />
      </FormField>
      <DateInput
        id="agreedOn"
        legend="When it was agreed"
        value={agreedOn ?? ''}
        error={form.errorFor('agreedOn')}
        onChange={setAgreedOn}
      />
      <FormField id="reason" label="Why it is owed" error={form.errorFor('reason')}>
        <Textarea
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

type NotedWay = Exclude<ChaseWay, 'email'>;

/** An email is sent from here, so it is never noted by hand. */
const notedWays: readonly NotedWay[] = ['call', 'letter', 'meeting', 'other'];

export function ChaseNoteDialog({ owed, onClose, onSaved }: OwedDialogProps) {
  const today = useTenantToday();
  const [way, setWay] = useState<NotedWay>('call');
  const [chasedOn, setChasedOn] = useState<string | null>(today);
  const [note, setNote] = useState('');
  const form = useSubmit(['way', 'chasedOn', 'note'], async () => {
    onSaved(await noteChase(owed.id, { way, chasedOn: chasedOn ?? '', note }), 'Noted.');
  });
  return (
    <FormDialog
      title="Note that you got in touch"
      description="For a call, a letter or a meeting. To email a reminder, send it from here instead and it is noted for you."
      submit="Save the note"
      form={form}
      onClose={onClose}
    >
      <FormField id="way" label="How" error={form.errorFor('way')} className="w-60">
        <Select
          value={way}
          onChange={(event) => {
            setWay(event.currentTarget.value as NotedWay);
          }}
        >
          {notedWays.map((key) => (
            <option key={key} value={key}>
              {chaseWays[key]}
            </option>
          ))}
        </Select>
      </FormField>
      <DateInput
        id="chasedOn"
        legend="When"
        value={chasedOn ?? ''}
        error={form.errorFor('chasedOn')}
        onChange={setChasedOn}
      />
      <FormField id="note" label="What was said or sent" error={form.errorFor('note')}>
        <Textarea
          rows={4}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

/** The wording to start from: a late payment starts at its first reminder, the next at the one after. */
export function firstTemplate(
  { state, chases }: Pick<OwedDetail, 'state' | 'chases'>,
  templates: OwedReminderChoices['templates'],
): string {
  // The organisation's reminders go from the gentlest to the firmest, the first for before it is late.
  const emails = chases.filter(({ way, status }) => way === 'email' && status !== 'failed').length;
  const at = state === 'late' ? Math.min(emails + 1, templates.length - 1) : 0;
  return templates[at]?.key ?? '';
}

function Reminder({
  owed,
  choices,
  onClose,
  onSaved,
}: OwedDialogProps & { choices: OwedReminderChoices }) {
  const reachable = choices.people.filter(({ canEmail }) => canEmail);
  const starting = choices.templates.find(
    ({ key }) => key === firstTemplate(owed, choices.templates),
  );
  const [personId, setPersonId] = useState(reachable.length === 1 ? (reachable[0]?.id ?? '') : '');
  const [templateKey, setTemplateKey] = useState(starting?.key ?? '');
  const [subject, setSubject] = useState(starting?.subject ?? '');
  const [body, setBody] = useState(starting?.body ?? '');
  const nobody = reachable.length === 0;
  const form = useSubmit(['personId', 'subject', 'body'], async () => {
    if (nobody) {
      onClose();
      return;
    }
    if (personId === '') refuse('personId', financeMessages.owedPerson);
    const name = reachable.find(({ id }) => id === personId)?.name ?? '';
    onSaved(
      await sendReminder(owed.id, {
        personId,
        templateKey: templateKey === '' ? null : templateKey,
        subject,
        body,
      }),
      `Reminder to ${name} on its way.`,
    );
  });
  const unreachable = choices.people.length - reachable.length;
  return (
    <FormDialog
      title="Send a reminder"
      description="Read it through before it goes. It is sent as an email from your organisation and kept on this record."
      submit={nobody ? 'Close' : 'Send the reminder'}
      form={form}
      onClose={onClose}
    >
      {nobody ? (
        <Notice tone="warning" title="There is no one to email">
          {financeRefusals.owedNoEmail}
        </Notice>
      ) : (
        <>
          <FormField
            id="personId"
            label="To"
            error={form.errorFor('personId')}
            {...(unreachable === 0
              ? {}
              : {
                  hint: `${count(unreachable, 'other contact')} cannot be emailed: there is no address, or it no longer works.`,
                })}
          >
            <Select
              value={personId}
              onChange={(event) => {
                setPersonId(event.currentTarget.value);
              }}
            >
              <option value="" disabled>
                Choose one
              </option>
              {reachable.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="templateKey"
            label="Start from"
            hint="Choosing one replaces the words below."
          >
            <Select
              value={templateKey}
              onChange={(event) => {
                const next = choices.templates.find(({ key }) => key === event.currentTarget.value);
                setTemplateKey(next?.key ?? '');
                setSubject(next?.subject ?? '');
                setBody(next?.body ?? '');
              }}
            >
              {choices.templates.map((template) => (
                <option key={template.key} value={template.key}>
                  {template.name}
                </option>
              ))}
              <option value="">Your own words</option>
            </Select>
          </FormField>
          <FormField id="subject" label="Subject" error={form.errorFor('subject')}>
            <Input
              value={subject}
              maxLength={200}
              onChange={(event) => {
                setSubject(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField id="body" label="Message" error={form.errorFor('body')}>
            <Textarea
              rows={12}
              value={body}
              onChange={(event) => {
                setBody(event.currentTarget.value);
              }}
            />
          </FormField>
        </>
      )}
    </FormDialog>
  );
}

/** Writes a reminder with the organisation's wording filled in, and sends it. */
export function ReminderDialog(props: OwedDialogProps) {
  const { state } = useLoad(loadReminderChoices, props.owed.id);
  const nothing = useSubmit([], () => {
    props.onClose();
    return Promise.resolve();
  });
  if (state.status === 'ready') return <Reminder {...props} choices={state.value} />;
  return (
    <FormDialog title="Send a reminder" submit="Close" form={nothing} onClose={props.onClose}>
      {state.status === 'failed' ? (
        <p role="alert" className="text-body text-danger">
          The reminder could not be opened. Close this and try again.
        </p>
      ) : (
        <LoadingState label="Loading your wording" />
      )}
    </FormDialog>
  );
}

const closing = {
  write_off: {
    title: 'Write off what is left',
    submit: 'Ask for approval',
    label: 'Why it will not be paid',
    notice: 'Asked for. The money stays owed until someone else approves.',
  },
  cancel: {
    title: 'Cancel this record',
    submit: 'Cancel this record',
    label: 'Why it was not owed after all',
    notice: 'Cancelled. Nothing is owed.',
  },
} as const;

export function CloseDialog({
  owed,
  how,
  onClose,
  onSaved,
}: OwedDialogProps & { how: keyof typeof closing }) {
  const words = closing[how];
  const [reason, setReason] = useState('');
  const form = useSubmit(['reason'], async () => {
    onSaved(await (how === 'cancel' ? cancelOwed : askWriteOff)(owed.id, reason), words.notice);
  });
  return (
    <FormDialog
      title={words.title}
      description={
        how === 'cancel'
          ? 'For something recorded by mistake, or that turned out not to be owed. If it is owed and will not be paid, write it off instead.'
          : `${pounds(owed.leftMinor, owed.currency)} would no longer be owed. Someone else approves it first, and your accounts need their own entry.`
      }
      submit={words.submit}
      tone={how === 'cancel' ? 'danger' : 'primary'}
      form={form}
      onClose={onClose}
    >
      <FormField id="reason" label={words.label} error={form.errorFor('reason')}>
        <Textarea
          rows={4}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}
