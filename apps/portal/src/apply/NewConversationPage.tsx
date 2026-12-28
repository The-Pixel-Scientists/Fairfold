// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Starts a conversation with the funder about one application. Everyone who
// works on the application can read it.

import { getApplication, startApplicantConversation } from '@pixel-scientists/grants/contracts';
import type { Application } from '@pixel-scientists/grants/contracts';
import { Link, buttonLook, useNavigate, useParams } from '@pixel-scientists/ui';
import { useCallback, useRef } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { conversationPath, messagesPath } from '../paths.ts';
import { MessageForm } from './MessageForm.tsx';
import { ApplyPage, ApplyScreen } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, nameOf, noApplication, placeUnderMessages } from './views.tsx';

function Start({ application }: { application: Application }) {
  const navigate = useNavigate();
  const started = useRef<string | null>(null);
  return (
    <>
      <MessageForm
        label="Message"
        withSubject
        send={async ({ subject, body }, options) => {
          const { id } = await callApi(
            startApplicantConversation,
            { params: { applicationId: application.id }, body: { subject, body } },
            options,
          );
          started.current = id;
        }}
        onSent={() => {
          if (started.current !== null) {
            navigate(conversationPath(application.id, started.current));
          }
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

const TITLE = 'Write to the funder';

const view = (application: Application): View => ({
  heading: {
    title: TITLE,
    ...placeUnderMessages(application, TITLE),
    intro: (
      <p>
        About {nameOf(application)}. Everyone who works on this application with you can read what
        you write here, and the funder’s answer.
      </p>
    ),
  },
  body: <Start application={application} />,
});

function NewConversation() {
  const { applicationId = '' } = useParams();
  const load = useCallback(
    () => callApi(getApplication, { params: { applicationId } }),
    [applicationId],
  );
  const { read, retry } = useRead(load);
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={{ ...loadingApplication, title: TITLE }}
      missing={noApplication}
      view={view}
    />
  );
}

/** `/applications/:applicationId/messages/new`. */
export default function NewConversationPage() {
  return (
    <ApplyScreen>
      <NewConversation />
    </ApplyScreen>
  );
}
