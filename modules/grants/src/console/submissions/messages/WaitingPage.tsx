// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every conversation somebody on the team should open, across all the
// submissions and grants: `/messages-waiting`. It says whose each is and
// how long it has waited. What was written shows once the conversation is
// opened, which is recorded.

import {
  Checkbox,
  EmptyState,
  Link,
  PageHeader,
  Tag,
  useLoad,
  useNavigate,
  useSearch,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { waitingConversationQuerySchema } from '../../../contracts/index.ts';
import type {
  WaitingConversation,
  WaitingConversationList,
  WaitingConversationQuery,
} from '../../../contracts/index.ts';
import { formatMoment } from '../../programme/format.ts';
import { conversationPath, MESSAGES_WAITING_PATH } from '../paths.ts';
import { ReadPage } from '../ReadPage.tsx';
import { loadWaiting } from './loaders.ts';
import { personName } from './words.ts';

const TITLE = 'Messages waiting';

const EVERYTHING: WaitingConversationQuery = {};

const waitingSearch = (query: WaitingConversationQuery): string => {
  const search = new URLSearchParams(query).toString();
  return search === '' ? '' : `?${search}`;
};

const loadFor = (search: string) => {
  const query = waitingConversationQuerySchema.safeParse(
    Object.fromEntries(new URLSearchParams(search)),
  );
  return loadWaiting(query.success ? query.data : EVERYTHING);
};

const howMany = ({ counts }: WaitingConversationList, mine: boolean): string => {
  const { all } = counts;
  if (mine) return `${String(counts.mine)} of the ${String(all)} waiting, the longest first`;
  return `${String(all)} ${all === 1 ? 'conversation' : 'conversations'}, the longest waiting first`;
};

function Card({ conversation }: { conversation: WaitingConversation }) {
  const { applicant, heldCount, officer, programme, unreadCount } = conversation;
  return (
    <Link
      to={conversationPath(conversation.submissionId, conversation.id)}
      className="flex flex-col gap-1 rounded-lg border border-divider bg-surface px-4 py-3 text-body no-underline hover:border-accent"
    >
      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 font-semibold text-ink wrap-break-word">
          {applicant === '' ? programme : `${applicant}, ${programme}`}
        </span>
        <span className="flex flex-wrap gap-1">
          {unreadCount > 0 && <Tag tone="info">{`${String(unreadCount)} new`}</Tag>}
          {heldCount > 0 && <Tag tone="warning">{`${String(heldCount)} to check`}</Tag>}
        </span>
      </span>
      <span className="text-ink wrap-break-word">
        {conversation.subject}
        {conversation.with !== null && (
          <span className="text-muted">{` (${personName(conversation.with.name)} only)`}</span>
        )}
      </span>
      <span className="text-sm text-muted">
        Waiting since {formatMoment(conversation.waitingSince)}
        {' · '}
        {officer === null
          ? 'Nobody looks after it yet'
          : `Looked after by ${officer.name ?? 'an unnamed member'}`}
      </span>
    </Link>
  );
}

function Pager({
  query,
  list,
}: {
  query: WaitingConversationQuery;
  list: WaitingConversationList;
}) {
  const { page, pages } = list;
  if (pages <= 1) return null;
  const to = (next: number) =>
    `${MESSAGES_WAITING_PATH}${waitingSearch({
      ...(query.officer === undefined ? {} : { officer: query.officer }),
      ...(next === 1 ? {} : { page: String(next) }),
    })}`;
  return (
    <nav
      aria-label="Pages of conversations"
      className="flex flex-wrap items-center gap-4 text-body"
    >
      {page > 1 && <Link to={to(page - 1)}>Previous page</Link>}
      <span className="text-muted">
        Page {String(page)} of {String(pages)}
      </span>
      {page < pages && <Link to={to(page + 1)}>Next page</Link>}
    </nav>
  );
}

function Results({
  query,
  list,
}: {
  query: WaitingConversationQuery;
  list: WaitingConversationList;
}) {
  const mine = query.officer === 'me';
  if (list.conversations.length === 0) {
    return mine && list.counts.all > 0 ? (
      <EmptyState title="Nothing is waiting on yours" headingLevel="h2">
        <p>
          {list.counts.all === 1
            ? 'One conversation is waiting on somebody else’s. '
            : `${String(list.counts.all)} conversations are waiting on somebody else’s. `}
          Clear <strong>Only mine</strong> to see them.
        </p>
      </EmptyState>
    ) : (
      <EmptyState title="Nothing is waiting" headingLevel="h2">
        <p>When an applicant or grantee writes to you, the conversation shows here.</p>
      </EmptyState>
    );
  }
  return (
    <>
      <p className="text-body text-muted">{howMany(list, mine)}</p>
      <ul aria-label="Conversations, longest waiting first" className="flex flex-col gap-2">
        {list.conversations.map((conversation) => (
          <li key={conversation.id}>
            <Card conversation={conversation} />
          </li>
        ))}
      </ul>
      <Pager query={query} list={list} />
    </>
  );
}

function Waiting() {
  const search = useSearch(waitingConversationQuerySchema);
  const query = search.success ? search.data : EVERYTHING;
  // Keyed by the address's own text, so the list reloads when the filter changes and not otherwise.
  const { state, retry } = useLoad(loadFor, waitingSearch(query));
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        title={TITLE}
        description="New messages from applicants and grantees that nobody on your team has opened, and emails to check before they join a conversation."
      />
      <div className="flex min-h-control items-center">
        <Checkbox
          label="Only mine"
          checked={query.officer === 'me'}
          onCheckedChange={(checked) => {
            navigate(`${MESSAGES_WAITING_PATH}${waitingSearch(checked ? { officer: 'me' } : {})}`);
          }}
        />
      </div>
      <WhenLoaded state={state} label="Loading the messages waiting" retry={retry}>
        {(list) => (
          <div className="flex flex-col gap-4">
            <Results query={query} list={list} />
          </div>
        )}
      </WhenLoaded>
    </>
  );
}

/** The conversations waiting across every submission and grant. */
export default function WaitingPage() {
  return (
    <ReadPage title={TITLE} what="submissions">
      <Waiting />
    </ReadPage>
  );
}
