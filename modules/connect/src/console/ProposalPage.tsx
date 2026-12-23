// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One change an agent proposed (ADR 0082): the agent's reason, each part of
// the record as it was and as it would become, and the choice. The server
// checks everything again when it is made, and refuses it if the record has
// moved on, in which case this page shows how it stands now. The agent's
// words are shown as words: nothing in them is a link or a command.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  ErrorSummary,
  FormField,
  Link,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  Textarea,
  useLoad,
  useParams,
  useRecordTitle,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, SummaryItem } from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { decideProposal, MAX_PROPOSAL_NOTE, withdrawProposal } from '../contracts/index.ts';
import type {
  ProposalDecisionInput,
  ProposalDetail,
  ProposalRow,
  ProposalState,
} from '../contracts/index.ts';
import { loadProposal } from './loaders.ts';
import { INTEGRATIONS_PATH, PROPOSALS_PATH } from './paths.ts';
import { ActionDialog } from './parts.tsx';
import { Gate } from './proposal-parts.tsx';
import { blockWords, formatMoment, formatTimeLeft, proposalWords } from './words.ts';

const TITLE = 'Proposed change';

const Words = ({ value, none }: { value: string | null; none: string }) =>
  value === null ? (
    <span className="text-muted">{none}</span>
  ) : (
    <span className="block min-w-40 max-w-lg wrap-break-word whitespace-pre-line">{value}</span>
  );

/** What the change would do, part by part, always with what was there before. */
function columnsFor({ rows, state }: ProposalDetail): readonly Column<ProposalRow>[] {
  const moved = rows?.some((row) => row.now !== null) ?? false;
  return [
    { key: 'part', header: 'Part', rowHeader: true, cell: (row) => row.label },
    {
      key: 'was',
      header: moved ? 'When it was proposed' : state === 'waiting' ? 'As it stands' : 'Before',
      cell: (row) => <Words value={row.was} none="Nothing" />,
    },
    ...(moved
      ? [
          {
            key: 'now',
            header: 'As it stands now',
            cell: (row: ProposalRow) =>
              row.now === null ? (
                <span className="text-muted">Has not changed</span>
              ) : (
                <Words value={row.now.value} none="Nothing" />
              ),
          },
        ]
      : []),
    {
      key: 'becomes',
      header: state === 'made' ? 'After' : state === 'waiting' ? 'Would become' : 'Proposed',
      cell: (row) => (
        <span className="font-medium">
          <Words value={row.becomes} none="Nothing: it would be cleared" />
        </span>
      ),
    },
  ];
}

const panelTitles: Readonly<Record<ProposalState, string>> = {
  waiting: 'What would change',
  made: 'What changed',
  declined: 'What was proposed',
  withdrawn: 'What was proposed',
  expired: 'What was proposed',
};

const settledTitles: Readonly<Record<Exclude<ProposalState, 'waiting'>, string>> = {
  made: 'The change was made',
  declined: 'The change was declined',
  withdrawn: 'The change was withdrawn',
  expired: 'Nobody decided in time',
};

function Decide({
  proposal,
  onSettled,
  reload,
}: {
  proposal: ProposalDetail;
  onSettled: (settled: ProposalDetail) => void;
  reload: () => void;
}) {
  const [note, setNote] = useState('');
  const [refused, setRefused] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const decision = useRef<ProposalDecisionInput['decision']>('make');
  const params = { proposalId: proposal.id };
  const canMake = proposal.blocked === null;
  const form = useSubmit(['note'], async () => {
    try {
      const written = note.trim();
      onSettled(
        await call(decideProposal, {
          params,
          body: { decision: decision.current, ...(written === '' ? {} : { note: written }) },
        }),
      );
    } catch (error) {
      setRefused(true);
      throw error;
    }
  });
  return (
    <Panel title="Your decision">
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {refused && form.errors.length > 0 && (
          <div>
            <Button onClick={reload}>Show the record as it is now</Button>
          </div>
        )}
        {canMake && (
          <p className="text-body text-ink">
            If you make it, the record changes at once, in your name, as if you had typed it
            yourself.
          </p>
        )}
        {proposal.canDecline && (
          <FormField
            id="note"
            label="Note (optional)"
            hint="Kept with this change for your colleagues. The agent does not see it."
            error={form.errorFor('note')}
          >
            <Textarea
              rows={3}
              maxLength={MAX_PROPOSAL_NOTE}
              value={note}
              onChange={(event) => {
                setNote(event.currentTarget.value);
              }}
            />
          </FormField>
        )}
        <div className="flex flex-wrap gap-2">
          {canMake && (
            <Button
              type="submit"
              variant="primary"
              onClick={() => {
                decision.current = 'make';
              }}
              aria-disabled={form.pending || undefined}
            >
              Make this change
            </Button>
          )}
          {proposal.canDecline && (
            <Button
              type="submit"
              onClick={() => {
                decision.current = 'decline';
              }}
              aria-disabled={form.pending || undefined}
            >
              Decline it
            </Button>
          )}
          {proposal.canWithdraw && (
            <Button
              onClick={() => {
                setWithdrawing(true);
              }}
            >
              Withdraw it
            </Button>
          )}
        </div>
      </form>
      <ActionDialog
        open={withdrawing}
        onClose={() => {
          setWithdrawing(false);
        }}
        title="Withdraw this change?"
        description="Your agent proposed it for you. Nobody can make it once it is withdrawn, though the agent can propose it again."
        submit="Withdraw it"
        fields={[]}
        action={async () => {
          const settled = await call(withdrawProposal, { params });
          setWithdrawing(false);
          onSettled(settled);
        }}
      />
    </Panel>
  );
}

function Detail({ first, reload }: { first: ProposalDetail; reload: () => void }) {
  const zone = useTenantTimeZone();
  const [proposal, setProposal] = useState(first);
  const outcome = useRef<HTMLDivElement>(null);
  const settledHere = proposal !== first;
  useRecordTitle(proposal.label);
  // The buttons have gone, so the reader is taken to what happened.
  useEffect(() => {
    if (settledHere) outcome.current?.focus();
  }, [settledHere]);

  const { state, settledBy, blocked, rows, path } = proposal;
  const when = formatMoment(proposal.settledAt ?? proposal.expiresAt, zone);
  const facts: SummaryItem[] = [
    {
      term: 'Status',
      value: <Tag tone={proposalWords[state].tone}>{proposalWords[state].label}</Tag>,
    },
    {
      term: 'Record',
      value: path === null ? proposal.label : <Link to={path}>{proposal.label}</Link>,
    },
    {
      term: 'Proposed by',
      value: `${proposal.agent.name}, for ${proposal.mine ? 'you' : (proposal.member.name ?? 'a former member')}`,
    },
    { term: 'Proposed', value: formatMoment(proposal.createdAt, zone) },
    ...(state === 'waiting'
      ? [
          {
            term: 'Runs out',
            value: `${formatMoment(proposal.expiresAt, zone)} (${formatTimeLeft(proposal.expiresAt).toLowerCase()} left)`,
          },
        ]
      : []),
    ...(proposal.note === null ? [] : [{ term: 'Note', value: proposal.note }]),
  ];
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Integrations', to: INTEGRATIONS_PATH },
          { label: 'Changes agents have proposed', to: PROPOSALS_PATH },
          { label: proposal.label },
        ]}
        title={proposal.label}
        description={proposal.title}
      />
      {state !== 'waiting' && (
        <div ref={outcome} tabIndex={-1} className="focus:outline-none">
          <Notice tone={state === 'made' ? 'success' : 'info'} title={settledTitles[state]}>
            <p>
              {state === 'expired'
                ? `It ran out on ${when}. An agent can propose it again.`
                : `${settledBy === null ? 'It was settled' : `By ${settledBy.name ?? 'a former member'}`} on ${when}.${
                    state === 'made'
                      ? ' It is in the history of the record too.'
                      : ' The record was not changed.'
                  }`}
            </p>
          </Notice>
        </div>
      )}
      {blocked !== null && blocked !== 'settled' && (
        <Notice tone="warning" title={blockWords[blocked].title}>
          <p>{blockWords[blocked].body}</p>
        </Notice>
      )}
      {rows !== null && (
        <Panel title={panelTitles[state]}>
          <DataTable
            caption={`Each part of ${proposal.label}, before and after`}
            captionHidden
            columns={columnsFor(proposal)}
            rows={rows}
            rowKey={(row) => row.field}
          />
        </Panel>
      )}
      <Panel title="Why, in the agent's words">
        <p className="max-w-prose wrap-break-word whitespace-pre-line text-ink">
          {proposal.reason}
        </p>
        {state === 'waiting' && (
          <p className="mt-3 text-sm text-muted">
            An agent can be wrong, or repeat something it was told in a letter or a form. Check it
            against the record before you decide.
          </p>
        )}
      </Panel>
      {(proposal.canDecline || proposal.canWithdraw || blocked === null) && (
        <Decide proposal={proposal} onSettled={setProposal} reload={reload} />
      )}
      <Panel title="About this change">
        <SummaryList items={facts} />
      </Panel>
    </>
  );
}

function Loaded({ proposalId }: { proposalId: string }) {
  const { state, retry } = useLoad(loadProposal, proposalId);
  return (
    <WhenLoaded state={state} label="Loading the proposed change" retry={retry}>
      {(proposal) => <Detail first={proposal} reload={retry} />}
    </WhenLoaded>
  );
}

export default function ProposalPage() {
  const proposalId = useParams()['proposalId'] ?? '';
  return (
    <Gate permission="connect.proposals.decide" title={TITLE}>
      <Loaded key={proposalId} proposalId={proposalId} />
    </Gate>
  );
}
