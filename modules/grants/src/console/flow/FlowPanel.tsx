// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The flow on a submission's page: the moves its round's flow allows from
// where it is, each a button in the flow's own words, and any move waiting
// for sign-off, with what the signed-in member may do about it. A round with
// no flow lists every other stage.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { rejectionReasons } from '@pixel-scientists/domain/workflow';
import {
  cx,
  Button,
  FormField,
  LoadingState,
  Panel,
  Select,
  Tag,
  rejectionReasonLabels,
  useAnnounce,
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
  onward,
  follows,
  settled: decided,
}: {
  submissionId: string;
  flow: SubmissionFlow;
  onMoved: () => void;
  onward: readonly string[];
  follows: boolean;
  settled: boolean;
}) {
  const [flow, setFlow] = useState(first);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [reason, setReason] = useState<Reason | ''>('');
  const canMove = useCan('grants.applications.triage');
  const canSignOff = useCan('grants.stage_moves.approve');
  const stepUp = useStepUp();
  const announce = useAnnounce();
  const waiting = flow.waiting;
  // One way forward is the thing to do next, so it is the page's main button. A way back never is.
  const forward = flow.next.filter(({ stage }) => onward.includes(stage.id));
  const lead = !follows && forward.length === 1 ? forward[0]?.stage.id : undefined;
  // Once the applicant has been told the decision, a way back to an earlier stage is not offered here.
  const offered = decided ? forward : flow.next;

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
      if (moved && next.waiting === null) {
        // The page reads itself again, and this panel goes with what it says.
        announce(done);
        onMoved();
      }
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
          announce(`Moved to ${stageName}.`);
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
          {offered.length === 0 ? (
            <p className="text-body text-muted">
              {decided && flow.next.length > 0
                ? 'The decision has been sent, and the round’s flow has no move onward from here.'
                : 'The round’s flow has no move from here.'}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {offered.map((next) => (
                <li key={next.stage.id}>
                  <Button
                    variant={next.stage.id === lead ? 'primary' : 'secondary'}
                    className="w-full justify-between"
                    aria-disabled={pending || undefined}
                    onClick={() => {
                      void move(next.stage.id, next.stage.name);
                    }}
                  >
                    <span>{next.label}</span>
                    {next.signOff && (
                      <span
                        className={cx(
                          'text-xs font-normal',
                          next.stage.id !== lead && 'text-warning',
                        )}
                      >
                        Needs sign-off
                      </span>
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
  /**
   * The ids of the round's stages that come after the submission's own. A
   * single move to one of them is the page's main button. Left out, no move is.
   */
  readonly onward?: readonly string[];
  /**
   * Something else on the page comes first, such as assigning reviewers at a
   * review stage. The way forward is then not the page's main button.
   */
  readonly follows?: boolean;
  /**
   * The applicant has been told the decision. Only the moves to the stages in
   * `onward` are then offered: a way back to an earlier stage is not.
   */
  readonly settled?: boolean;
}

const NOWHERE: readonly string[] = [];

export function FlowPanel({
  submissionId,
  onMoved,
  onward = NOWHERE,
  follows = false,
  settled: decided = false,
}: FlowPanelProps) {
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
        <Moves
          submissionId={submissionId}
          flow={state.value}
          onMoved={onMoved}
          onward={onward}
          follows={follows}
          settled={decided}
        />
      )}
    </Panel>
  );
}
