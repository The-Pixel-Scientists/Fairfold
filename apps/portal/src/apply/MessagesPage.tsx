// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The conversations between the applicant and the funder about one
// application, the one with the newest message first, and the way to start
// another. Each opens on a page of its own.

import { getApplication, listApplicantConversations } from '@pixel-scientists/grants/contracts';
import type {
  ApplicantConversation,
  ApplicantConversationList,
  Application,
} from '@pixel-scientists/grants/contracts';
import { Link, Tag, buttonLook, useParams } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath, conversationPath, newConversationPath } from '../paths.ts';
import { ukTimeOf } from './format.ts';
import { ApplyPage, ApplyScreen } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

interface Loaded {
  application: Application;
  list: ApplicantConversationList;
}

function Card({
  application,
  conversation,
}: {
  application: Application;
  conversation: ApplicantConversation;
}) {
  const { id, subject, unreadCount, justYou, lastMessageAt } = conversation;
  return (
    <li className="flex flex-col gap-1 rounded-lg border border-divider bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link
          to={conversationPath(application.id, id)}
          className="min-w-0 text-body font-semibold wrap-break-word"
        >
          {subject}
        </Link>
        {unreadCount > 0 && <Tag tone="info">{unreadCount} new</Tag>}
      </div>
      <p className="text-sm text-muted">
        {justYou && 'Only between you and the funder. '}
        Last message{' '}
        <time dateTime={lastMessageAt}>{ukTimeOf(lastMessageAt, application.round.timeZone)}</time>
      </p>
    </li>
  );
}

function Conversations({ application, list }: Loaded) {
  return (
    <>
      <div>
        <Link
          to={newConversationPath(application.id)}
          {...buttonLook('primary', 'w-full sm:w-auto')}
        >
          Write to the funder
        </Link>
      </div>
      {list.conversations.length === 0 ? (
        <p className="max-w-prose text-body text-ink">There are no messages yet.</p>
      ) : (
        <ul role="list" aria-label="Conversations, newest first" className="flex flex-col gap-4">
          {list.conversations.map((conversation) => (
            <Card key={conversation.id} application={application} conversation={conversation} />
          ))}
        </ul>
      )}
      <div>
        <Link to={applicationPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Back to your application
        </Link>
      </div>
    </>
  );
}

const countWords = (count: number) =>
  `${String(count)} new ${count === 1 ? 'message' : 'messages'}`;

function view(loaded: Loaded): View {
  const { application, list } = loaded;
  return {
    heading: {
      title: 'Messages',
      ...placeOf(application, 'Messages'),
      intro: (
        <p>
          About {nameOf(application)}.
          {list.unreadCount > 0 && ` You have ${countWords(list.unreadCount)}.`}
        </p>
      ),
    },
    body: <Conversations {...loaded} />,
  };
}

function Messages() {
  const { applicationId = '' } = useParams();
  const load = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, list] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(listApplicantConversations, { params }),
    ]);
    return { application, list };
  }, [applicationId]);
  const { read, retry } = useRead(load);
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Messages' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** The conversations about one application: `/applications/:applicationId/messages`. */
export default function MessagesPage() {
  return (
    <ApplyScreen>
      <Messages />
    </ApplyScreen>
  );
}
