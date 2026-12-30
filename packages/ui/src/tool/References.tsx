// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References for someone who has applied, for a job (ADR 0095) or for a grant
// (ADR 0117): who has been asked, what came back, and asking someone else.
// The tool says who may read it and where its questions are set.

import { momentWords } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import {
  Button,
  CheckboxGroup,
  Link,
  Notice,
  Panel,
  SummaryList,
  Tag,
  useSubmit,
  useTenantTimeZone,
} from '../index.ts';
import { useRequestKey } from './again.ts';
import { TextField } from './fields.tsx';
import { ConfirmDialog, FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';

/** Someone the applicant named, whom nobody has asked yet. */
export interface NamedReferee {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly capacity: string;
  /** They want to be told before anyone writes to them. */
  readonly askFirst: boolean;
}

export interface ListedReference {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly capacity: string;
  readonly state: 'asked' | 'expired' | 'given' | 'declined';
  readonly askedAt: string;
  readonly askedBy: string | null;
  /** Whoever asked said that they had told who it is about. */
  readonly applicantTold?: boolean | undefined;
  /** How many links they have been sent. */
  readonly asks: number;
  readonly linkEndsAt: string | null;
  readonly answeredAt: string | null;
  readonly answers: readonly { readonly question: string; readonly answer: string }[];
}

export interface ReferencesShown {
  readonly references: readonly ListedReference[];
  readonly named: readonly NamedReferee[];
  readonly questions: readonly string[];
}

type AskInput = { name: string; email: string; capacity: string; applicantTold?: true };

export interface ReferencesProps<L extends ReferencesShown> {
  /** What the tool calls whoever it is about. */
  who: 'candidate' | 'applicant';
  /** Who reads what a referee says, and when it goes. */
  about: string;
  /** How a referee might know them, as an example. */
  example: string;
  initial: L;
  mayAsk: boolean;
  /** Nothing more is wanted: a link still out has stopped working. */
  over?: boolean;
  /** Words above the list, such as how many were asked for. */
  wanted?: string;
  /** Whoever asks says they have told them, for someone they did not name or asked to hear about. */
  mustTell?: boolean;
  limits: { readonly references: number; readonly asks: number; readonly days: number };
  /** Where the questions are set, or null for someone who cannot change them. */
  settings: { readonly to: string; readonly label: string } | null;
  /** `named` is who the applicant named, where that is who is being asked. */
  ask: (
    body: AskInput,
    options: { readonly idempotencyKey: string },
    named: NamedReferee | null,
  ) => Promise<L>;
  askAgain: (referenceId: string) => Promise<L>;
  remove: (referenceId: string) => Promise<L>;
  /** Takes out someone who was named and never asked. */
  takeOut: (refereeId: string) => Promise<L>;
}

const states = {
  asked: { label: 'Waiting for them', tone: 'info' },
  expired: { label: 'Link has run out', tone: 'warning' },
  given: { label: 'Given', tone: 'success' },
  declined: { label: 'Cannot give one', tone: 'neutral' },
} as const;

const capital = (word: string) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`;

const dayOf = (instant: string, timeZone: string) => momentWords(new Date(instant), timeZone).day;

function AskDialog<L extends ReferencesShown>({
  who,
  example,
  days,
  ask,
  questions,
  named,
  mustTell = false,
  onSaved,
  onClose,
}: Pick<ReferencesProps<L>, 'who' | 'example' | 'ask' | 'mustTell'> & {
  days: number;
  questions: readonly string[];
  /** Who they named, where that is who is being asked. */
  named: NamedReferee | null;
  onSaved: (list: L) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(named?.name ?? '');
  const [email, setEmail] = useState(named?.email ?? '');
  const [capacity, setCapacity] = useState(named?.capacity ?? '');
  const [told, setTold] = useState(false);
  const moved = named !== null && email.trim().toLowerCase() !== named.email.toLowerCase();
  const asksTold = mustTell && (named === null || named.askFirst || moved);
  const requestKey = useRequestKey();
  const form = useSubmit(
    ['name', 'email', 'capacity', 'applicantTold'],
    naming(topField, async () => {
      const body = { name, email, capacity, ...(told ? { applicantTold: true as const } : {}) };
      onSaved(await ask(body, requestKey(body), named));
    }),
  );
  return (
    <FormDialog
      title="Ask for a reference"
      description={`We email them a link that works for ${String(days)} days. They need no account. The email does not say who it is about, and the page it opens does. ${mustTell ? `Tell the ${who} before you ask anyone they did not name.` : `Ask only someone the ${who} has named, once the ${who} knows you are about to.`}`}
      submit="Send the email"
      form={form}
      onClose={onClose}
    >
      {named?.askFirst === true && (
        <Notice tone="warning" title={`Tell the ${who} first`}>
          They asked to know before you contact {named.name}.
        </Notice>
      )}
      <TextField form={form} id="name" label="Their name" value={name} onChange={setName} />
      <TextField
        form={form}
        id="email"
        type="email"
        label="Their email address"
        hint="A work address helps you know it is really them."
        value={email}
        onChange={setEmail}
      />
      <TextField
        form={form}
        id="capacity"
        label={`How they know the ${who} (optional)`}
        hint={`Such as ${example}. The person you ask does not see this.`}
        value={capacity}
        onChange={setCapacity}
      />
      {asksTold && (
        <CheckboxGroup
          id="applicantTold"
          name="applicantTold"
          legend={
            named === null
              ? `The ${who} did not name them`
              : moved
                ? `The ${who} did not give this address`
                : `The ${who} asked to know first`
          }
          values={told ? ['told'] : []}
          onValuesChange={(values) => {
            setTold(values.includes('told'));
          }}
          error={form.errorFor('applicantTold')}
          options={[{ value: 'told', label: `I have told the ${who} that we are asking them` }]}
        />
      )}
      <div className="flex flex-col gap-2 text-body text-ink">
        <p>They are asked:</p>
        <ul className="list-disc ps-5">
          {questions.map((question) => (
            <li key={question}>{question}</li>
          ))}
        </ul>
      </div>
    </FormDialog>
  );
}

function ReferenceView({
  who,
  reference,
  timeZone,
  mostAsks,
  over,
  onAgain,
  onRemove,
}: {
  who: string;
  reference: ListedReference;
  over: boolean;
  timeZone: string;
  mostAsks: number;
  onAgain: () => void;
  onRemove: () => void;
}) {
  const { name, state, answers, linkEndsAt, answeredAt } = reference;
  const waiting = state === 'asked' || state === 'expired';
  const said =
    waiting && over ? ({ label: 'No longer needed', tone: 'neutral' } as const) : states[state];
  return (
    <li className="flex flex-col gap-4 border-b border-divider pb-6 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex flex-wrap items-center gap-3 text-lg font-semibold text-ink">
          {name}
          <Tag tone={said.tone}>{said.label}</Tag>
        </h3>
        <div className="flex flex-wrap gap-3">
          {waiting && !over && reference.asks < mostAsks && (
            <Button onClick={onAgain}>
              Send a new link <span className="sr-only">to {name}</span>
            </Button>
          )}
          <Button onClick={onRemove}>
            Remove <span className="sr-only">the reference from {name}</span>
          </Button>
        </div>
      </div>
      <SummaryList
        items={[
          {
            term: 'Email address',
            value: <span className="[overflow-wrap:anywhere]">{reference.email}</span>,
          },
          ...(reference.capacity === ''
            ? []
            : [{ term: 'How they know them', value: reference.capacity }]),
          {
            term: 'Asked',
            value: `${dayOf(reference.askedAt, timeZone)} by ${reference.askedBy ?? 'someone no longer here'}${waiting && !over ? `, link ${String(reference.asks)} of ${String(mostAsks)}` : ''}`,
          },
          ...(reference.applicantTold === true
            ? [
                {
                  term: `${capital(who)} told`,
                  value: `Yes, said by ${reference.askedBy ?? 'someone no longer here'}`,
                },
              ]
            : []),
          ...(linkEndsAt === null || over
            ? []
            : [
                {
                  term: state === 'expired' ? 'Link ran out' : 'Link works until',
                  value: dayOf(linkEndsAt, timeZone),
                },
              ]),
          ...(answeredAt === null
            ? []
            : [
                {
                  term: state === 'given' ? 'Given' : 'Said no',
                  value: dayOf(answeredAt, timeZone),
                },
              ]),
        ]}
      />
      {answers.length > 0 && (
        <dl className="flex max-w-prose flex-col gap-4">
          {answers.map(({ question, answer }) => (
            <div key={question}>
              <dt className="text-body font-medium text-ink">{question}</dt>
              <dd
                className={
                  answer === ''
                    ? 'text-body text-muted'
                    : 'whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]'
                }
              >
                {answer === '' ? 'They left this out.' : answer}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

type Asking =
  | { kind: 'ask'; named: NamedReferee | null }
  | { kind: 'takeOut'; named: NamedReferee }
  | { kind: 'again' | 'remove'; reference: ListedReference };

/** One person's references, for a tool's page about them. */
export function References<L extends ReferencesShown>({
  who,
  about,
  example,
  initial,
  mayAsk,
  over = false,
  wanted,
  mustTell = false,
  limits,
  settings,
  ask,
  askAgain,
  remove,
  takeOut,
}: ReferencesProps<L>) {
  const timeZone = useTenantTimeZone();
  const [list, setList] = useState(initial);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (next: L) => {
    setList(next);
    setSaid(words);
    setAsking(null);
  };
  const { references, named, questions } = list;
  const noQuestions = questions.length === 0;
  return (
    <Panel
      title="References"
      actions={
        mayAsk && !noQuestions && references.length < limits.references ? (
          <Button
            onClick={() => {
              setAsking({ kind: 'ask', named: null });
            }}
          >
            Ask for a reference
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        <p className="max-w-prose text-body text-muted">{about}</p>
        {wanted !== undefined && <p className="text-body text-ink">{wanted}</p>}
        <p role="status" className="text-body text-ink empty:hidden">
          {said}
        </p>
        {mayAsk && noQuestions && (
          <Notice title="There is nothing to ask a referee yet">
            {settings === null ? (
              'Ask someone who can change your settings to add your questions first.'
            ) : (
              <>
                Add your questions in <Link to={settings.to}>{settings.label}</Link>, then come back
                to ask.
              </>
            )}
          </Notice>
        )}
        {named.length > 0 && (
          <div className="flex flex-col gap-3">
            <h3 className="text-body font-semibold text-ink">Named by the {who}</h3>
            <ul className="flex flex-col divide-y divide-divider border-y border-divider">
              {named.map((referee) => (
                <li
                  key={referee.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0 text-body [overflow-wrap:anywhere]">
                    <p className="font-medium text-ink">{referee.name}</p>
                    <p className="text-ink">{referee.capacity}</p>
                    <p className="text-muted">{referee.email}</p>
                    {referee.askFirst && (
                      <p className="text-muted">The {who} asks to be told first.</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {mayAsk && !noQuestions && references.length < limits.references && (
                      <Button
                        onClick={() => {
                          setAsking({ kind: 'ask', named: referee });
                        }}
                      >
                        Ask for a reference <span className="sr-only">from {referee.name}</span>
                      </Button>
                    )}
                    <Button
                      onClick={() => {
                        setAsking({ kind: 'takeOut', named: referee });
                      }}
                    >
                      Take out <span className="sr-only">{referee.name}</span>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {references.length === 0 ? (
          <p className="text-body text-muted">Nobody has been asked for a reference.</p>
        ) : (
          <ul className="flex flex-col gap-6">
            {references.map((reference) => (
              <ReferenceView
                key={reference.id}
                who={who}
                reference={reference}
                timeZone={timeZone}
                mostAsks={limits.asks}
                over={over}
                onAgain={() => {
                  setAsking({ kind: 'again', reference });
                }}
                onRemove={() => {
                  setAsking({ kind: 'remove', reference });
                }}
              />
            ))}
          </ul>
        )}
      </div>
      {asking?.kind === 'ask' && (
        <AskDialog
          who={who}
          example={example}
          days={limits.days}
          ask={ask}
          questions={questions}
          named={asking.named}
          mustTell={mustTell}
          onSaved={saved('We have emailed them a link.')}
          onClose={close}
        />
      )}
      {asking?.kind === 'again' && (
        <ConfirmDialog
          title={`Send ${asking.reference.name} a new link?`}
          description={`It goes to ${asking.reference.email} and works for ${String(limits.days)} days. The link they had before stops working.`}
          submit="Send a new link"
          onClose={close}
          action={async () => {
            saved('We have emailed them a new link.')(await askAgain(asking.reference.id));
          }}
        />
      )}
      {asking?.kind === 'takeOut' && (
        <ConfirmDialog
          title={`Take out ${asking.named.name}?`}
          description={`Their name and email address are deleted. The ${who} is not told, so let them know if they need to name someone else.`}
          submit="Take out"
          onClose={close}
          action={async () => {
            saved(`${asking.named.name} is taken out.`)(await takeOut(asking.named.id));
          }}
        />
      )}
      {asking?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove the reference from ${asking.reference.name}?`}
          description={
            asking.reference.state === 'given'
              ? 'What they wrote is deleted, with their name and email address. It cannot be brought back.'
              : 'Their name and email address are deleted, and any link they have stops working.'
          }
          submit="Remove"
          onClose={close}
          action={async () => {
            saved('The reference is removed.')(await remove(asking.reference.id));
          }}
        />
      )}
    </Panel>
  );
}
