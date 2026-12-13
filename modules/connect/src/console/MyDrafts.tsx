// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Drafts a member's agents wrote for them (issue #127): a note, an email
// or a summary that waits for this member alone. The member reads it,
// copies what they want, and marks it used or discards it. A draft does
// nothing by itself, so neither needs a second sign-in.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Notice,
  Panel,
  Tag,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { discardMyAgentDraft, markMyAgentDraftUsed } from '../contracts/index.ts';
import type { AgentDraft, MyDrafts as MyDraftsData } from '../contracts/index.ts';
import { loadMyDrafts } from './loaders.ts';
import { useChanges } from './parts.tsx';
import { draftWords, formatDay } from './words.ts';

const kinds: Readonly<Record<AgentDraft['kind'], string>> = {
  note: 'Note',
  email: 'Email',
  summary: 'Summary',
};

function Loaded({ data, reload }: { data: MyDraftsData; reload: () => void }) {
  const [reading, setReading] = useState<AgentDraft | null>(null);
  const [copied, setCopied] = useState(false);
  const close = () => {
    setReading(null);
    setCopied(false);
  };
  const { act, failure, dialog } = useChanges(reload, close);

  const settle = (draft: AgentDraft, how: 'use' | 'discard') =>
    act(
      () =>
        call(how === 'use' ? markMyAgentDraftUsed : discardMyAgentDraft, {
          params: { draftId: draft.id },
        }),
      close,
    );

  const columns: readonly Column<AgentDraft>[] = [
    {
      key: 'title',
      header: 'Draft',
      rowHeader: true,
      cell: (row) => <span className="whitespace-normal">{row.title}</span>,
    },
    { key: 'kind', header: 'Kind', cell: (row) => kinds[row.kind] },
    {
      key: 'agent',
      header: 'Written by',
      cell: (row) => <span className="whitespace-normal">{row.agent.name}</span>,
    },
    { key: 'written', header: 'Written', cell: (row) => formatDay(row.createdAt) },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => {
        const { label, tone } = draftWords(row.state);
        return <Tag tone={tone}>{label}</Tag>;
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (row) => (
        <Button
          aria-label={`Read ${row.title}`}
          onClick={() => {
            setReading(row);
          }}
        >
          Read
        </Button>
      ),
    },
  ];

  return (
    <>
      {failure !== null && (
        <Notice tone="danger" title="That did not work">
          <p>{failure}</p>
        </Notice>
      )}
      <DataTable
        caption="Drafts from your agents, one row for each draft, newest first"
        captionHidden
        columns={columns}
        rows={data.drafts}
        rowKey={(row) => row.id}
        empty={
          <EmptyState title="No drafts yet">
            <p>
              An agent you connect can draft a note, an email or a summary for you. Each draft waits
              here for you: nothing is sent or saved anywhere else until you do it yourself.
            </p>
          </EmptyState>
        }
      />
      <Dialog
        open={reading !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={reading?.title ?? 'Draft'}
        description={
          reading === null
            ? undefined
            : `${kinds[reading.kind]} written by ${reading.agent.name} on ${formatDay(reading.createdAt)}. ${draftWords(reading.state).label}.`
        }
        wide
        actions={
          reading === null ? null : (
            <>
              <Button
                onClick={() => {
                  void navigator.clipboard.writeText(reading.body).then(() => {
                    setCopied(true);
                  });
                }}
              >
                {copied ? 'Copied' : 'Copy text'}
              </Button>
              {reading.state === 'waiting' && (
                <>
                  <Button variant="danger" onClick={() => void settle(reading, 'discard')}>
                    Discard
                  </Button>
                  <Button
                    variant="primary"
                    data-autofocus
                    onClick={() => void settle(reading, 'use')}
                  >
                    Mark as used
                  </Button>
                </>
              )}
              {reading.state !== 'waiting' && (
                <Button variant="primary" data-autofocus onClick={close}>
                  Close
                </Button>
              )}
            </>
          )
        }
      >
        {reading !== null && (
          <div className="max-h-96 overflow-y-auto rounded border border-divider p-3 whitespace-pre-wrap">
            {reading.body}
          </div>
        )}
      </Dialog>
      {dialog}
    </>
  );
}

/** The drafts the signed-in member's agents wrote for them. */
export function MyDrafts() {
  const { state, retry } = useLoad(loadMyDrafts);
  return (
    <Panel title="Drafts from your agents">
      <WhenLoaded state={state} label="Loading drafts from your agents" retry={retry}>
        {(data) => <Loaded data={data} reload={retry} />}
      </WhenLoaded>
    </Panel>
  );
}
