// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, DataTable, Link, Tag, useNavigate } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { ProposalList, ProposalRow } from '../contracts/index.ts';
import { Section } from './Page.tsx';
import { proposalPath } from './paths.ts';
import { ProposalDialog } from './ProposalDialog.tsx';
import { formatDay } from './words.ts';

/** Where a proposal has got to: still open, waiting for its outcome, or settled. */
export function ProposalTag({
  proposal,
  today,
}: {
  proposal: Pick<ProposalRow, 'status' | 'closesOn' | 'decision'>;
  today: string;
}) {
  if (proposal.decision !== null) return <Tag tone="info">{proposal.decision.outcome}</Tag>;
  if (proposal.status === 'withdrawn') return <Tag tone="neutral">Withdrawn</Tag>;
  return proposal.closesOn < today ? (
    <Tag tone="warning">Record the outcome</Tag>
  ) : (
    <Tag tone="success">Open for answers</Tag>
  );
}

const columns = (today: string): readonly Column<ProposalRow>[] => [
  {
    key: 'title',
    header: 'What they are asked',
    rowHeader: true,
    cell: (row) => <Link to={proposalPath(row.id)}>{row.title}</Link>,
  },
  { key: 'closes', header: 'Answer by', cell: (row) => formatDay(row.closesOn) },
  {
    key: 'answered',
    header: 'Answered',
    cell: (row) => `${String(row.answered)} of ${String(row.asked)}`,
  },
  {
    key: 'state',
    header: 'State',
    cell: (row) => <ProposalTag proposal={row} today={today} />,
  },
];

/** What the group has been asked to decide without a meeting, and a way to ask it (ADR 0091). */
export function ProposalsSection({
  boardId,
  list,
  canChange,
}: {
  boardId: string;
  list: ProposalList;
  canChange: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const navigate = useNavigate();
  return (
    <Section
      title="Decisions between meetings"
      action={
        canChange && (
          <Button
            onClick={() => {
              setAsking(true);
            }}
          >
            Ask the group to decide
          </Button>
        )
      }
    >
      {list.proposals.length === 0 ? (
        <p className="text-body text-muted">
          {canChange
            ? 'Ask the group to decide something that cannot wait for its next meeting. Members answer in the portal.'
            : 'The group has not been asked to decide anything between its meetings.'}
        </p>
      ) : (
        <DataTable
          caption="What this group has been asked to decide between meetings"
          captionHidden
          columns={columns(list.today)}
          rows={list.proposals}
          rowKey={(row) => row.id}
        />
      )}
      {asking && (
        <ProposalDialog
          boardId={boardId}
          onClose={() => {
            setAsking(false);
          }}
          onSaved={(saved) => {
            navigate(proposalPath(saved.id));
          }}
        />
      )}
    </Section>
  );
}
