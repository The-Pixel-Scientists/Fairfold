// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A candidate's references (ADR 0095): who has been asked, what came back,
// and asking someone else. Only members who manage candidates see it.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Link,
  Notice,
  Panel,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  ConfirmDialog,
  FormDialog,
  naming,
  TextField,
  topField,
  useRequestKey,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  askForReference,
  askForReferenceAgain,
  formatInstantDay,
  MAX_ASKS,
  MAX_REFERENCES,
  REFERENCE_DAYS,
  removeReference,
} from '../contracts/index.ts';
import type { NamedReferee, Reference, ReferenceList } from '../contracts/index.ts';
import { loadReferences } from './loaders.ts';
import { RECRUITMENT_SETTINGS_PATH } from './paths.ts';
import { referenceWords } from './words.ts';

function AskDialog({
  candidateId,
  questions,
  named,
  onSaved,
  onClose,
}: {
  candidateId: string;
  questions: readonly string[];
  /** Who the candidate named, where that is who is being asked. */
  named: NamedReferee | null;
  onSaved: (list: ReferenceList) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(named?.name ?? '');
  const [email, setEmail] = useState(named?.email ?? '');
  const [capacity, setCapacity] = useState(named?.capacity ?? '');
  const requestKey = useRequestKey();
  const form = useSubmit(
    ['name', 'email', 'capacity'],
    naming(topField, async () => {
      const body = { name, email, capacity };
      onSaved(await call(askForReference, { params: { candidateId }, body }, requestKey(body)));
    }),
  );
  return (
    <FormDialog
      title="Ask for a reference"
      description={`We email them a link that works for ${String(REFERENCE_DAYS)} days. They need no account. The email does not say who it is about, and the page it opens does. Ask only someone the candidate has named, once the candidate knows you are about to.`}
      submit="Send the email"
      form={form}
      onClose={onClose}
    >
      {named?.askFirst === true && (
        <Notice tone="warning" title="Tell the candidate first">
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
        label="How they know the candidate (optional)"
        hint="Such as their manager at an earlier job. The person you ask does not see this."
        value={capacity}
        onChange={setCapacity}
      />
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
  reference,
  timeZone,
  onAgain,
  onRemove,
}: {
  reference: Reference;
  timeZone: string;
  onAgain: () => void;
  onRemove: () => void;
}) {
  const { name, state, answers, linkEndsAt, answeredAt } = reference;
  const said = referenceWords[state];
  const waiting = state === 'asked' || state === 'expired';
  return (
    <li className="flex flex-col gap-4 border-b border-divider pb-6 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex flex-wrap items-center gap-3 text-lg font-semibold text-ink">
          {name}
          <Tag tone={said.tone}>{said.label}</Tag>
        </h3>
        <div className="flex flex-wrap gap-3">
          {waiting && reference.asks < MAX_ASKS && (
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
            value: `${formatInstantDay(reference.askedAt, timeZone)} by ${reference.askedBy ?? 'someone no longer here'}`,
          },
          ...(linkEndsAt === null
            ? []
            : [
                {
                  term: state === 'expired' ? 'Link ran out' : 'Link works until',
                  value: formatInstantDay(linkEndsAt, timeZone),
                },
              ]),
          ...(answeredAt === null
            ? []
            : [
                {
                  term: state === 'given' ? 'Given' : 'Said no',
                  value: formatInstantDay(answeredAt, timeZone),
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
  { kind: 'ask'; named: NamedReferee | null } | { kind: 'again' | 'remove'; reference: Reference };

function Listed({
  candidateId,
  initial,
  mayAsk,
}: {
  candidateId: string;
  initial: ReferenceList;
  mayAsk: boolean;
}) {
  const configure = useCan('people.settings.manage');
  const timeZone = useTenantTimeZone();
  const [list, setList] = useState(initial);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (next: ReferenceList) => {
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
        mayAsk && !noQuestions && references.length < MAX_REFERENCES ? (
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
        <p className="max-w-prose text-body text-muted">
          What a referee says is shown only to people who manage candidates. It is given in
          confidence, so the candidate does not see it here, and it is deleted with their
          application.
        </p>
        <p role="status" className="text-body text-ink empty:hidden">
          {said}
        </p>
        {mayAsk && noQuestions && (
          <Notice title="There is nothing to ask a referee yet">
            {configure ? (
              <>
                Add your questions in{' '}
                <Link to={RECRUITMENT_SETTINGS_PATH}>Recruitment’s settings</Link>, then come back
                to ask.
              </>
            ) : (
              'Ask someone who can change Recruitment’s settings to add your questions first.'
            )}
          </Notice>
        )}
        {named.length > 0 && (
          <div className="flex flex-col gap-3">
            <h3 className="text-body font-semibold text-ink">Named by the candidate</h3>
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
                      <p className="text-muted">The candidate asks to be told first.</p>
                    )}
                  </div>
                  {mayAsk && !noQuestions && references.length < MAX_REFERENCES && (
                    <Button
                      onClick={() => {
                        setAsking({ kind: 'ask', named: referee });
                      }}
                    >
                      Ask for a reference <span className="sr-only">from {referee.name}</span>
                    </Button>
                  )}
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
                reference={reference}
                timeZone={timeZone}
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
          candidateId={candidateId}
          questions={questions}
          named={asking.named}
          onSaved={saved('We have emailed them a link.')}
          onClose={close}
        />
      )}
      {asking?.kind === 'again' && (
        <ConfirmDialog
          title={`Send ${asking.reference.name} a new link?`}
          description={`It goes to ${asking.reference.email} and works for ${String(REFERENCE_DAYS)} days. The link they had before stops working.`}
          submit="Send a new link"
          onClose={close}
          action={async () => {
            saved('We have emailed them a new link.')(
              await call(askForReferenceAgain, {
                params: { candidateId, referenceId: asking.reference.id },
              }),
            );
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
            saved('The reference is removed.')(
              await call(removeReference, {
                params: { candidateId, referenceId: asking.reference.id },
              }),
            );
          }}
        />
      )}
    </Panel>
  );
}

export function References({ candidateId, mayAsk }: { candidateId: string; mayAsk: boolean }) {
  const { state, retry } = useLoad(loadReferences, candidateId);
  return (
    <WhenLoaded state={state} label="Loading the references" retry={retry}>
      {(list) => (
        <Listed key={candidateId} candidateId={candidateId} initial={list} mayAsk={mayAsk} />
      )}
    </WhenLoaded>
  );
}
