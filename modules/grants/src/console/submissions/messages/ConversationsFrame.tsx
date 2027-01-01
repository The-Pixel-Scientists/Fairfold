// SPDX-License-Identifier: AGPL-3.0-or-later

import { cx, PageHeader, useCan, useRecordTitle, WhenLoaded } from '@pixel-scientists/ui';
import type { UseLoad } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import type { StaffConversationList } from '../../../contracts/index.ts';
import { GRANTS_PATH, grantPath } from '../../finance/paths.ts';
import { LinkButton } from '../../programme/Page.tsx';
import {
  conversationsPath,
  newConversationPath,
  submissionPath,
  submissionsPath,
} from '../paths.ts';
import { ReadPage } from '../ReadPage.tsx';
import { ConversationCards } from './ConversationCards.tsx';
import { recordWord } from './words.ts';

/** The way back to the record, by way of its own list. */
function trail(submissionId: string, list: StaffConversationList | null) {
  const record = list?.applicant || (list?.awarded === true ? 'Grant' : 'Submission');
  return list?.awarded === true
    ? [
        { label: 'Grants', to: GRANTS_PATH },
        { label: record, to: grantPath(submissionId) },
      ]
    : [
        { label: 'Submissions', to: submissionsPath() },
        { label: record, to: submissionPath(submissionId) },
      ];
}

/**
 * The conversations page: the list beside whatever is open. On a narrow
 * screen it is one or the other, and the breadcrumbs lead back to the list.
 */
export function ConversationsFrame({
  submissionId,
  loaded: { state, retry },
  open,
  children,
}: {
  submissionId: string;
  loaded: UseLoad<StaffConversationList>;
  /** Whether something other than the list is open. */
  open: 'nothing' | 'new' | 'conversation';
  children: (list: StaffConversationList) => ReactNode;
}) {
  const canWrite = useCan('grants.applications.message');
  const list = state.status === 'ready' ? state.value : null;
  useRecordTitle(list?.applicant || undefined);
  return (
    <ReadPage
      title="Conversations"
      {...(open === 'new'
        ? { permission: 'grants.applications.message' }
        : { what: 'submissions' })}
    >
      <PageHeader
        breadcrumbs={[
          ...trail(submissionId, list),
          open === 'nothing'
            ? { label: 'Conversations' }
            : { label: 'Conversations', to: conversationsPath(submissionId) },
          ...(open === 'nothing'
            ? []
            : [{ label: open === 'new' ? 'Start a conversation' : 'Conversation' }]),
        ]}
        title={open === 'new' ? 'Start a conversation' : 'Conversations'}
        {...(open !== 'new' && {
          description: `Every email and portal message about this ${list === null ? 'application' : recordWord(list)}.`,
        })}
      />
      <WhenLoaded state={state} label="Loading the conversations" retry={retry}>
        {(value) => (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
            <div className={cx('flex flex-col gap-3', open !== 'nothing' && 'max-lg:hidden')}>
              {open !== 'new' && canWrite && (
                <LinkButton to={newConversationPath(submissionId)} variant="primary">
                  Start a conversation
                </LinkButton>
              )}
              <ConversationCards submissionId={submissionId} list={value} />
            </div>
            <div
              className={cx(
                'min-w-0',
                // With none to list, what stands beside the list says so.
                open === 'nothing' && value.conversations.length > 0 && 'max-lg:hidden',
              )}
            >
              {children(value)}
            </div>
          </div>
        )}
      </WhenLoaded>
    </ReadPage>
  );
}
