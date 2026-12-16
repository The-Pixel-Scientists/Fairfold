// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The flow on a submission's page: the moves its round's flow allows from
// where it is, each a button in the flow's own words, and any move waiting
// for sign-off, with what the signed-in member may do about it. A round with
// no flow lists every other stage.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { rejectionReasons } from '@pixel-scientists/domain/workflow';
import {
  Button,
  FormField,
  LoadingState,
  Panel,
  Select,
  Tag,
  rejectionReasonLabels,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  approveStageMove,
  completeStageMove,
  rejectStageMove,
  withdrawStageMove,
  type SubmissionFlow,
} from '../../contracts/index.ts';
import { useStepUp } from '../decisions/useStepUp.tsx';
import { formatMoment } from '../programme/format.ts';
import { moveToStage } from '../submissions/loaders.ts';
import { loadSubmissionFlow } from './loaders.ts';

type Reason = (typeof rejectionReasons)[number];

const settled = {
  approve: approveStageMove,
  withdraw: withdrawStageMove,
  complete: completeStageMove,
} as const;

function Moves({
  submissionId,
  flow: first,
  onMoved,
}: {
  submissionId: string;
  flow: SubmissionFlow;
  onMoved: () => void;
}) {
  const [flow, setFlow] = useState(first);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [reason, setReason] = useState<Reason | ''>('');
  const canMove = useCan('grants.applications.triage');
  const canSignOff = useCan('grants.stage_moves.approve');
  const stepUp = useStepUp();
  const waiting = flow.waiting;

  async function run(action: () => Promise<SubmissionFlow | null>, done: string, moved: boolean) {
    if (pending) return;
    setPending(true);
    setNotice('');
    setProblem('');
    try {
      const next = await action();
      if (next === null) return;
      setFlow(next);
      setNotice(done);
      if (moved && next.waiting === null) onMoved();
    } catch (error) {
      setProblem(
        error instanceof ProblemError
          ? (error.errors[0]?.message ?? error.detail)
          : 'Something went wrong. Try again.',
      );
    } finally {
      setPending(false);
    }
  }

  async function move(stageId: string, stageName: string) {
    await run(
      async () => {
        const result = await moveToStage(stageId, [submissionId]);
        if ((result.waiting ?? 0) === 0) {
          onMoved();
          return null;
        }
        return loadSubmissionFlow(submissionId);
      },
      `Asked for sign-off to move it to ${stageName}.`,
      false,
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {waiting !== null && (
        <div className="flex flex-col gap-2 rounded-md border border-warning bg-warning-soft p-3">
          <p className="flex flex-wrap items-center gap-2 text-body font-medium text-ink">
            {waiting.fromStage.name} to {waiting.toStage.name}
            <Tag tone={waiting.approval.status === 'approved' ? 'success' : 'warning'}>
              {waiting.approval.status === 'approved' ? 'Signed off' : 'Waiting for sign-off'}
            </Tag>
          </p>
          <p className="text-sm text-muted">
            {waiting.mine ? 'You asked' : `${waiting.requestedBy.name} asked`} on{' '}
            {formatMoment(waiting.requestedAt)}.{' '}
            {waiting.approval.status === 'pending' &&
              `${String(waiting.approval.approvals)} of ${String(waiting.approval.requiredApprovals)} sign-offs.`}
          </p>
          {canSignOff && waiting.approval.canDecide && (
            <div className="flex flex-col gap-2">
              <div>
                <Button
                  variant="primary"
                  aria-disabled={pending || undefined}
                  onClick={() => {
                    void run(
                      () =>
                        stepUp.run(() =>
                          call(settled.approve, {
                            params: { submissionId, moveId: waiting.id },
                          }),
                        ),
                      'Your sign-off is recorded.',
                      true,
                    );
                  }}
                >
                  Sign off the move
                </Button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <FormField label="Or turn it down, with a reason" className="min-w-40 flex-1">
                  <Select
                    value={reason}
                    onChange={(event) => {
                      setReason(
                        rejectionReasons.find((code) => code === event.currentTarget.value) ?? '',
                      );
                    }}
                  >
                    <option value="">Choose a reason</option>
                    {rejectionReasons.map((code) => (
                      <option key={code} value={code}>
                        {rejectionReasonLabels[code]}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <Button
                  aria-disabled={reason === '' || pending || undefined}
                  onClick={() => {
                    if (reason === '') return;
                    void run(
                      () =>
                        stepUp.run(() =>
                          call(rejectStageMove, {
                            params: { submissionId, moveId: waiting.id },
                            body: { reasonCode: reason },
                          }),
                        ),
                      'Move turned down. The application stays where it is.',
                      false,
                    );
                  }}
                >
                  Turn it down
                </Button>
              </div>
            </div>
          )}
          {!waiting.approval.canDecide && waiting.approval.status === 'pending' && (
            <p className="text-sm text-muted">
              {waiting.mine
                ? 'Someone else signs it off: you asked for it.'
                : 'It is waiting for whoever signs off moves.'}
            </p>
          )}
          {canMove && (
            <div className="flex flex-wrap gap-2">
              {waiting.approval.status === 'approved' && (
                <Button
                  variant="primary"
                  aria-disabled={pending || undefined}
                  onClick={() => {
                    void run(
                      () =>
                        call(settled.complete, { params: { submissionId, moveId: waiting.id } }),
                      `Moved to ${waiting.toStage.name}.`,
                      true,
                    );
                  }}
                >
                  Move it to {waiting.toStage.name}
                </Button>
              )}
              {waiting.mine && waiting.approval.status === 'pending' && (
                <Button
                  variant="quiet"
                  aria-disabled={pending || undefined}
                  onClick={() => {
                    void run(
                      () =>
                        call(settled.withdraw, { params: { submissionId, moveId: waiting.id } }),
                      'Move withdrawn.',
                      false,
                    );
                  }}
                >
                  Withdraw the request
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {waiting === null && canMove && (
        <>
          {flow.next.length === 0 ? (
            <p className="text-body text-muted">The round’s flow has no move from here.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {flow.next.map((next) => (
                <li key={next.stage.id}>
                  <Button
                    className="w-full justify-between"
                    aria-disabled={pending || undefined}
                    onClick={() => {
                      void move(next.stage.id, next.stage.name);
                    }}
                  >
                    <span>{next.label}</span>
                    {next.signOff && (
                      <span className="text-xs font-normal text-warning">Needs sign-off</span>
                    )}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <p role="status" className="text-body text-ink empty:hidden">
        {notice}
      </p>
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      {stepUp.dialog}
    </div>
  );
}

export interface FlowPanelProps {
  readonly submissionId: string;
  /** Reads the page again once the application has moved. */
  readonly onMoved: () => void;
}

export function FlowPanel({ submissionId, onMoved }: FlowPanelProps) {
  const { state, retry } = useLoad(loadSubmissionFlow, submissionId);
  return (
    <Panel title="Next step">
      {state.status === 'loading' && <LoadingState label="Loading the next steps" />}
      {state.status === 'failed' && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-body text-danger">The next steps could not be loaded.</p>
          <Button onClick={retry}>
            Try again<span className="sr-only"> to load the next steps</span>
          </Button>
        </div>
      )}
      {state.status === 'ready' && (
        <Moves submissionId={submissionId} flow={state.value} onMoved={onMoved} />
      )}
    </Panel>
  );
}
