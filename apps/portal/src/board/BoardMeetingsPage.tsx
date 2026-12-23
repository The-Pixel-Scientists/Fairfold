// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  listTrusteeMeetings,
  trusteeMeetingsQuerySchema,
} from '@pixel-scientists/governance/contracts';
import { Link, useSearch } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { standaloneLink } from '../links.ts';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { boardCrumb, BoardScreen, MeetingCard, Pages, PickFilter, plural } from './parts.tsx';
import { BOARD_MEETINGS_PATH, BOARD_PATH } from './paths.ts';

/** Every meeting of the trustee's groups, the latest first (#394). */
function Meetings() {
  const search = useSearch(trusteeMeetingsQuerySchema);
  const { board, when, page } = search.success ? search.data : {};
  const read = useCallback(
    () =>
      callApi(listTrusteeMeetings, {
        query: {
          ...(board === undefined ? {} : { board }),
          ...(when === undefined ? {} : { when }),
          ...(page === undefined ? {} : { page }),
        },
      }),
    [board, when, page],
  );
  const { read: state, retry } = useRead(read);
  const query = { board, when, page };
  return (
    <ReadPage
      title="Meetings"
      breadcrumbs={[boardCrumb, { label: 'Meetings' }]}
      read={state}
      retry={retry}
      missing={{
        text: 'You do not sit on any of our groups at the moment.',
        to: BOARD_PATH,
        link: 'Go to your board page',
      }}
    >
      {(list) => (
        <>
          <div className="flex flex-wrap items-end gap-4">
            <PickFilter
              path={BOARD_MEETINGS_PATH}
              query={query}
              name="when"
              label="Show"
              all="Every meeting"
              options={[
                ['planned', 'Still to come'],
                ['past', 'Already held'],
              ]}
            />
            {list.boards.length > 1 && (
              <PickFilter
                path={BOARD_MEETINGS_PATH}
                query={query}
                name="board"
                label="Group"
                all="Every group"
                options={list.boards.map(({ id, name }) => [id, name] as const)}
              />
            )}
          </div>
          {list.meetings.length === 0 ? (
            <p className="text-body text-ink">
              No meetings match.{' '}
              <Link to={BOARD_MEETINGS_PATH} className={standaloneLink}>
                Show every meeting
              </Link>
            </p>
          ) : (
            <section aria-label="Meetings" className="flex flex-col gap-4">
              <h2 className="text-body font-normal text-muted">{plural(list.total, 'meeting')}</h2>
              <ul role="list" className="flex flex-col gap-4">
                {list.meetings.map((meeting) => (
                  <MeetingCard key={meeting.id} meeting={meeting} />
                ))}
              </ul>
            </section>
          )}
          <Pages path={BOARD_MEETINGS_PATH} query={query} list={list} what="meetings" />
        </>
      )}
    </ReadPage>
  );
}

export default function BoardMeetingsPage() {
  return (
    <BoardScreen>
      <Meetings />
    </BoardScreen>
  );
}
