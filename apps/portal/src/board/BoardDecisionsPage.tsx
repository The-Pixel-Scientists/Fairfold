// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  listTrusteeDecisions,
  trusteeDecisionsQuerySchema,
} from '@pixel-scientists/governance/contracts';
import { Link, useSearch } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { standaloneLink } from '../links.ts';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import {
  boardCrumb,
  BoardScreen,
  DecisionCard,
  Pages,
  PickFilter,
  plural,
  SearchBox,
} from './parts.tsx';
import { BOARD_DECISIONS_PATH, BOARD_PATH } from './paths.ts';

/** What the trustee's groups have decided, the latest first (#394). */
function Decisions() {
  const parsed = useSearch(trusteeDecisionsQuerySchema);
  const { board, search, page } = parsed.success ? parsed.data : {};
  const read = useCallback(
    () =>
      callApi(listTrusteeDecisions, {
        query: {
          ...(board === undefined ? {} : { board }),
          ...(search === undefined ? {} : { search }),
          ...(page === undefined ? {} : { page }),
        },
      }),
    [board, search, page],
  );
  const { read: state, retry } = useRead(read);
  const query = { board, search, page };
  return (
    <ReadPage
      title="Decisions"
      breadcrumbs={[boardCrumb, { label: 'Decisions' }]}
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
            <SearchBox path={BOARD_DECISIONS_PATH} query={query} label="Search decisions" />
            {list.boards.length > 1 && (
              <PickFilter
                path={BOARD_DECISIONS_PATH}
                query={query}
                name="board"
                label="Group"
                all="Every group"
                options={list.boards.map(({ id, name }) => [id, name] as const)}
              />
            )}
          </div>
          {list.decisions.length === 0 ? (
            <p className="text-body text-ink">
              No decisions match.{' '}
              <Link to={BOARD_DECISIONS_PATH} className={standaloneLink}>
                Show every decision
              </Link>
            </p>
          ) : (
            <section aria-label="Decisions" className="flex flex-col gap-4">
              <h2 className="text-body font-normal text-muted">{plural(list.total, 'decision')}</h2>
              <ul role="list" className="flex flex-col gap-4">
                {list.decisions.map((decision) => (
                  <DecisionCard key={decision.id} decision={decision} linked />
                ))}
              </ul>
            </section>
          )}
          <Pages path={BOARD_DECISIONS_PATH} query={query} list={list} what="decisions" />
        </>
      )}
    </ReadPage>
  );
}

export default function BoardDecisionsPage() {
  return (
    <BoardScreen>
      <Decisions />
    </BoardScreen>
  );
}
