// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ErrorSummary,
  Tag,
  useAnnounce,
  useCan,
  useLeaveGuard,
  useLoad,
  useLocation,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useRequestKey } from '@pixel-scientists/ui/tool';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type {
  ConversationPerson,
  StaffConversation,
  StaffConversationDetail,
  StaffConversationList,
  VariationRequestList,
} from '../../../contracts/index.ts';
import { useParam } from '../../programme/Page.tsx';
import { messageAnchor } from '../paths.ts';
import { inOrder } from '../../../contracts/index.ts';
import { AddEmail } from './AddEmail.tsx';
import { ConversationsFrame } from './ConversationsFrame.tsx';
import { loadConversation, loadConversations, markRead, postMessage } from './loaders.ts';
import type { Place } from './loaders.ts';
import { Held, Message } from './Message.tsx';
import { checkDraft, emptyDraft, MessageFields } from './MessageFields.tsx';
import { deliveryHint, namesIn, personName, readersOf } from './words.ts';

function ReplyForm({
  place,
  detail,
  readers,
  repliesByEmail,
  onSent,
}: {
  place: Place;
  detail: StaffConversationDetail;
  readers: readonly ConversationPerson[];
  repliesByEmail: boolean;
  onSent: (detail: StaffConversationDetail) => void;
}) {
  const requestKey = useRequestKey();
  const [draft, setDraft] = useState(emptyDraft);
  useLeaveGuard(draft.body !== '');
  const emailed = readers.some(({ hasEmail }) => hasEmail);
  const form = useSubmit(['body'], async () => {
    checkDraft(draft);
    // The count makes the same words sent twice two messages, and a lost attempt tried again one.
    const { idempotencyKey } = requestKey({ ...draft, after: detail.messages.length });
    const next = await postMessage(place, draft, { idempotencyKey });
    setDraft({ ...draft, body: '' });
    onSent(next);
  });
  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      className="flex flex-col gap-4 border-t border-divider pt-5"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <MessageFields
        form={form}
        label={
          detail.with === null ? 'Reply to everyone' : `Reply to ${personName(detail.with.name)}`
        }
        hint={deliveryHint(readers, repliesByEmail)}
        emailed={emailed}
        value={draft}
        onChange={setDraft}
      />
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {emailed ? 'Send by email' : 'Send'}
        </Button>
      </div>
    </form>
  );
}

function Open({
  place,
  initial,
  list,
  onChanged,
}: {
  place: Place;
  initial: StaffConversationDetail;
  list: StaffConversationList;
  /** Tells the list beside it what has changed. */
  onChanged: (conversation: StaffConversation) => void;
}) {
  const [detail, setDetail] = useState(initial);
  const asked = useLocation().hash.slice(1);
  const [shown, setShown] = useState(
    () => initial.messages.find(({ id }) => messageAnchor(id) === asked)?.id ?? null,
  );
  const announce = useAnnounce();
  const canWrite = useCan('grants.applications.message');
  const readers = readersOf(detail, list.people);

  // A separate call, made once the messages are on screen; the other side is untouched.
  useEffect(() => {
    if (initial.unreadCount === 0) return;
    markRead(place).then(
      () => {
        onChanged({ ...initial, unreadCount: 0 });
      },
      () => undefined,
    );
  }, [place, initial, onChanged]);

  const change = (next: StaffConversationDetail) => {
    setDetail(next);
    onChanged({ ...next, unreadCount: 0 });
  };

  // What was asked for is in the answer already. A reply is a new message, which has to be read.
  const changed = async ({ requests }: VariationRequestList, replied: boolean) => {
    const byId = new Map(requests.map((request) => [request.id, request]));
    const known = new Set(detail.messages.flatMap(({ changes }) => changes.map(({ id }) => id)));
    change({
      ...detail,
      messages: detail.messages.map((message) => ({
        ...message,
        changes: [
          ...message.changes.flatMap(({ id }) => byId.get(id) ?? []),
          ...inOrder(
            requests.filter(
              ({ id, askedIn }) => !known.has(id) && askedIn?.messageId === message.id,
            ),
          ),
        ],
      })),
    });
    if (!replied) return;
    try {
      change(await loadConversation(place));
    } catch {
      announce('Your reply was sent. Reload the page to see it here.');
    }
  };

  return (
    <section aria-labelledby="conversation" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2
          id="conversation"
          className="min-w-0 text-xl font-semibold tracking-tight text-ink wrap-break-word"
        >
          {detail.subject}
        </h2>
        <Tag tone="neutral">
          {detail.with === null
            ? `With everyone: ${namesIn(list.people)}`
            : `With ${personName(detail.with.name)} only`}
        </Tag>
      </div>
      <ol aria-label="Messages, oldest first" className="flex flex-col">
        {detail.messages.map((message) => (
          <Message
            key={message.id}
            place={place}
            message={message}
            focused={message.id === shown}
            changing={
              list.awarded
                ? {
                    currency: detail.currency,
                    onChanged: (asks, replied) => {
                      void changed(asks, replied);
                    },
                  }
                : null
            }
          />
        ))}
      </ol>
      {detail.held.length > 0 && (
        <section aria-labelledby="held" className="flex flex-col gap-3">
          <h3 id="held" className="text-lg font-semibold tracking-tight text-ink">
            Emails to check
          </h3>
          <p className="max-w-prose text-body text-muted">
            These came to a reply address of this conversation. Only your team can see them until
            you add them.
          </p>
          <ul className="flex flex-col gap-3">
            {detail.held.map((email) => (
              <Held
                key={email.id}
                place={place}
                email={email}
                onDecided={(next, said) => {
                  change(next);
                  announce(said);
                }}
              />
            ))}
          </ul>
        </section>
      )}
      {canWrite && readers.length > 0 && (
        <section aria-labelledby="add-email" className="flex flex-col gap-3">
          <h3 id="add-email" className="text-lg font-semibold tracking-tight text-ink">
            Did they email you instead?
          </h3>
          <p className="max-w-prose text-body text-muted">
            Add an email they sent straight to you, and it is kept here with the rest.{' '}
            {namesIn(readers)} can read it here.
          </p>
          <AddEmail
            submissionId={place.submissionId}
            list={list}
            detail={detail}
            onAdded={(next) => {
              const before = new Set(detail.messages.map(({ id }) => id));
              change(next);
              setShown(next.messages.find(({ id }) => !before.has(id))?.id ?? null);
              announce('The email was added');
            }}
          />
        </section>
      )}
      {!canWrite ? null : readers.length === 0 ? (
        <p className="border-t border-divider pt-5 text-body text-muted">
          {personName(detail.with?.name ?? null)} no longer works on this, so nobody would read a
          reply here. Start a conversation with somebody else instead.
        </p>
      ) : (
        <ReplyForm
          place={place}
          detail={detail}
          readers={readers}
          repliesByEmail={list.repliesByEmail}
          onSent={(next) => {
            change(next);
            setShown(next.messages.at(-1)?.id ?? null);
            announce('Message sent');
          }}
        />
      )}
    </section>
  );
}

function Conversation({
  submissionId,
  conversationId,
  list,
  onChanged,
}: Place & {
  list: StaffConversationList;
  onChanged: (conversation: StaffConversation) => void;
}) {
  const place = useMemo(() => ({ submissionId, conversationId }), [submissionId, conversationId]);
  const { state, retry } = useLoad(loadConversation, place);
  return (
    <WhenLoaded state={state} label="Loading the conversation" retry={retry}>
      {(detail) => <Open place={place} initial={detail} list={list} onChanged={onChanged} />}
    </WhenLoaded>
  );
}

type Changes = Readonly<Record<string, StaffConversation>>;

/** The list as it was read, less what has been read, answered or decided since. */
function withChanges(list: StaffConversationList, changes: Changes): StaffConversationList {
  return {
    ...list,
    conversations: list.conversations
      .map((row) => {
        const { lastMessageAt, messageCount, unreadCount, heldCount } = changes[row.id] ?? row;
        return { ...row, lastMessageAt, messageCount, unreadCount, heldCount };
      })
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)),
  };
}

/** One conversation, open beside the list of them all. Opening it is recorded as a read. */
export default function ConversationPage() {
  const submissionId = useParam('submissionId');
  const conversationId = useParam('conversationId');
  const { state, retry, refresh } = useLoad(loadConversations, submissionId);
  const [changes, setChanges] = useState<Changes>({});
  const onChanged = useCallback((conversation: StaffConversation) => {
    setChanges((before) => ({ ...before, [conversation.id]: conversation }));
  }, []);
  const shown =
    state.status === 'ready'
      ? { status: 'ready' as const, value: withChanges(state.value, changes) }
      : state;
  return (
    <ConversationsFrame
      submissionId={submissionId}
      loaded={{ state: shown, retry, refresh }}
      open="conversation"
    >
      {(list) => (
        <Conversation
          key={conversationId}
          submissionId={submissionId}
          conversationId={conversationId}
          list={list}
          onChanged={onChanged}
        />
      )}
    </ConversationsFrame>
  );
}
