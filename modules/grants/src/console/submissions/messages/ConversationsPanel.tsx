// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, LoadingState, Panel, useCan, useLoad } from '@pixel-scientists/ui';

import { LinkButton } from '../../programme/Page.tsx';
import { conversationsPath, newConversationPath } from '../paths.ts';
import { ConversationCards } from './ConversationCards.tsx';
import { loadConversations } from './loaders.ts';

/** How many conversations a panel lists before it sends the reader to the page with them all. */
const SHOWN = 3;

/** The newest conversations on a submission or grant, each opening on the conversations page. */
export function ConversationsPanel({ submissionId }: { submissionId: string }) {
  const canWrite = useCan('grants.applications.message');
  const { state, retry } = useLoad(loadConversations, submissionId);
  return (
    <Panel
      title="Conversations"
      actions={
        canWrite && (
          <LinkButton to={newConversationPath(submissionId)}>Start a conversation</LinkButton>
        )
      }
    >
      {state.status === 'loading' && <LoadingState label="Loading conversations" />}
      {state.status === 'failed' && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-body text-danger">{state.message}</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      )}
      {state.status === 'ready' &&
        (state.value.conversations.length === 0 ? (
          <p className="text-body text-muted">
            Nobody has written yet. Emails you send from here, and the answers to them, are all
            kept.
          </p>
        ) : (
          <>
            <ConversationCards
              submissionId={submissionId}
              list={{
                ...state.value,
                conversations: state.value.conversations.slice(0, SHOWN),
              }}
            />
            {state.value.conversations.length > SHOWN && (
              <div>
                <LinkButton to={conversationsPath(submissionId)}>
                  {`See all ${String(state.value.conversations.length)} conversations`}
                </LinkButton>
              </div>
            )}
          </>
        ))}
    </Panel>
  );
}
