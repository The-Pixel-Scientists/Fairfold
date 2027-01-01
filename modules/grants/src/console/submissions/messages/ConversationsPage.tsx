// SPDX-License-Identifier: AGPL-3.0-or-later

import { useCan, useLoad, useNavigate } from '@pixel-scientists/ui';

import { useParam } from '../../programme/Page.tsx';
import { conversationPath } from '../paths.ts';
import { AddEmail } from './AddEmail.tsx';
import { ConversationsFrame } from './ConversationsFrame.tsx';
import { loadConversations } from './loaders.ts';

/** Every conversation on a submission or grant. None is open: opening one is recorded as a read. */
export default function ConversationsPage() {
  const submissionId = useParam('submissionId');
  const navigate = useNavigate();
  const canWrite = useCan('grants.applications.message');
  const loaded = useLoad(loadConversations, submissionId);
  return (
    <ConversationsFrame submissionId={submissionId} loaded={loaded} open="nothing">
      {(list) => (
        <div className="flex flex-col gap-6">
          <p className="rounded-lg border border-dashed border-divider p-gutter text-body text-muted">
            {list.conversations.length === 0
              ? 'Nobody has written yet. Emails you send from here, and the answers to them, are all kept.'
              : 'Choose a conversation to read it.'}
          </p>
          {canWrite && list.people.length > 0 && (
            <section aria-labelledby="add-email" className="flex flex-col gap-3">
              <h2 id="add-email" className="text-lg font-semibold tracking-tight text-ink">
                Start one from an email
              </h2>
              <p className="max-w-prose text-body text-muted">
                Add an email they sent straight to you. To add it to a conversation you have
                already, open that conversation first.
              </p>
              <AddEmail
                submissionId={submissionId}
                list={list}
                detail={null}
                onAdded={({ id }) => {
                  navigate(conversationPath(submissionId, id));
                }}
              />
            </section>
          )}
        </div>
      )}
    </ConversationsFrame>
  );
}
