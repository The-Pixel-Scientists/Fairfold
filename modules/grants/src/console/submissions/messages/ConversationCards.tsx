// SPDX-License-Identifier: AGPL-3.0-or-later

import { cx, Link, Tag } from '@pixel-scientists/ui';

import type { StaffConversationList } from '../../../contracts/index.ts';
import { formatMoment } from '../../programme/format.ts';
import { conversationPath } from '../paths.ts';
import { withWords } from './words.ts';

/** The conversations on a submission, newest first, each a link. The open one is marked. */
export function ConversationCards({
  submissionId,
  list,
}: {
  submissionId: string;
  list: StaffConversationList;
}) {
  if (list.conversations.length === 0) return null;
  return (
    <ul aria-label="Conversations, newest first" className="flex flex-col gap-2">
      {list.conversations.map((conversation) => (
        <li key={conversation.id}>
          <Link
            to={conversationPath(submissionId, conversation.id)}
            className={cx(
              'flex flex-col gap-1 rounded-lg border border-divider bg-surface px-4 py-3 text-body no-underline hover:border-accent',
              'aria-[current=page]:border-accent aria-[current=page]:shadow-[inset_0.25rem_0_0_0_var(--color-accent)]',
            )}
          >
            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 font-semibold text-ink wrap-break-word">
                {conversation.subject}
              </span>
              <span className="flex flex-wrap gap-1">
                {conversation.unreadCount > 0 && (
                  <Tag tone="info">{`${String(conversation.unreadCount)} new`}</Tag>
                )}
                {conversation.heldCount > 0 && (
                  <Tag tone="warning">{`${String(conversation.heldCount)} to check`}</Tag>
                )}
              </span>
            </span>
            <span className="text-sm text-muted">
              {withWords(conversation, list)}
              {' · '}
              {formatMoment(conversation.lastMessageAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
