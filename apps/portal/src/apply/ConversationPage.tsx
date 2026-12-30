// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One conversation with the funder about an application, oldest message first,
// with a reply form. The funder's emails link here. A message shows who on the
// applicant's side wrote it, or "The funder", never the staff member. Bodies
// are plain text. The conversation is marked read only once it is on the screen.

import { apiBasePath } from '@pixel-scientists/domain/api';
import { fileTypeLabels } from '@pixel-scientists/domain/files';
import {
  downloadApplicantConversationFile,
  getApplicantConversation,
  getApplication,
  markApplicantConversationRead,
  sendApplicantMessage,
} from '@pixel-scientists/grants/contracts';
import type {
  ApplicantConversationDetail,
  ApplicantConversationMessage,
  Application,
  EmailedFile,
} from '@pixel-scientists/grants/contracts';
import { Link, Tag, buttonLook, fileSize, useParams } from '@pixel-scientists/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import type { Read } from '../party/useRead.ts';
import { messagesPath } from '../paths.ts';
import { ukTimeOf } from './format.ts';
import { MessageForm } from './MessageForm.tsx';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { Missing, View } from './parts.tsx';
import { loadingApplication, nameOf, placeUnderMessages } from './views.tsx';

interface Loaded {
  application: Application;
  conversation: ApplicantConversationDetail;
}

const RETRY_MARK_READ_MS = 3000;

/**
 * Marks the messages read once they are shown, once per conversation even when
 * the page mounts twice. A failure is tried once more, quietly, and never
 * stops anyone reading.
 */
function useMarkRead(applicationId: string, conversationId: string, unread: number): void {
  const marked = useRef<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    if (unread === 0 || marked.current === conversationId) return;
    marked.current = conversationId;
    const mark = () =>
      callApi(markApplicantConversationRead, { params: { applicationId, conversationId } });
    mark().catch(() => {
      timer.current = setTimeout(() => {
        void mark().catch(() => undefined);
      }, RETRY_MARK_READ_MS);
    });
  }, [applicationId, conversationId, unread]);
}

/** Where a file somebody emailed downloads from, made from ids alone. */
const fileHref = (applicationId: string, conversationId: string, fileId: string) =>
  `${apiBasePath}${downloadApplicantConversationFile.path
    .replace(':applicationId', encodeURIComponent(applicationId))
    .replace(':conversationId', encodeURIComponent(conversationId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

function Files({
  files,
  hrefFor,
}: {
  files: readonly EmailedFile[];
  hrefFor: (fileId: string) => string;
}) {
  if (files.length === 0) return null;
  return (
    <ul role="list" aria-label="Attached" className="flex flex-col gap-1 text-body">
      {files.map(({ name, file }, index) => (
        <li key={file?.id ?? `${String(index)}-${name}`} className="wrap-break-word">
          {file === null ? (
            <>
              {name} <span className="text-sm text-muted">could not be kept</span>
            </>
          ) : (
            <>
              <a href={hrefFor(file.id)} download>
                {name}
              </a>{' '}
              <span className="text-sm text-muted">
                {fileTypeLabels[file.type]}, {fileSize(file.bytes)}
              </span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function senderOf(message: ApplicantConversationMessage): string {
  if (message.side === 'staff') return 'The funder';
  if (message.mine) return 'You';
  return message.authorName ?? 'Someone who works on this with you';
}

/** An address, without the full stop or bracket that may follow it. */
const ADDRESS = /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/;

/**
 * A message's words. An address in this portal, such as the one a decision's
 * email ends with, is a link to follow. Any other stays as it was written.
 */
function Words({ body }: { body: string }) {
  return body.split(ADDRESS).map((part, index) => {
    // Every second part is an address, since the pattern keeps what it splits on.
    const here = index % 2 === 1 && part.startsWith(`${window.location.origin}/`);
    return here ? (
      <a key={index} href={part}>
        {part}
      </a>
    ) : (
      part
    );
  });
}

function Message({
  message,
  timeZone,
  hrefFor,
}: {
  message: ApplicantConversationMessage;
  timeZone: string;
  hrefFor: (fileId: string) => string;
}) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-divider bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-body font-semibold text-ink">{senderOf(message)}</h3>
        <span className="text-sm text-muted">
          {message.automatic && 'sent automatically, '}
          {message.addedByFunder === null
            ? message.byEmail && 'by email, '
            : `from an email sent ${ukTimeOf(message.addedByFunder, timeZone)}${message.fromOtherAddress === null ? '' : ` by ${message.fromOtherAddress}`}, added here by the funder `}
          <time dateTime={message.sentAt}>{ukTimeOf(message.sentAt, timeZone)}</time>
        </span>
        {message.unread && <Tag tone="info">New</Tag>}
      </div>
      <p className="max-w-prose whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">
        <Words body={message.body} />
      </p>
      <Files files={message.files} hrefFor={hrefFor} />
    </li>
  );
}

function Conversation({ application, conversation }: Loaded) {
  const { id } = conversation;
  const [messages, setMessages] = useState(conversation.messages);
  useMarkRead(application.id, id, conversation.unreadCount);
  return (
    <>
      <Block title="Messages">
        <ol role="list" className="flex flex-col gap-4">
          {messages.map((message) => (
            <Message
              key={message.id}
              message={message}
              timeZone={application.round.timeZone}
              hrefFor={(fileId) => fileHref(application.id, id, fileId)}
            />
          ))}
        </ol>
      </Block>
      <MessageForm
        label="Reply to the funder"
        send={async ({ body }, options) => {
          const next = await callApi(
            sendApplicantMessage,
            { params: { applicationId: application.id, conversationId: id }, body: { body } },
            options,
          );
          setMessages(next.messages);
        }}
      />
      <div>
        <Link to={messagesPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Back to your messages
        </Link>
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  const { application, conversation } = loaded;
  return {
    heading: {
      title: conversation.subject,
      ...placeUnderMessages(application, conversation.subject),
      intro: (
        <p>
          About {nameOf(application)}.{' '}
          {conversation.justYou
            ? 'Only you and the funder can read this.'
            : 'Everyone who works on this application with you can read this.'}
        </p>
      ),
    },
    body: <Conversation {...loaded} />,
  };
}

function Open() {
  const { applicationId = '', conversationId = '' } = useParams();
  const load = useCallback(async (): Promise<Loaded> => {
    const [application, conversation] = await Promise.all([
      callApi(getApplication, { params: { applicationId } }),
      callApi(getApplicantConversation, { params: { applicationId, conversationId } }),
    ]);
    return { application, conversation };
  }, [applicationId, conversationId]);
  const { read: latest, retry } = useRead(load);
  // Keep the first answer: a second read after "mark read" would show nothing new.
  const [first, setFirst] = useState<Loaded>();
  if (latest.status === 'ready' && first?.conversation.id !== conversationId) {
    setFirst(latest.data);
  }
  const read: Read<Loaded> =
    latest.status === 'ready' && first?.conversation.id === conversationId
      ? { status: 'ready', data: first }
      : latest;
  const missing: Missing = {
    text: 'We cannot find this conversation. It may be with somebody else, or your application may belong to another account.',
    to: messagesPath(applicationId),
    link: 'Go to your messages',
  };
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Conversation' }}
      missing={missing}
      view={view}
    />
  );
}

/** `/applications/:applicationId/messages/:conversationId`. */
export default function ConversationPage() {
  return (
    <ApplyScreen>
      <Open />
    </ApplyScreen>
  );
}
