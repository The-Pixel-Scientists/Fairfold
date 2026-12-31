// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import { Button, Dialog, ErrorSummary, Notice, useCan } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';
import type { SubmitEvent } from 'react';

import type { Decision, DecisionReason, DecisionRow, Outcome } from '../../contracts/index.ts';
import { problemLines } from '../assessment/problems.ts';
import { withheldWords } from '../assessment/words.ts';
import { SameNumberNote } from '../submissions/connected.tsx';
import { checkDraft, draftOf, rangeHint, reasonsOffered } from './draft.ts';
import type { AwardRange, Draft, Problems } from './draft.ts';
import { Failure } from './Failure.tsx';
import { AmountField, FeedbackField, OutcomeField, ReasonsField } from './fields.tsx';
import { record } from './loaders.ts';
import { ReviewerComments } from './ReviewerComments.tsx';
import { askedWords, countOf } from './totals.ts';

const OUTCOME_ID = 'decision-outcome';
const AMOUNT_ID = 'decision-amount';
const REASONS_ID = 'decision-reasons';
const FEEDBACK_ID = 'decision-feedback';

interface FormProps {
  row: DecisionRow;
  range: AwardRange;
  reasons: readonly DecisionReason[];
  onClose: () => void;
  onRecorded: (decision: Decision) => void;
}

const twoPlaces = (score: number) =>
  formatNumber(score, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What the reviewers scored it, so the form is not filled in blind, or why that is not shown. */
function scoreWords({ meanScore, adjustedScore = null, reviews, withheld }: DecisionRow): string {
  if (withheld !== undefined) return `Scores: ${withheldWords(withheld).toLowerCase()}.`;
  if (meanScore === null) return 'No reviews yet.';
  const from = `from ${countOf(reviews, 'review')}.`;
  return adjustedScore === null
    ? `Mean score ${twoPlaces(meanScore)}, ${from}`
    : `Mean score ${twoPlaces(meanScore)} as given, ${twoPlaces(adjustedScore)} adjusted, ${from}`;
}

function DecisionForm({ row, range, reasons, onClose, onRecorded }: FormProps) {
  const opened = useOpened(row.decision && { updatedAt: row.decision.updatedAt ?? null });
  // There was no decision when this opened, until they are told that there is one now.
  const first = useRef(row.decision === null);
  const [draft, setDraft] = useState<Draft>(draftOf(row.decision));
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<readonly string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const checked = checkDraft(draft, range, row.decision);
    setFailure([]);
    if ('problems' in checked) {
      setProblems(checked.problems);
      setAttempt((count) => count + 1);
      return;
    }
    setProblems({});
    setPending(true);
    try {
      const body = { ...checked.input, ...(first.current ? { first: true as const } : {}) };
      onRecorded(await opened((options) => record(row.submissionId, body, options)));
    } catch (error) {
      if (error instanceof ProblemError && error.status === 409) first.current = false;
      setFailure(problemLines(error));
    } finally {
      setPending(false);
    }
  }

  const readsScores = useCan('grants.reviews.assign');

  const summary = [
    ...(problems.outcome ? [{ fieldId: OUTCOME_ID, message: problems.outcome }] : []),
    ...(problems.amount ? [{ fieldId: AMOUNT_ID, message: problems.amount }] : []),
    ...(problems.reasons ? [{ fieldId: REASONS_ID, message: problems.reasons }] : []),
    ...(problems.feedback ? [{ fieldId: FEEDBACK_ID, message: problems.feedback }] : []),
  ];

  const written = row.decision?.feedback ?? '';
  /** There is feedback for the outcome before, which goes out with a new one only if it is asked for. */
  const otherOutcome =
    written !== '' && draft.outcome !== '' && draft.outcome !== row.decision?.outcome;

  function choose(outcome: Outcome) {
    // Emptied for a new outcome and put back with the old one, unless it has been written over.
    const back = outcome === row.decision?.outcome;
    const own = draft.feedback !== written && draft.feedback !== '';
    setDraft({ ...draft, outcome, feedback: own ? draft.feedback : back ? written : '' });
  }

  /** Puts a reviewer's comment under what is written so far. */
  function addToFeedback(text: string) {
    setDraft((before) => ({
      ...before,
      feedback: before.feedback.trim() === '' ? text : `${before.feedback.trimEnd()}\n\n${text}`,
    }));
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      className="flex flex-col gap-4"
    >
      <ErrorSummary key={attempt} errors={summary} />
      <Failure lines={failure} />
      <div className="flex flex-col gap-1">
        {askedWords(row) !== '' && <p className="text-body text-ink">{askedWords(row)}</p>}
        {row.sameNumber?.map((other) => (
          <div key={other.organisationId} className="text-body text-warning">
            <SameNumberNote other={other} />
          </div>
        ))}
        <p className="text-body text-muted">{scoreWords(row)}</p>
        {readsScores && row.reviews > 0 && row.withheld === undefined && (
          <ReviewerComments
            submissionId={row.submissionId}
            onCopy={draft.outcome === '' ? undefined : addToFeedback}
          />
        )}
      </div>
      <OutcomeField
        id={OUTCOME_ID}
        value={draft.outcome}
        error={problems.outcome}
        onChange={choose}
      />
      {draft.outcome === 'accepted' && (
        <AmountField
          id={AMOUNT_ID}
          label="Amount to award"
          hint={rangeHint(range)}
          currency={range.awardMinimum.currency}
          value={draft.amount}
          error={problems.amount}
          onChange={(amount) => {
            setDraft({ ...draft, amount });
          }}
        />
      )}
      {draft.outcome !== '' && draft.outcome !== 'accepted' && (
        <ReasonsField
          id={REASONS_ID}
          offered={reasonsOffered(reasons, row.decision?.reasons ?? [])}
          values={draft.reasons}
          error={problems.reasons}
          onChange={(chosen) => {
            setDraft({ ...draft, reasons: chosen });
          }}
        />
      )}
      {draft.outcome !== '' && (
        <FeedbackField
          id={FEEDBACK_ID}
          value={draft.feedback}
          error={problems.feedback}
          onChange={(feedback) => {
            setDraft({ ...draft, feedback });
          }}
        />
      )}
      {otherOutcome && draft.feedback === '' && (
        <Notice
          tone="warning"
          title="Feedback written for another outcome"
          action={
            <Button
              onClick={() => {
                setDraft({ ...draft, feedback: written });
              }}
            >
              Use it for this one
            </Button>
          }
        >
          It is removed when you record this decision.
        </Notice>
      )}
      {otherOutcome && draft.feedback === written && (
        <Notice tone="warning" title="Feedback written for another outcome">
          Check it still makes sense, or change it. The applicant reads it with the new outcome.
        </Notice>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Record decision
        </Button>
      </div>
    </form>
  );
}

export interface DecisionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The submission to decide. The dialog stays closed without one. */
  row: DecisionRow | null;
  range: AwardRange;
  /** The organisation's reasons for giving no award. */
  reasons: readonly DecisionReason[];
  onRecorded: (row: DecisionRow, decision: Decision) => void;
}

/**
 * Records or changes one submission's decision. Recording keeps it private:
 * nothing is sent, and the applicant sees nothing, until decisions are released.
 */
export function DecisionDialog({
  open,
  onOpenChange,
  row,
  range,
  reasons,
  onRecorded,
}: DecisionDialogProps) {
  return (
    <Dialog
      open={open && row !== null}
      onOpenChange={onOpenChange}
      title={row?.decision ? 'Change decision' : 'Record decision'}
      description={
        row && (
          <>For {row.organisation.name}. It stays private to staff until you release decisions.</>
        )
      }
    >
      {row && (
        <DecisionForm
          key={row.submissionId}
          row={row}
          range={range}
          reasons={reasons}
          onClose={() => {
            onOpenChange(false);
          }}
          onRecorded={(decision) => {
            onRecorded(row, decision);
          }}
        />
      )}
    </Dialog>
  );
}
