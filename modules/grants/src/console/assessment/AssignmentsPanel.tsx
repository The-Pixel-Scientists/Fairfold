// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  buttonClassName,
  Link,
  LoadingState,
  Panel,
  Tag,
  useCan,
  useLoad,
  SaidNotice,
  useSession,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import type { Assignment, Submission } from '../../contracts/index.ts';
import { ConfirmDialog } from '../forms/ConfirmDialog.tsx';
import { AssignDialog } from './AssignDialog.tsx';
import type { Assigned } from './AssignDialog.tsx';
import { loadAssignments, unassign } from './loaders.ts';
import { reviewersPath, spreadPath } from './paths.ts';
import { problemLines } from './problems.ts';
import { targetOf } from './target.ts';
import { assignmentTones, assignmentWords, countOf, nameOf } from './words.ts';

type Placed = Pick<Submission, 'id' | 'status' | 'round' | 'stage'>;

/** What the page tells the panel about where the submission stands, and what the panel tells it back. */
interface Lead {
  /** The submission's stage holds reviews, so reviewers are what it needs first. */
  reviewStage?: boolean;
  /** Told whether assigning reviewers is the thing to do next: a review stage with nobody on it yet. */
  onWanted?: (wanted: boolean) => void;
}

/** Whether nothing has been given on it yet, so that removing it loses nothing. */
const removable = ({ status, scored }: Assignment) => status === 'assigned' && !scored;

function Body({
  submission,
  initial,
  reviewStage = false,
  onWanted,
}: { submission: Placed; initial: readonly Assignment[] } & Lead) {
  const [assignments, setAssignments] = useState(initial);
  const [notice, setNotice] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [removing, setRemoving] = useState<Assignment | null>(null);
  const [failure, setFailure] = useState<readonly string[]>([]);
  const target = targetOf([submission]);
  const open = submission.status === 'submitted';
  const wanted =
    reviewStage && open && !assignments.some(({ stage }) => stage.id === submission.stage.id);
  useEffect(() => {
    onWanted?.(wanted);
  }, [wanted, onWanted]);
  // A conflicted reviewer cannot be assigned again, and an assigned one already is.
  const taken = new Set(assignments.map(({ reviewer }) => reviewer.membershipId));

  const session = useSession().state;
  const me = session.status === 'ready' ? session.session.activeMembership?.id : undefined;
  /** Whether it is the reader's own and somebody else's review of it is in, so removing it would show them the scores. */
  const heldBack = ({ reviewer, stage }: Assignment) =>
    reviewer.membershipId === me &&
    assignments.some((other) => other.stage.id === stage.id && other.status === 'submitted');

  const status = useRef<HTMLElement>(null);

  // A removed row takes its button, and the focus, with it. The status line is a stable place to land.
  useEffect(() => {
    if (notice !== '') status.current?.focus();
  }, [notice]);

  // The list and the notice change in one render, so the notice is focused once the old row has gone.
  async function reload(message: string) {
    const { assignments: next } = await loadAssignments(submission.id);
    setAssignments(next);
    setNotice(message);
  }

  async function assigned({ assigned: count }: Assigned) {
    setAssigning(false);
    await reload(`${countOf(count, 'review')} assigned.`);
  }

  async function remove(assignment: Assignment) {
    setFailure([]);
    try {
      await unassign(assignment.id);
      setRemoving(null);
      await reload(`${nameOf(assignment.reviewer.name)} removed from this submission.`);
    } catch (error) {
      setFailure(problemLines(error));
    }
  }

  return (
    <>
      <SaidNotice ref={status}>{notice}</SaidNotice>
      {assignments.length === 0 ? (
        <p className="text-body text-muted">
          {open
            ? 'No reviewers are assigned yet. Assign reviewers to start scoring.'
            : 'This submission was withdrawn, so it cannot be assigned.'}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {assignments.map((assignment) => (
            <li
              key={assignment.id}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 first:pt-0"
            >
              <span className="flex min-w-0 flex-col">
                <span className="font-medium text-ink">{nameOf(assignment.reviewer.name)}</span>
                <span className="text-sm text-muted">{assignment.stage.name}</span>
                {assignment.answersChanged === true && (
                  <span className="text-sm text-warning">Answers changed since this review</span>
                )}
                {assignment.interest && assignment.status !== 'conflicted' && (
                  <span className="text-sm text-ink">
                    Has declared an interest in this applicant.
                  </span>
                )}
                {removable(assignment) && heldBack(assignment) && (
                  <span className="text-sm text-muted">
                    Someone else has reviewed this, and their scores are hidden until you submit
                    yours. A colleague who assigns reviewers can remove you.
                  </span>
                )}
              </span>
              <span className="flex items-center gap-2">
                <Tag tone={assignmentTones[assignment.status]}>
                  {assignmentWords(assignment.status)}
                </Tag>
                {removable(assignment) && !heldBack(assignment) && (
                  <Button
                    onClick={() => {
                      setFailure([]);
                      setRemoving(assignment);
                    }}
                  >
                    Remove
                    <span className="sr-only"> {nameOf(assignment.reviewer.name)}</span>
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {open && (
          <Button
            // The page's main button only while this is the thing to do next.
            variant={wanted ? 'primary' : 'secondary'}
            onClick={() => {
              setAssigning(true);
            }}
          >
            Assign reviewers
          </Button>
        )}
        <Link to={reviewersPath(submission.round.id)} className={buttonClassName()}>
          Reviewer pool
        </Link>
        <Link to={spreadPath(submission.round.id)} className={buttonClassName()}>
          Score spread
        </Link>
      </div>
      <AssignDialog
        open={assigning}
        onOpenChange={setAssigning}
        target={target}
        submissionIds={[submission.id]}
        exclude={taken}
        onAssigned={(result) => {
          void assigned(result);
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${nameOf(removing?.reviewer.name ?? null)} from this submission?`}
        description="They have not scored it or answered a question on it. You can assign them again later."
        confirm="Remove reviewer"
        cancel="Keep reviewer"
        problems={failure}
        onConfirm={() => {
          if (removing) void remove(removing);
        }}
        onClose={() => {
          setRemoving(null);
        }}
      />
    </>
  );
}

function Assignments({ submission, ...lead }: { submission: Placed } & Lead) {
  const { state, retry } = useLoad(loadAssignments, submission.id);
  return (
    <Panel title="Reviewers">
      {state.status === 'loading' && <LoadingState label="Loading reviewers" />}
      {state.status === 'failed' && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-body text-danger">{state.message}</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      )}
      {state.status === 'ready' && (
        <Body submission={submission} initial={state.value.assignments} {...lead} />
      )}
    </Panel>
  );
}

/** Who is assigned to review a submission, with a way to assign more. Only for someone who can assign reviewers. */
export function AssignmentsPanel({ submission, ...lead }: { submission: Placed } & Lead) {
  return useCan('grants.reviews.assign') ? (
    <Assignments key={submission.id} submission={submission} {...lead} />
  ) : null;
}
