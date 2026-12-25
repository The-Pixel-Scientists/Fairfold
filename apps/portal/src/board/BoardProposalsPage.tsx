// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  listTrusteeProposals,
  trusteeProposalsQuerySchema,
} from '@pixel-scientists/governance/contracts';
import type { TrusteeProposalRow } from '@pixel-scientists/governance/contracts';
import { Link, useSearch } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { boardCrumb, BoardScreen, card, dayOf, Pages, ProposalTags } from './parts.tsx';
import { BOARD_PATH, BOARD_PROPOSALS_PATH, boardProposalPath } from './paths.ts';

const Cards = ({
  proposals,
  today,
}: {
  proposals: readonly TrusteeProposalRow[];
  today: string;
}) => (
  <ul role="list" className="flex flex-col gap-4">
    {proposals.map((proposal) => (
      <li key={proposal.id} className={card}>
        <h3 className="text-lg font-semibold">
          <Link
            to={boardProposalPath(proposal.id)}
            className={`${standaloneLink} [overflow-wrap:anywhere]`}
          >
            {proposal.title}
          </Link>
        </h3>
        <p className="text-body text-ink">
          {proposal.decision === null
            ? `${proposal.open ? 'Answer by' : 'Closed on'} ${dayOf(proposal.closesOn)}`
            : `Decided on ${dayOf(proposal.decision.decidedOn)}`}
        </p>
        <p className="flex flex-wrap items-center gap-2 text-body text-muted">
          <span>{proposal.board.name}</span>
          <ProposalTags proposal={proposal} today={today} />
        </p>
      </li>
    ))}
  </ul>
);

/** What the trustee's groups were asked to decide between meetings (ADR 0091). */
function Proposals() {
  const parsed = useSearch(trusteeProposalsQuerySchema);
  const { page } = parsed.success ? parsed.data : {};
  const read = useCallback(
    () => callApi(listTrusteeProposals, { query: page === undefined ? {} : { page } }),
    [page],
  );
  const { read: state, retry } = useRead(read);
  return (
    <ReadPage
      title="Decisions between meetings"
      breadcrumbs={[boardCrumb, { label: 'Decisions between meetings' }]}
      intro={<p>What your groups are asked to decide without waiting for the next meeting.</p>}
      read={state}
      retry={retry}
      missing={{
        text: 'You do not sit on any of our groups at the moment.',
        to: BOARD_PATH,
        link: 'Go to your board page',
      }}
    >
      {(list) => {
        const open = list.proposals.filter((proposal) => proposal.open);
        const closed = list.proposals.filter((proposal) => !proposal.open);
        return (
          <>
            {list.page === 1 && open.length === 0 && (
              <p className="text-body text-ink">Nothing is waiting for a decision.</p>
            )}
            {open.length > 0 && (
              <Block title="Open now">
                <Cards proposals={open} today={list.today} />
              </Block>
            )}
            {closed.length > 0 && (
              <Block title="Closed">
                <Cards proposals={closed} today={list.today} />
              </Block>
            )}
            <Pages path={BOARD_PROPOSALS_PATH} query={{ page }} list={list} what="decisions" />
          </>
        );
      }}
    </ReadPage>
  );
}

export default function BoardProposalsPage() {
  return (
    <BoardScreen>
      <Proposals />
    </BoardScreen>
  );
}
