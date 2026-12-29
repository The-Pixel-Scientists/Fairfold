// SPDX-License-Identifier: AGPL-3.0-or-later

import { useLoad } from '@pixel-scientists/ui';

import { useParam } from '../../programme/Page.tsx';
import { ConversationsFrame } from './ConversationsFrame.tsx';
import { loadConversations } from './loaders.ts';

/** Every conversation on a submission or grant. None is open: opening one is recorded as a read. */
export default function ConversationsPage() {
  const submissionId = useParam('submissionId');
  const loaded = useLoad(loadConversations, submissionId);
  return (
    <ConversationsFrame submissionId={submissionId} loaded={loaded} open="nothing">
      {(list) => (
        <p className="rounded-lg border border-dashed border-divider p-gutter text-body text-muted">
          {list.conversations.length === 0
            ? 'Nobody has written yet. Emails you send from here, and the answers to them, are all kept.'
            : 'Choose a conversation to read it.'}
        </p>
      )}
    </ConversationsFrame>
  );
}
