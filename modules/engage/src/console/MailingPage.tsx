// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  FormField,
  Input,
  Notice,
  PageHeader,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  BOUNCE_WINDOW_DAYS,
  cancelMailing,
  createMailing,
  createTemplate,
  getFormReplies,
  getMailing as getMailingAgain,
  MAX_RETRIES,
  withinRetryWindow,
  removeMailing,
  retryableFailures,
  retryMailing,
  sendMailing,
  UNSUBSCRIBE_WINDOW_DAYS,
} from '../contracts/index.ts';
import type { AudienceEstimate, DeliveryOutcome, Mailing } from '../contracts/index.ts';
import { MailingHistory } from './History.tsx';
import { hasAudience, loadEstimate, loadMailingPage } from './loaders.ts';
import type { MailingPageData } from './loaders.ts';
import { MailingRecipients } from './MailingRecipients.tsx';
import { ConfirmDialog, FormDialog, Gate, LinkButton, None, Section, useParam } from './Page.tsx';
import { editMailingPath, ENGAGE_PATH, TEMPLATES_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import {
  audienceLabel,
  formatMoment,
  people,
  purposeLabel,
  reasonWords,
  stateWords,
} from './words.ts';

const count = (value: number) => formatNumber(value);

const reasonColumns = <Row extends { people: number }>(
  words: (row: Row) => string,
): readonly Column<Row>[] => [
  { key: 'reason', header: 'Why', rowHeader: true, cell: words },
  { key: 'people', header: 'People', align: 'end', cell: (row) => count(row.people) },
];

/** Who a draft would reach if it were sent now. Only sending decides: people may agree or withdraw before then. */
function Reach({
  mailing,
  onFound,
}: {
  mailing: Mailing;
  /** Told how many would be sent it, so the question before sending can say so too. */
  onFound: (allowed: number | null) => void;
}) {
  const { state, retry } = useLoad(loadEstimate, mailing.id);
  const allowed =
    state.status === 'ready' && !('problem' in state.value) ? state.value.estimate.allowed : null;
  useEffect(() => {
    onFound(allowed);
  }, [allowed, onFound]);
  return (
    <WhenLoaded state={state} label="Checking who this would reach" retry={retry}>
      {(found) =>
        'problem' in found ? (
          <Notice tone="warning" title="This mailing cannot be sent yet">
            {found.problem}
          </Notice>
        ) : (
          <Estimate estimate={found.estimate} />
        )
      }
    </WhenLoaded>
  );
}

function Estimate({ estimate }: { estimate: AudienceEstimate }) {
  return (
    <>
      <Stats
        label="Who this would reach"
        items={[
          { label: 'In the audience', value: count(estimate.people) },
          { label: 'Would be sent it', value: count(estimate.allowed) },
          { label: 'Would be left out', value: count(estimate.people - estimate.allowed) },
        ]}
      />
      {estimate.skipped.length > 0 && (
        <DataTable
          caption="Why people would be left out"
          columns={reasonColumns<AudienceEstimate['skipped'][number]>((row) =>
            reasonWords('skipped', row.code),
          )}
          rows={estimate.skipped}
          rowKey={(row) => row.code}
        />
      )}
      <p className="text-body text-muted">
        This is a count for now. Each person is checked again at the moment their email is sent, so
        someone who changes their mind before then is not written to.
      </p>
    </>
  );
}

/** What became of a mailing that was sent, is going out or was cancelled. */
function Outcomes({ mailing }: { mailing: Mailing }) {
  const { deliveries } = mailing;
  const left: readonly DeliveryOutcome[] = mailing.outcomes.filter(
    ({ state }) => state === 'skipped' || state === 'failed',
  );
  return (
    <>
      <Stats
        label="What happened"
        items={[
          { label: 'Sent', value: count(deliveries.sent) },
          { label: 'Left out', value: count(deliveries.skipped) },
          { label: 'Could not be sent', value: count(deliveries.failed) },
          { label: 'Waiting', value: count(deliveries.pending) },
          {
            label: 'Unsubscribed since',
            value: count(mailing.reactions.unsubscribed),
            detail: `within ${String(UNSUBSCRIBE_WINDOW_DAYS)} days of it arriving`,
          },
          {
            label: 'Bounced',
            value: count(mailing.reactions.bounced),
            detail: `address bounced within ${String(BOUNCE_WINDOW_DAYS)} days`,
          },
        ]}
      />
      {left.length > 0 && (
        <DataTable
          caption="Why people were not sent it"
          columns={reasonColumns<DeliveryOutcome>((row) => reasonWords(row.state, row.code))}
          rows={left}
          rowKey={(row) => `${row.state}:${row.code ?? ''}`}
        />
      )}
    </>
  );
}

const loadReplies = (mailingId: string) => call(getFormReplies, { params: { mailingId } });

/** How many of the people sent a mailing have answered the form it asked about, and a reminder to the rest. */
function Replies({ mailing, onRemind }: { mailing: Mailing; onRemind: (() => void) | null }) {
  const { state, retry } = useLoad(loadReplies, mailing.id);
  return (
    <WhenLoaded state={state} label="Counting answers to the form" retry={retry}>
      {(replies) => {
        const waiting = replies.sent - replies.answered;
        const rate = replies.sent === 0 ? 0 : Math.round((replies.answered / replies.sent) * 100);
        return (
          <>
            <Stats
              label="Answers to the form"
              items={[
                { label: 'Sent it', value: count(replies.sent) },
                { label: 'Answered the form', value: count(replies.answered) },
                {
                  label: 'Response rate',
                  value: `${String(rate)}%`,
                  detail: `${count(waiting)} not answered yet`,
                },
              ]}
            />
            <p className="text-body text-muted">
              {`Counts people who answered ${replies.title ?? 'the form'} when signed in, at any time. `}
              {onRemind === null || waiting === 0
                ? 'Who answered is on the form’s responses page.'
                : 'A reminder goes to the same audience and leaves out anyone who has answered by the time it is sent.'}
            </p>
            {onRemind !== null && waiting > 0 && (
              <div>
                <Button onClick={onRemind}>Send a reminder</Button>
              </div>
            )}
          </>
        );
      }}
    </WhenLoaded>
  );
}

type Asking = 'send' | 'cancel' | 'retry' | 'remove' | 'template' | 'remind' | null;

/** A value for a date-and-time box, in the browser's own time zone. */
const localInput = (time: Date) => {
  const shifted = new Date(time.getTime() - time.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
};

/** Asks whether to send now or later, and when. */
function SendDialog({
  description,
  onClose,
  send,
}: {
  description: string;
  onClose: () => void;
  send: (sendAt: string | null) => Promise<void>;
}) {
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [at, setAt] = useState(() => localInput(new Date(Date.now() + 24 * 60 * 60 * 1000)));
  const form = useSubmit(
    ['sendAt'],
    naming(topField, async () => {
      const time = new Date(at);
      await send(when === 'now' ? null : Number.isNaN(time.getTime()) ? at : time.toISOString());
    }),
  );
  return (
    <FormDialog
      title="Send this mailing?"
      description={description}
      submit={when === 'now' ? 'Send mailing' : 'Send it later'}
      form={form}
      onClose={onClose}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="text-body font-medium text-ink">When</legend>
        {(
          [
            ['now', 'Now'],
            ['later', 'At a time I choose'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex items-center gap-2 text-body text-ink">
            <input
              type="radio"
              name="when"
              value={value}
              checked={when === value}
              onChange={() => {
                setWhen(value);
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {when === 'later' && (
        <FormField
          id="sendAt"
          label="Date and time to send"
          hint="In your own time zone, within the next 90 days. Who it goes to is fixed now; whether each person still agrees is checked as it sends."
          error={form.errorFor('sendAt')}
        >
          <Input
            type="datetime-local"
            value={at}
            onChange={(event) => {
              setAt(event.currentTarget.value);
            }}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

/** Saves the mailing's subject and words as a template under a name. */
function TemplateDialog({
  mailing,
  onClose,
}: {
  mailing: Mailing;
  onClose: (saved: boolean) => void;
}) {
  const [name, setName] = useState(mailing.name);
  const form = useSubmit(
    ['name'],
    naming(topField, async () => {
      await call(createTemplate, {
        body: { name, subject: mailing.subject, body: mailing.body },
      });
      onClose(true);
    }),
  );
  return (
    <FormDialog
      title="Save as a template"
      description="The subject and message are copied into a template for new mailings. Changing the template later does not change this mailing."
      submit="Save template"
      form={form}
      onClose={() => {
        onClose(false);
      }}
    >
      <FormField id="name" label="Template name" error={form.errorFor('name')}>
        <Input
          value={name}
          autoComplete="off"
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

function MailingView({ initial }: { initial: MailingPageData }) {
  const navigate = useNavigate();
  const [mailing, setMailing] = useState(initial.mailing);
  const [asking, setAsking] = useState<Asking>(null);
  /** How many people the count on the page says would be sent it, once it has loaded. */
  const [reach, setReach] = useState<number | null>(null);
  const [savedTemplate, setSavedTemplate] = useState(false);
  const manage = useCan('engage.mailings.manage');
  const send = useCan('engage.mailings.send');
  const draft = mailing.state === 'draft';
  const going = mailing.state === 'queued' || mailing.state === 'sending';
  // Queued with a time to send: the worker moves it on to sending when the time comes.
  const later = mailing.state === 'queued' && mailing.sendAfter !== null;
  // A sent mailing whose emails failed may try them again, a few times.
  const retryable = mailing.outcomes
    .filter(
      ({ state, code }) =>
        state === 'failed' && (retryableFailures as readonly (string | null)[]).includes(code),
    )
    .reduce((total, { people: count }) => total + count, 0);
  const canRetry =
    send &&
    mailing.state === 'sent' &&
    retryable > 0 &&
    mailing.retries < MAX_RETRIES &&
    withinRetryWindow(mailing.completedAt, new Date());
  const ready = mailing.subject !== '' && mailing.body !== '' && hasAudience(mailing);
  const params = { mailingId: mailing.id };
  const close = () => {
    setAsking(null);
  };

  const audience = audienceLabel(mailing.audience, initial.options);
  const formName =
    mailing.formId === null
      ? null
      : (initial.options.forms.find(({ id }) => id === mailing.formId)?.name ??
        'A form that is no longer open');
  const purpose = purposeLabel(mailing.purpose, initial.options);
  const { label, tone } = stateWords[mailing.state];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Communications', to: ENGAGE_PATH }, { label: mailing.name }]}
        title={mailing.name}
        eyebrow={<Tag tone={tone}>{label}</Tag>}
        actions={
          <>
            {draft && send && ready && (
              <Button
                variant="primary"
                onClick={() => {
                  setAsking('send');
                }}
              >
                Send mailing
              </Button>
            )}
            {draft && manage && (
              <LinkButton to={editMailingPath(mailing.id)}>Edit draft</LinkButton>
            )}
            {manage && mailing.body !== '' && (
              <Button
                onClick={() => {
                  setAsking('template');
                }}
              >
                Save as a template
              </Button>
            )}
            {draft && manage && (
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setAsking('remove');
                }}
              >
                Remove draft
              </Button>
            )}
            {going && (
              <Button
                onClick={() => {
                  void call(getMailingAgain, { params }).then(setMailing);
                }}
              >
                Check progress
              </Button>
            )}
            {going && send && (
              <Button
                onClick={() => {
                  setAsking('cancel');
                }}
              >
                Stop sending
              </Button>
            )}
            {canRetry && (
              <Button
                onClick={() => {
                  setAsking('retry');
                }}
              >
                Try failed emails again
              </Button>
            )}
          </>
        }
      />
      {draft && !ready && (
        <Notice tone="info" title="This draft is not ready to send">
          {manage
            ? 'Add a subject, the message, who it goes to and what they agreed to hear about. Then you can check who it would reach and send it.'
            : 'It needs a subject, the message, who it goes to and what they agreed to hear about before it can be sent.'}
        </Notice>
      )}
      {savedTemplate && (
        <Notice tone="success" title="Saved as a template">
          New mailings can start from it. <LinkButton to={TEMPLATES_PATH}>See templates</LinkButton>
        </Notice>
      )}
      {later && mailing.sendAfter !== null && (
        <Notice tone="info" title={`This mailing sends on ${formatMoment(mailing.sendAfter)}`}>
          Who it goes to is fixed. Each person is checked again when their email is sent. Stop it
          before then if it should not go.
        </Notice>
      )}
      {going && !later && (
        <Notice tone="info" title="This mailing is going out">
          Emails are sent a few at a time. Check progress to see how far it has got, or stop it:
          anyone not yet written to is then left out.
        </Notice>
      )}
      <Section title="Message">
        <SummaryList
          items={[
            {
              term: 'Subject',
              value: mailing.subject === '' ? <None words="Not written yet" /> : mailing.subject,
            },
            { term: 'Goes to', value: audience ?? <None words="Not chosen yet" /> },
            {
              term: 'What they agreed to hear about',
              value: purpose ?? <None words="Not chosen yet" />,
            },
            ...(formName === null ? [] : [{ term: 'Asks them to answer', value: formName }]),
            ...(mailing.queuedAt === null
              ? []
              : [
                  {
                    term: mailing.sendAfter === null ? 'Sending started' : 'Queued',
                    value: formatMoment(mailing.queuedAt),
                  },
                ]),
            ...(mailing.sendAfter === null
              ? []
              : [{ term: 'Sends', value: formatMoment(mailing.sendAfter) }]),
            ...(mailing.completedAt === null
              ? []
              : [
                  {
                    term: mailing.state === 'cancelled' ? 'Stopped' : 'Finished',
                    value: formatMoment(mailing.completedAt),
                  },
                ]),
          ]}
        />
        {mailing.body !== '' && (
          <div className="max-w-3xl whitespace-pre-wrap rounded-md border border-divider p-4 text-body text-ink">
            {mailing.body}
          </div>
        )}
      </Section>
      {draft && ready && (
        <Section title="Who this would reach">
          <Reach mailing={mailing} onFound={setReach} />
        </Section>
      )}
      {!draft && (
        <Section title="What happened">
          <Outcomes mailing={mailing} />
        </Section>
      )}
      {!draft && (
        <Section title="Who it went to">
          <MailingRecipients
            mailingId={mailing.id}
            version={`${mailing.state}:${String(mailing.retries)}:${String(mailing.deliveries.pending)}`}
          />
        </Section>
      )}
      {!draft && mailing.formId !== null && (
        <Section title="Answers to the form">
          <Replies
            mailing={mailing}
            onRemind={
              manage && mailing.state === 'sent'
                ? () => {
                    setAsking('remind');
                  }
                : null
            }
          />
        </Section>
      )}
      {asking === 'remind' && (
        <ConfirmDialog
          title="Write a reminder?"
          description="This makes a new draft with the same message, audience and form, for you to check and send. Anyone who has answered the form by the time it is sent is left out."
          submit="Write reminder"
          onClose={close}
          action={async () => {
            const reminder = await call(createMailing, {
              body: {
                name: `Reminder: ${mailing.name}`.slice(0, 200),
                subject: mailing.subject === '' ? '' : `Reminder: ${mailing.subject}`.slice(0, 200),
                body: mailing.body,
                audience: mailing.audience,
                purpose: mailing.purpose,
                formId: mailing.formId,
              },
            });
            navigate(editMailingPath(reminder.id));
          }}
        />
      )}
      <MailingHistory mailingId={mailing.id} />
      {asking === 'send' && (
        <SendDialog
          description={`${
            // "It goes to Everyone who agreed by email, to each person who has agreed" said it twice.
            mailing.audience?.kind === 'everyone'
              ? `It goes by email to everyone who has agreed to hear about ${(purpose ?? 'this').toLowerCase()}.`
              : `It goes to ${audience ?? 'its audience'} by email, to each person who has agreed to hear about ${(purpose ?? 'this').toLowerCase()}.`
          }${
            // The page behind says how many; the question is where the decision is made.
            reach === null
              ? ''
              : ` Sent now, that is ${count(reach)} ${reach === 1 ? 'person' : 'people'}.`
          } Once it is queued you cannot change the words.`}
          onClose={close}
          send={async (sendAt) => {
            setMailing(await call(sendMailing, { params, body: { sendAt } }));
            close();
          }}
        />
      )}
      {asking === 'template' && (
        <TemplateDialog
          mailing={mailing}
          onClose={(saved) => {
            setSavedTemplate(saved);
            close();
          }}
        />
      )}
      {asking === 'cancel' && (
        <ConfirmDialog
          title="Stop sending this mailing?"
          description={`${people(mailing.deliveries.pending)} still waiting will not be sent it. Emails already sent cannot be taken back, and a stopped mailing cannot be started again.`}
          submit="Stop sending"
          tone="danger"
          onClose={close}
          action={async () => {
            setMailing(await call(cancelMailing, { params }));
            close();
          }}
        />
      )}
      {asking === 'retry' && (
        <ConfirmDialog
          title="Try the failed emails again?"
          description={`${people(retryable)} whose email could not be sent ${retryable === 1 ? 'is' : 'are'} tried again. Each person is checked again as it sends, so anyone who has since changed their mind is left out. You can do this ${String(MAX_RETRIES - mailing.retries)} more ${MAX_RETRIES - mailing.retries === 1 ? 'time' : 'times'}.`}
          submit="Try again"
          onClose={close}
          action={async () => {
            setMailing(await call(retryMailing, { params }));
            close();
          }}
        />
      )}
      {asking === 'remove' && (
        <ConfirmDialog
          title="Remove this draft?"
          description="The draft and its words are removed. You cannot undo this."
          submit="Remove draft"
          tone="danger"
          onClose={close}
          action={async () => {
            await call(removeMailing, { params });
            navigate(ENGAGE_PATH);
          }}
        />
      )}
    </>
  );
}

function LoadedMailing({ mailingId }: { mailingId: string }) {
  const { state, retry } = useLoad(loadMailingPage, mailingId);
  return (
    <WhenLoaded state={state} label="Loading the mailing" retry={retry}>
      {(loaded) => <MailingView initial={loaded} />}
    </WhenLoaded>
  );
}

/** One mailing: its words, who it goes to, and who it would reach or what became of it. */
export default function MailingPage() {
  return (
    <Gate permission="engage.mailings.read" title="Mailing">
      <LoadedMailing mailingId={useParam('mailingId')} />
    </Gate>
  );
}
