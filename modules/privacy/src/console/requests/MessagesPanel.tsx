// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { Button, ErrorSummary, FormField, Panel, Textarea, useSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';

import { listRequestMessages, writeRequestMessage } from '../../contracts/index.ts';
import type { StaffRequestMessages } from '../../contracts/index.ts';
import { useOnce, useRead, useZone } from '../hooks.ts';
import { loadMembers } from '../loaders.ts';
import { Reading } from '../parts.tsx';
import { formatMoment } from '../words.ts';

const loadMessages = (requestId: string) => call(listRequestMessages, { params: { requestId } });

interface ThreadProps {
  requestId: string;
  person: string | null;
  thread: StaffRequestMessages;
  onSent: (thread: StaffRequestMessages) => void;
}

function Thread({ requestId, person, thread, onSent }: ThreadProps) {
  const zone = useZone();
  const team = useRead(loadMembers);
  const members = team.state.status === 'ready' ? team.state.value : null;
  const once = useOnce();
  const [body, setBody] = useState('');
  const form = useSubmit(['body'], () =>
    once(async (idempotencyKey) => {
      onSent(
        await call(writeRequestMessage, {
          params: { requestId },
          body: { body },
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        }),
      );
      setBody('');
    }),
  );
  const who = (message: StaffRequestMessages['messages'][number]) =>
    message.side === 'person'
      ? (person ?? 'The person')
      : (members?.find(({ id }) => id === message.membershipId)?.name ?? 'A team member');

  return (
    <div className="flex flex-col gap-4">
      {thread.messages.length === 0 ? (
        <p className="text-body text-muted">Nobody has written yet.</p>
      ) : (
        <ol aria-label="Messages" className="flex flex-col divide-y divide-divider">
          {thread.messages.map((message) => (
            <li key={message.id} className="flex flex-col gap-1 py-3 first:pt-0">
              <p className="text-sm text-muted">
                <span className="font-medium text-ink">{who(message)}</span>,{' '}
                {formatMoment(message.sentAt, zone)}
              </p>
              <p className="max-w-prose text-body break-words whitespace-pre-line text-ink">
                {message.body === '' ? 'Erased' : message.body}
              </p>
            </li>
          ))}
        </ol>
      )}
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-3">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <FormField
          label="Write to them"
          id="body"
          hint="They read it on the portal. We email them that a message is waiting, without its words."
          error={form.errorFor('body')}
        >
          <Textarea
            name="body"
            value={body}
            onChange={(event) => {
              setBody(event.target.value);
            }}
          />
        </FormField>
        <div>
          <Button type="submit" aria-disabled={form.pending || undefined}>
            Send message
          </Button>
        </div>
      </form>
    </div>
  );
}

/** What the person and the funder have written to each other about a request sent from the portal. */
export function MessagesPanel({ requestId, person }: { requestId: string; person: string | null }) {
  const { state, reload, set } = useRead(loadMessages, requestId);
  return (
    <Panel title="Messages">
      <Reading state={state} label="Loading messages" retry={reload} inline>
        {(thread) => <Thread requestId={requestId} person={person} thread={thread} onSent={set} />}
      </Reading>
    </Panel>
  );
}
