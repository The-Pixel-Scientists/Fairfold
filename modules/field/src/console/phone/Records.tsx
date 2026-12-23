// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Dialog,
  LoadingState,
  Notice,
  Panel,
  Tag,
  useLoad,
  useNavigate,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { ProblemError } from '@pixel-scientists/domain/api';
import { useState } from 'react';

import type { WorkItem } from '../../contracts/index.ts';
import type { Connection } from './connection.ts';
import { ScreenHeading } from './Frame.tsx';
import { hasWork, statusOf } from './held.ts';
import type { Held } from './held.ts';
import type { Kept } from './keep.ts';
import type { Phone, PhoneState } from './phone.ts';
import { SignInLink } from './SetUp.tsx';
import { PHONE_PATH } from '../paths.ts';
import { counted, formatDay, formatMoment, heldWords, untilWords } from '../words.ts';

type Open = Extract<PhoneState, { status: 'open' }>;

/** What has not reached the server, said first and in as few words as it takes. */
function Unsent({
  phone,
  state,
  connection,
}: {
  phone: Phone;
  state: Open;
  connection: Connection;
}) {
  const unsent = state.records.filter(hasWork);
  const ready = unsent.filter((held) => statusOf(held) === 'ready');
  if (unsent.length === 0) {
    return (
      <Notice tone="success" title="Nothing is waiting to be sent">
        <p>Everything you have done on this phone is with your organisation.</p>
      </Notice>
    );
  }
  const title = `${counted(unsent.length, 'record has', 'records have')} not been sent`;
  if (connection.kind === 'signed-out' || state.held === 'signed-out') {
    return (
      <Notice tone="warning" title={title} action={<SignInLink>Sign in to send</SignInLink>}>
        <p>Your work is safe on this phone. Sign in to your account to send what is ready.</p>
      </Notice>
    );
  }
  if (connection.kind === 'someone-else') {
    return (
      <Notice tone="danger" title={title} action={<SignInLink>Sign in</SignInLink>}>
        <p>
          This phone was set up by another member, and only they can send from it. Sign out in the
          console, then sign in as them.
        </p>
      </Notice>
    );
  }
  const reachable = connection.kind === 'ready' && state.held === null;
  return (
    <Notice
      tone="warning"
      title={title}
      action={
        ready.length > 0 && (
          <Button
            variant="primary"
            aria-disabled={state.sending !== null || undefined}
            onClick={() => {
              void phone.send();
            }}
          >
            {state.sending === null ? 'Try to send now' : 'Sending'}
          </Button>
        )
      }
    >
      <p>
        {ready.length === 0
          ? 'Open each one and press Send when you have finished it.'
          : reachable
            ? `${counted(ready.length, 'is', 'are')} ready and will go in a moment. Keep this page open.`
            : `${counted(ready.length, 'is ready. It goes', 'are ready. They go')} when this page is open, unlocked and has a signal.`}
      </p>
    </Notice>
  );
}

function RecordRow({ held, now }: { held: Held; now: number }) {
  const navigate = useNavigate();
  const { packet } = held;
  const { label, tone } = heldWords[statusOf(held)];
  const ends = untilWords(packet.expiresAt, now);
  return (
    <li className="flex flex-col gap-2 border-t border-divider py-4 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="min-w-0 text-base font-semibold wrap-break-word text-ink">{packet.title}</h3>
        <Tag tone={tone}>{label}</Tag>
      </div>
      <p className="text-body text-muted">
        {[packet.kindLabel, packet.detail, packet.on === null ? '' : formatDay(packet.on)]
          .filter((part) => part !== '')
          .join(', ')}
      </p>
      <p className="text-body text-muted">
        {hasWork(held)
          ? 'Stays on this phone until it is sent.'
          : `Deleted from this phone ${ends}.`}
      </p>
      {held.problem !== null && <p className="text-body font-medium text-danger">{held.problem}</p>}
      <div>
        <Button
          onClick={() => {
            navigate(`${PHONE_PATH}?record=${packet.id}`);
          }}
        >
          {hasWork(held) ? 'Carry on' : 'Open'} <span className="sr-only">{packet.title}</span>
        </Button>
      </div>
    </li>
  );
}

const workOf = (phone: Phone) => phone.work();

/** What the member may take out, which only the server knows. */
function TakeOut({
  phone,
  name,
  records,
}: {
  phone: Phone;
  /** This phone's own name, which is no news in a list of the phones a record is on. */
  name: string;
  records: readonly Held[];
}) {
  const { state, retry } = useLoad(workOf, phone);
  const [taking, setTaking] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (state.status === 'loading') return <LoadingState label="Looking for records to take out" />;
  if (state.status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-body text-ink">{state.message}</p>
        <Button onClick={retry}>Try again</Button>
      </div>
    );
  }
  const here = new Set(records.map(({ packet }) => `${packet.kind}:${packet.recordId}`));
  const items = state.value.filter((item) => !here.has(`${item.kind}:${item.recordId}`));
  if (items.length === 0) {
    return (
      <p className="text-body text-muted">
        {records.length === 0
          ? 'You have nothing to take out. A monitoring visit appears here once it is planned and you are down as going.'
          : 'Everything you can take out is already on this phone.'}
      </p>
    );
  }
  const take = async (item: WorkItem) => {
    setTaking(item.recordId);
    setProblem(null);
    try {
      await phone.takeOut(item);
    } catch (error) {
      setProblem(
        error instanceof ProblemError ? error.detail : 'It could not be saved on this phone.',
      );
    } finally {
      setTaking(null);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <ul role="list">
        {items.map((item) => {
          const others = item.phones.filter((other) => other !== name);
          return (
            <li
              key={`${item.kind}:${item.recordId}`}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-divider py-3 first:border-t-0 first:pt-0 last:pb-0"
            >
              <div className="flex min-w-0 flex-col">
                <span className="font-medium wrap-break-word text-ink">{item.title}</span>
                <span className="text-body text-muted">
                  {[item.kindLabel, item.on === null ? '' : formatDay(item.on)]
                    .filter((part) => part !== '')
                    .join(', ')}
                </span>
                {others.length > 0 && (
                  <span className="text-body text-muted">Also on {others.join(' and ')}</span>
                )}
              </div>
              <Button
                aria-disabled={taking !== null || undefined}
                onClick={() => {
                  if (taking === null) void take(item);
                }}
              >
                {taking === item.recordId ? 'Taking out' : 'Take out'}{' '}
                <span className="sr-only">{item.title}</span>
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const keptWords: Record<Kept | 'checking', { title: string; words: string }> = {
  checking: { title: 'Getting ready to work without a signal', words: 'Keep this page open.' },
  ready: {
    title: 'This phone is ready to work without a signal',
    words: 'Open Field App from your home screen, with or without a connection.',
  },
  failed: {
    title: 'Not ready to work without a signal yet',
    words: 'The page could not be saved on this phone. Open it again where the signal is better.',
  },
  cannot: {
    title: 'This browser cannot open the page without a signal',
    words: 'Use an up-to-date version of Safari, Chrome, Edge or Firefox.',
  },
};

/** The first screen once a phone is unlocked. */
export function Records({
  phone,
  state,
  connection,
  kept,
  now,
}: {
  phone: Phone;
  state: Open;
  connection: Connection;
  kept: Kept | 'checking';
  now: number;
}) {
  const [erasing, setErasing] = useState(false);
  const zone = useTenantTimeZone();
  const { records, sent, setup } = state;
  const unsent = records.filter(hasWork).length;
  const ready = keptWords[kept];
  return (
    <>
      <ScreenHeading>{setup.name}</ScreenHeading>
      <Unsent phone={phone} state={state} connection={connection} />
      {sent.length > 0 && (
        <Panel title="Sent just now">
          <ul role="list" className="flex flex-col gap-2">
            {sent.map((record) => (
              <li key={record.packetId} className="text-body text-ink">
                <span className="font-medium">{record.title}</span>
                {record.status === 'waiting'
                  ? ': received, but someone changed the same answers. Open Field App in the console to choose between them.'
                  : ': on the record.'}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel title="On this phone">
        {records.length === 0 ? (
          <p className="text-body text-muted">
            Nothing yet. Take out what you need below, while you have a signal.
          </p>
        ) : (
          <ul role="list">
            {records.map((held) => (
              <RecordRow key={held.packet.id} held={held} now={now} />
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Take out">
        {connection.kind === 'ready' ? (
          // Asked for again once a record is sent, since one just visited has left the list.
          <TakeOut key={sent.length} phone={phone} name={setup.name} records={records} />
        ) : (
          <p className="text-body text-muted">
            {connection.kind === 'offline'
              ? 'You need a signal to take out more records.'
              : 'Sign in as the member who set up this phone to take out more records.'}
          </p>
        )}
      </Panel>
      <Panel title="This phone">
        <div className="flex flex-col items-start gap-3">
          <p role="status" className="text-body text-ink">
            <span className="font-medium">{ready.title}.</span> {ready.words}
          </p>
          <p className="text-body text-muted">
            It locks after {counted(setup.rules.lockMinutes, 'minute', 'minutes')} without use, and
            deletes a record {counted(setup.rules.holdDays, 'day', 'days')} after you take it out.
            {records[0] !== undefined &&
              ` The oldest here was taken out on ${formatMoment(
                records.map(({ packet }) => packet.takenOutAt).sort()[0] ?? '',
                zone,
              )}.`}
          </p>
          <Button
            variant="quiet"
            onClick={() => {
              setErasing(true);
            }}
          >
            Erase everything on this phone
          </Button>
        </div>
      </Panel>
      {erasing && (
        <Dialog
          open
          onOpenChange={setErasing}
          title="Erase everything on this phone?"
          description={
            unsent === 0
              ? 'Every record is deleted from the phone and it leaves your list. Nothing is waiting to be sent.'
              : `${counted(unsent, 'record has', 'records have')} work that was never sent. It is lost for good.`
          }
          actions={
            <>
              <Button
                data-autofocus
                onClick={() => {
                  setErasing(false);
                }}
              >
                Keep everything
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  void phone.eraseAll();
                }}
              >
                Erase everything
              </Button>
            </>
          }
        />
      )}
    </>
  );
}
