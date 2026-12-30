// SPDX-License-Identifier: AGPL-3.0-or-later

import { asProblem, Button, Dialog, ErrorSummary, FieldGroup, Notice } from '@pixel-scientists/ui';
import { useState } from 'react';
import type { SubmitEvent } from 'react';

import { MAX_DECISIONS } from '../../contracts/index.ts';
import type {
  BulkDecisionInput,
  DecisionReason,
  DecisionRow,
  Outcome,
} from '../../contracts/index.ts';
import { problemLines } from '../assessment/problems.ts';
import { checkDraft, draftOf, rangeHint, reasonsOffered } from './draft.ts';
import type { AwardRange, Problems } from './draft.ts';
import { Failure } from './Failure.tsx';
import { AmountField, FeedbackField, OutcomeField, ReasonsField } from './fields.tsx';
import { recordMany } from './loaders.ts';
import { countOf } from './totals.ts';

const OUTCOME_ID = 'bulk-outcome';
const REASONS_ID = 'bulk-reasons';
const FEEDBACK_ID = 'bulk-feedback';
const amountId = (submissionId: string) => `bulk-amount-${submissionId}`;

/** Which row a field path such as `body.decisions.3.decision.amount` names. */
const ROW = /^body\.decisions\.(\d+)\./;

interface FormProps {
  roundId: string;
  /** The rows to decide, none of them released. */
  rows: readonly DecisionRow[];
  range: AwardRange;
  reasons: readonly DecisionReason[];
  onClose: () => void;
  onRecorded: (recorded: number) => void;
}

function BulkForm({ roundId, rows, range, reasons, onClose, onRecorded }: FormProps) {
  const [outcome, setOutcome] = useState<Outcome | ''>('');
  const [amounts, setAmounts] = useState<Readonly<Record<string, unknown>>>(() =>
    Object.fromEntries(rows.map((row) => [row.submissionId, row.decision?.amount ?? null])),
  );
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [feedback, setFeedback] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [amountProblems, setAmountProblems] = useState<Readonly<Record<string, string>>>({});
  const [failure, setFailure] = useState<readonly string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);

  const refuse = (
    problem: Problems,
    amountsWrong: Readonly<Record<string, string>>,
    lines: readonly string[] = [],
  ) => {
    setProblems(problem);
    setAmountProblems(amountsWrong);
    setFailure(lines);
    setAttempt((count) => count + 1);
  };

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (outcome === '') {
      refuse({ outcome: 'Choose an outcome.' }, {});
      return;
    }
    if (rows.length > MAX_DECISIONS) {
      refuse({}, {}, [
        `You can record up to ${String(MAX_DECISIONS)} decisions at once. Clear some of the selection and try again.`,
      ]);
      return;
    }
    const decisions: BulkDecisionInput['decisions'] = [];
    const wrong: Record<string, string> = {};
    let shared: Problems = {};
    for (const { submissionId, decision } of rows) {
      const held = draftOf(decision);
      const checked = checkDraft(
        {
          outcome,
          amount: amounts[submissionId],
          // What is left alone here stays as it is on each decision that has it.
          reasons: chosen.length > 0 ? chosen : held.reasons,
          // Except that feedback never goes out with an outcome it was not written for.
          feedback:
            feedback.trim() === '' && outcome === held.outcome ? held.feedback : feedback.trim(),
        },
        range,
        decision,
      );
      if ('input' in checked) {
        // One a colleague has changed since this page was read is refused, by name.
        const readAt = decision === null ? null : decision.updatedAt;
        decisions.push({ submissionId, decision: checked.input, readAt });
        continue;
      }
      const { amount, ...rest } = checked.problems;
      if (amount) wrong[submissionId] = amount;
      shared = { ...shared, ...rest };
    }
    if (Object.keys(wrong).length > 0 || Object.keys(shared).length > 0) {
      refuse(shared, wrong);
      return;
    }

    setProblems({});
    setAmountProblems({});
    setFailure([]);
    setPending(true);
    try {
      onRecorded((await recordMany(roundId, decisions)).recorded);
    } catch (error) {
      const named: Record<string, string> = {};
      const others: string[] = [];
      const problem = asProblem(error);
      for (const { field, message } of problem?.errors ?? []) {
        const row = rows[Number(ROW.exec(field)?.[1])];
        if (row && field.endsWith('.amount')) named[row.submissionId] = message;
        else if (row) others.push(`${row.organisation.name}: ${message}`);
      }
      const lines = others.length > 0 ? [problem?.detail ?? '', ...others] : problemLines(error);
      refuse({}, named, Object.keys(named).length > 0 ? [] : lines);
    } finally {
      setPending(false);
    }
  }

  /** How many would lose what was written for them. */
  const left =
    outcome === ''
      ? 0
      : rows.filter(({ decision }) => decision?.feedback && decision.outcome !== outcome).length;

  const summary = [
    ...(problems.outcome ? [{ fieldId: OUTCOME_ID, message: problems.outcome }] : []),
    ...rows.flatMap(({ submissionId, organisation }) =>
      amountProblems[submissionId]
        ? [
            {
              fieldId: amountId(submissionId),
              message: `${organisation.name}: ${amountProblems[submissionId]}`,
            },
          ]
        : [],
    ),
    ...(problems.reasons ? [{ fieldId: REASONS_ID, message: problems.reasons }] : []),
    ...(problems.feedback ? [{ fieldId: FEEDBACK_ID, message: problems.feedback }] : []),
  ];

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
      <OutcomeField
        id={OUTCOME_ID}
        value={outcome}
        error={problems.outcome}
        onChange={setOutcome}
      />
      {outcome === 'accepted' && (
        <FieldGroup legend="Amount to award to each" hint={rangeHint(range)}>
          {rows.map(({ submissionId, organisation }) => (
            <AmountField
              key={submissionId}
              id={amountId(submissionId)}
              label={organisation.name}
              currency={range.awardMinimum.currency}
              value={amounts[submissionId]}
              error={amountProblems[submissionId]}
              onChange={(amount) => {
                setAmounts({ ...amounts, [submissionId]: amount });
              }}
            />
          ))}
        </FieldGroup>
      )}
      {outcome !== '' && outcome !== 'accepted' && (
        <ReasonsField
          id={REASONS_ID}
          offered={reasonsOffered(reasons, [])}
          values={chosen}
          error={problems.reasons}
          onChange={setChosen}
          more="They go on every one of these. Leave them all blank to change nothing."
        />
      )}
      {outcome !== '' && (
        <FeedbackField
          id={FEEDBACK_ID}
          label="Feedback for every one of these applicants"
          value={feedback}
          error={problems.feedback}
          onChange={setFeedback}
          more="It replaces any already written. Leave it blank to keep what is there, unless the outcome changes."
        />
      )}
      {left > 0 && (
        <Notice tone="warning" title="Feedback written for another outcome">
          {left === 1
            ? 'One of these has feedback written for a different outcome. It is removed when you record this one.'
            : `${String(left)} of these have feedback written for a different outcome. It is removed when you record this one.`}
        </Notice>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Record {countOf(rows.length, 'decision')}
        </Button>
      </div>
    </form>
  );
}

export interface BulkDecisionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roundId: string;
  /** The rows chosen in the table. Released decisions are left as they are. */
  chosen: readonly DecisionRow[];
  range: AwardRange;
  /** The organisation's reasons for giving no award. */
  reasons: readonly DecisionReason[];
  onRecorded: (recorded: number) => void;
}

/** Records one outcome for every chosen submission, and an amount for each award, all or none. */
export function BulkDecisionDialog({
  open,
  onOpenChange,
  roundId,
  chosen,
  range,
  reasons,
  onRecorded,
}: BulkDecisionDialogProps) {
  const rows = chosen.filter((row) => (row.decision?.releasedAt ?? null) === null);
  const released = chosen.length - rows.length;
  return (
    <Dialog
      open={open && rows.length > 0}
      onOpenChange={onOpenChange}
      title="Record decisions"
      wide
      description={
        <>
          One outcome for {countOf(rows.length, 'submission')}. Nothing is recorded unless every one
          can be. Applicants see nothing until you release decisions.
          {released === 1 && ' One chosen decision is already released and stays as it is.'}
          {released > 1 &&
            ` ${String(released)} chosen decisions are already released and stay as they are.`}
        </>
      }
    >
      <BulkForm
        roundId={roundId}
        rows={rows}
        range={range}
        reasons={reasons}
        onClose={() => {
          onOpenChange(false);
        }}
        onRecorded={onRecorded}
      />
    </Dialog>
  );
}
