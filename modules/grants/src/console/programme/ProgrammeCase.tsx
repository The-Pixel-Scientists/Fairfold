// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's case on its page (#208): the figures and where approval
// stands at the top, with the next thing to do, then the case in its own
// words. Approving, rejecting and withdrawing happen here or in the
// approvals inbox; either way the case reads the same.

import { formatMoney } from '@pixel-scientists/domain/platform';
import { rejectionReasons } from '@pixel-scientists/domain/workflow';
import {
  asProblem,
  Button,
  EmptyState,
  FormField,
  Panel,
  rejectionReasonLabels,
  Select,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useWording,
  WhenLoaded,
  useBaseCurrency,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { CaseStatus, ProgrammeCase } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { useStepUp } from '../decisions/useStepUp.tsx';
import { actOnCase, loadProgrammeCase, rejectCase } from './loaders.ts';
import { LinkButton, None, Section } from './Page.tsx';
import { programmeCasePath } from './paths.ts';

type RejectionReason = (typeof rejectionReasons)[number];

export const caseStatusWords: Record<CaseStatus, { label: string; tone: TagTone }> = {
  none: { label: 'Not written', tone: 'neutral' },
  draft: { label: 'Draft', tone: 'info' },
  waiting: { label: 'Waiting for approval', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Sent back', tone: 'danger' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

/** What the funder calls a case and each kind of programme activity. */
export function useCaseWords() {
  const word = useWording();
  return {
    title: word('programme.case'),
    activity: (activity: ProgrammeCase['activity']) => word(`programme_activity.${activity}`),
  };
}

const reasonOptions = rejectionReasons.map((code) => ({
  value: code,
  label: rejectionReasonLabels[code],
}));

/** The words of a case, a paragraph each, or a note that there are none yet. */
function Words({ text }: { text: string }) {
  return text === '' ? (
    <span className="text-muted">Not written yet.</span>
  ) : (
    <span className="whitespace-pre-line">{text}</span>
  );
}

/** What comes next for the reader, as one sentence. */
function nextStep(found: ProgrammeCase, canApprove: boolean): string {
  switch (found.status) {
    case 'draft':
      return found.complete
        ? 'Ready to put forward for approval.'
        : 'Say what need it meets, how it fits your strategy and what it should achieve, and set a budget, then put it forward.';
    case 'waiting':
      if (found.approval?.canDecide === true) return 'Waiting for your approval.';
      return canApprove && found.requestedBy !== null
        ? `${found.requestedBy.name ?? 'Someone'} put it forward, so someone else approves it.`
        : 'Waiting for someone who can approve cases.';
    case 'approved':
      return 'Approved. Changing it sends it back to draft, to be approved again.';
    case 'rejected':
      return 'Sent back. Change it, then put it forward again.';
    case 'withdrawn':
      return 'Withdrawn. Change it or put it forward again.';
    case 'none':
      return '';
  }
}

function CaseBody({
  programmeId,
  found,
  onChange,
}: {
  programmeId: string;
  found: ProgrammeCase;
  onChange: (next: ProgrammeCase) => void;
}) {
  const tenantDay = useTenantDay();
  const words = useCaseWords();
  const canManage = useCan('grants.programmes.manage');
  const canApprove = useCan('grants.programmes.approve');
  const stepUp = useStepUp();
  const [reason, setReason] = useState<RejectionReason | ''>('');
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');

  async function run(action: () => Promise<ProgrammeCase>, done: string) {
    setNotice('');
    setProblem('');
    try {
      const next = await stepUp.run(action);
      if (next === null) return;
      onChange(next);
      setNotice(done);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  const status = caseStatusWords[found.status];
  const decidable = canApprove && found.status === 'waiting' && found.approval?.canDecide === true;
  const board = found.boardDecision;
  const currency = useBaseCurrency();

  return (
    <div className="flex flex-col gap-4">
      <Stats
        label={`${words.title} figures`}
        items={[
          {
            label: 'Budget',
            value:
              found.budgetMinor === null ? (
                <None />
              ) : (
                formatMoney({ amountMinor: found.budgetMinor, currency })
              ),
            detail: words.activity(found.activity),
          },
          {
            label: 'Approval',
            value: <Tag tone={status.tone}>{status.label}</Tag>,
            detail:
              found.approval !== null && found.status === 'waiting'
                ? `${String(found.approval.approvals)} of ${String(found.approval.requiredApprovals)} approvals`
                : undefined,
          },
          {
            label: 'Sponsor',
            value: <span className="text-lg">{found.sponsor?.name ?? <None />}</span>,
          },
          {
            label: 'Budget holder',
            value: <span className="text-lg">{found.budgetHolder?.name ?? <None />}</span>,
          },
        ]}
      />
      <Panel>
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink">{nextStep(found, canApprove)}</p>
          <div className="flex flex-wrap gap-2">
            {canManage &&
              (found.status === 'draft' ||
                found.status === 'rejected' ||
                found.status === 'withdrawn') && (
                <Button
                  variant="primary"
                  aria-disabled={!found.complete || undefined}
                  onClick={() => {
                    if (!found.complete) return;
                    void run(
                      () => actOnCase(programmeId, 'submit'),
                      'Put forward. It now waits for approval.',
                    );
                  }}
                >
                  Put forward for approval
                </Button>
              )}
            {decidable && (
              <Button
                variant="primary"
                onClick={() => {
                  void run(() => actOnCase(programmeId, 'approve'), 'Your approval is recorded.');
                }}
              >
                Approve the case
              </Button>
            )}
            {canManage && found.status === 'waiting' && found.mine && (
              <Button
                variant="quiet"
                onClick={() => {
                  void run(
                    () => actOnCase(programmeId, 'withdraw'),
                    'Withdrawn. You can change it now.',
                  );
                }}
              >
                Withdraw it
              </Button>
            )}
          </div>
          {decidable && (
            <div className="flex flex-wrap items-end gap-2">
              <FormField id="reject-case" label="Or send it back, with a reason">
                <Select
                  value={reason}
                  onChange={(event) => {
                    const code = rejectionReasons.find((c) => c === event.currentTarget.value);
                    setReason(code ?? '');
                  }}
                >
                  <option value="">Choose a reason</option>
                  {reasonOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </FormField>
              <Button
                aria-disabled={reason === '' || undefined}
                onClick={() => {
                  if (reason === '') return;
                  void run(() => rejectCase(programmeId, reason), 'Sent back with your reason.');
                }}
              >
                Send it back
              </Button>
            </div>
          )}
          <p role="status" className="text-body text-ink empty:hidden">
            {notice}
          </p>
          {problem !== '' && (
            <p role="alert" className="text-body text-danger">
              {problem}
            </p>
          )}
        </div>
      </Panel>
      <SummaryList
        items={[
          { term: 'Need', value: <Words text={found.need} /> },
          { term: 'Fit with our strategy', value: <Words text={found.strategicFit} /> },
          { term: 'Outcomes', value: <Words text={found.outcomes} /> },
          { term: 'How we will know', value: <Words text={found.indicators} /> },
          { term: 'Risks', value: <Words text={found.risks} /> },
          {
            term: 'Board decision',
            value:
              board === null ? (
                <span className="text-muted">None named.</span>
              ) : (
                `${board.title}: ${board.outcome} by ${board.board} on ${formatDate(board.decidedOn)}`
              ),
          },
        ]}
      />
      {found.updatedAt !== null && (
        <p className="text-sm text-muted">
          Last changed on {formatDate(tenantDay(found.updatedAt))}
          {found.updatedBy?.name ? ` by ${found.updatedBy.name}` : ''}.
        </p>
      )}
      {stepUp.dialog}
    </div>
  );
}

/** The case section of a programme's page. */
export function ProgrammeCaseSection({ programmeId }: { programmeId: string }) {
  const words = useCaseWords();
  const canManage = useCan('grants.programmes.manage');
  const { state, retry } = useLoad(loadProgrammeCase, programmeId);
  const [changed, setChanged] = useState<ProgrammeCase | null>(null);
  const found = changed ?? (state.status === 'ready' ? state.value : null);
  const editable = found !== null && found.status !== 'waiting' && found.status !== 'none';

  return (
    <Section
      title={words.title}
      action={
        canManage &&
        editable && <LinkButton to={programmeCasePath(programmeId)}>Edit the case</LinkButton>
      }
    >
      <WhenLoaded state={state} label={`Loading the ${words.title.toLowerCase()}`} retry={retry}>
        {() =>
          found === null || found.status === 'none' ? (
            <EmptyState
              title="No case written yet"
              headingLevel="h3"
              action={
                canManage && (
                  <LinkButton to={programmeCasePath(programmeId)} variant="primary">
                    Write the case
                  </LinkButton>
                )
              }
            >
              <p>
                Set out the need, how the programme fits your strategy, the outcomes it seeks and
                how you will measure them, its risks, its sponsor, budget holder and budget, then
                put it forward for approval before any round opens.
              </p>
            </EmptyState>
          ) : (
            <CaseBody programmeId={programmeId} found={found} onChange={setChanged} />
          )
        }
      </WhenLoaded>
    </Section>
  );
}
