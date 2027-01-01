// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Dialog,
  ErrorSummary,
  Notice,
  Panel,
  SummaryList,
  Tag,
  useNavigate,
} from '@pixel-scientists/ui';
import type { ErrorSummaryItem } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Connection } from './connection.ts';
import { controlId, FieldInput } from './Fields.tsx';
import { ScreenHeading } from './Frame.tsx';
import {
  answerOf,
  askedFields,
  badDates,
  daysNotCome,
  hasWork,
  missing,
  statusOf,
  withAnswer,
} from './held.ts';
import type { Held } from './held.ts';
import type { Phone, PhoneState } from './phone.ts';
import { Photos } from './Photos.tsx';
import { PHONE_PATH } from '../paths.ts';
import { counted, formatDay, heldWords, untilWords } from '../words.ts';

const savingWords = {
  saved: 'Everything here is saved on this phone.',
  saving: 'Saving on this phone.',
  failed:
    'The last change could not be saved on this phone. Free some space, then change something here to try again.',
} as const;

/** One record: what to know, the form, and sending it. */
export function RecordScreen({
  phone,
  held,
  state,
  connection,
  now,
}: {
  phone: Phone;
  held: Held;
  state: Extract<PhoneState, { status: 'open' }>;
  connection: Connection;
  now: number;
}) {
  const navigate = useNavigate();
  const [asking, setAsking] = useState<'send' | 'remove' | null>(null);
  const [errors, setErrors] = useState<{ items: ErrorSummaryItem[]; attempt: number }>({
    items: [],
    attempt: 0,
  });
  const { packet } = held;
  const status = statusOf(held);
  const busy = state.sending === packet.id;
  const room = packet.photoRoom - held.photos.length;
  const unanswered = missing(held);

  const back = () => {
    navigate(PHONE_PATH);
  };
  const close = () => {
    setAsking(null);
  };
  const send = () => {
    setAsking(null);
    void phone.finish(packet.id);
    back();
  };
  const ask = () => {
    const unreal = badDates(held);
    const items = [
      ...unreal.map((field) => ({ field, problem: 'enter a real date, such as 27 3 2027.' })),
      ...daysNotCome(held, now)
        .filter((field) => !unreal.includes(field))
        .map((field) => ({ field, problem: 'enter a day no later than today.' })),
    ].map(({ field, problem }) => ({
      fieldId: controlId(field.id),
      message: `${field.label}: ${problem}`,
    }));
    setErrors({ items, attempt: errors.attempt + 1 });
    if (items.length > 0) return;
    if (unanswered.length > 0) setAsking('send');
    else send();
  };

  return (
    <>
      <div>
        <Button variant="quiet" onClick={back}>
          Back to all records
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        <ScreenHeading>{packet.title}</ScreenHeading>
        <div className="flex flex-wrap items-center gap-3">
          <Tag tone={heldWords[status].tone}>{heldWords[status].label}</Tag>
          <span className="text-body text-muted">
            {[packet.kindLabel, packet.on === null ? '' : formatDay(packet.on)]
              .filter((part) => part !== '')
              .join(', ')}
          </span>
        </div>
      </div>
      {held.problem !== null && (
        <Notice tone="danger" title="This could not be sent">
          <p>{held.problem} What you wrote is still on this phone.</p>
        </Notice>
      )}
      {state.saving === 'failed' && (
        <Notice tone="danger" title="Not saved on this phone">
          <p>{savingWords.failed}</p>
        </Notice>
      )}
      <ErrorSummary key={errors.attempt} errors={errors.items} />
      {packet.about.length > 0 && (
        <Panel title="To have at hand">
          <SummaryList
            items={packet.about.map(({ label, value }) => ({
              term: label,
              value: <span className="whitespace-pre-line">{value}</span>,
            }))}
          />
        </Panel>
      )}
      <Panel title="Fill in">
        <fieldset disabled={busy} className="flex flex-col gap-6">
          <legend className="sr-only">Fill in {packet.title}</legend>
          {askedFields(held).map((field) =>
            field.kind === 'photos' ? (
              <Photos
                key={field.id}
                phone={phone}
                packetId={packet.id}
                fieldId={field.id}
                label={field.label}
                help={field.help}
                photos={held.photos.filter(({ fieldId }) => fieldId === field.id)}
                room={room}
                disabled={busy}
              />
            ) : (
              <FieldInput
                key={field.id}
                field={field}
                answer={answerOf(held, field.id)}
                error={errors.items.find(({ fieldId }) => fieldId === controlId(field.id))?.message}
                onChange={(answer) => {
                  phone.edit(packet.id, (before) => withAnswer(before, field, answer));
                }}
              />
            ),
          )}
          {packet.photoRoom > 0 && (
            <Photos
              phone={phone}
              packetId={packet.id}
              fieldId={null}
              label="Other photos"
              help="They are made smaller, and where they were taken is removed."
              photos={held.photos.filter(({ fieldId }) => fieldId === null)}
              room={room}
              disabled={busy}
            />
          )}
        </fieldset>
      </Panel>
      <div className="flex flex-col gap-3">
        <p role="status" className="text-body text-muted">
          {busy ? 'Sending. Keep this page open.' : savingWords[state.saving]}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            aria-disabled={busy || !hasWork(held) || undefined}
            onClick={() => {
              if (!busy && hasWork(held)) ask();
            }}
          >
            {connection.kind === 'ready' ? 'Send' : 'Send when there is a signal'}
          </Button>
          <Button
            variant="quiet"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) setAsking('remove');
            }}
          >
            Remove from this phone
          </Button>
        </div>
        <p className="text-body text-muted">
          {hasWork(held)
            ? 'Once it is sent it leaves this phone. To add more after that, take it out again.'
            : `Change something to send it. It is deleted from this phone ${untilWords(packet.expiresAt, now)}.`}
        </p>
      </div>
      {asking === 'send' && (
        <Dialog
          open
          onOpenChange={close}
          title={`${counted(unanswered.length, 'question is', 'questions are')} not answered`}
          description={`${unanswered.map(({ label }) => label).join('; ')}. You can send it as it is and finish the rest in the console.`}
          actions={
            <>
              <Button onClick={send}>Send it as it is</Button>
              <Button variant="primary" data-autofocus onClick={close}>
                Go back and answer
              </Button>
            </>
          }
        />
      )}
      {asking === 'remove' && (
        <Dialog
          open
          onOpenChange={close}
          title={`Remove ${packet.title} from this phone?`}
          description={
            hasWork(held)
              ? 'What you wrote and the photos you added were never sent. They are lost for good. The record itself stays as it is.'
              : 'Nothing was added, so nothing is lost. The record itself stays as it is.'
          }
          actions={
            <>
              <Button data-autofocus onClick={close}>
                Keep it
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  close();
                  back();
                  void phone.remove(packet.id);
                }}
              >
                {hasWork(held) ? 'Remove and lose my work' : 'Remove'}
              </Button>
            </>
          }
        />
      )}
    </>
  );
}
