// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, cx, Dialog, EmptyState, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useId } from 'react';

import type { SpreadRow, SubmissionScores } from '../../contracts/index.ts';
import { loadScores } from './loaders.ts';
import { gapOf } from './spread.ts';
import { formatInLine, nameOf } from './words.ts';

const cell = 'px-3 py-2 whitespace-nowrap';
const head = 'px-3 py-2 text-sm font-medium whitespace-nowrap text-muted';

type Stage = SubmissionScores['stages'][number];

/** Every reviewer's score for each criterion, and how far apart the reviewers are on each. */
function ScoresTable({ stage, organisation }: { stage: Stage; organisation: string }) {
  const captionId = useId();
  const { criteria, reviews } = stage;
  const scoreOf = (review: Stage['reviews'][number], criterionId: string) =>
    review.scores.find((score) => score.criterionId === criterionId)?.score;
  const gaps = criteria.map((criterion) =>
    gapOf(reviews.flatMap((review) => scoreOf(review, criterion.id) ?? [])),
  );
  const widest = Math.max(0, ...gaps.map((gap) => gap ?? 0));
  const totals = gapOf(reviews.map((review) => review.weightedTotal));
  const totalGap = totals === null ? null : (stage.range ?? totals);

  return (
    <div
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      className="relative overflow-x-auto"
    >
      <table className="min-w-full border-collapse text-body">
        <caption id={captionId} className="sr-only">
          Scores for {organisation} at {stage.stage.name}, by reviewer and criterion
        </caption>
        <thead>
          <tr className="border-b border-edge/40">
            <th scope="col" className={cx(head, 'text-start')}>
              Reviewer
            </th>
            {criteria.map((criterion) => (
              <th key={criterion.id} scope="col" className={cx(head, 'text-end')}>
                {criterion.label}
                <span className="ml-1 text-xs font-normal">
                  <span aria-hidden="true">×{criterion.weight}</span>
                  <span className="sr-only">, weight {criterion.weight}</span>
                </span>
              </th>
            ))}
            <th scope="col" className={cx(head, 'text-end')}>
              Weighted total
            </th>
          </tr>
        </thead>
        <tbody>
          {reviews.map((review) => (
            <tr key={review.assignmentId} className="border-b border-divider">
              <th scope="row" className={cx(cell, 'text-start font-medium')}>
                {nameOf(review.reviewer.name)}
              </th>
              {criteria.map((criterion) => (
                <td key={criterion.id} className={cx(cell, 'text-end tabular-nums')}>
                  {scoreOf(review, criterion.id) ?? '–'}
                </td>
              ))}
              <td className={cx(cell, 'text-end font-semibold tabular-nums')}>
                {formatInLine(review.weightedTotal)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={cx(cell, 'text-start font-medium text-muted')}>
              Gap between highest and lowest
            </th>
            {gaps.map((gap, index) => (
              <td key={criteria[index]?.id} className={cx(cell, 'text-end tabular-nums')}>
                {gap === null ? (
                  '–'
                ) : (
                  <>
                    <span
                      className={
                        gap === widest && gap > 0 ? 'font-semibold text-ink' : 'text-muted'
                      }
                    >
                      {gap}
                    </span>
                    {gap === widest && gap > 1 && (
                      <span className="block text-xs font-medium text-warning">Widest gap</span>
                    )}
                  </>
                )}
              </td>
            ))}
            <td className={cx(cell, 'text-end font-semibold tabular-nums')}>
              {totalGap === null ? '–' : formatInLine(totalGap)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Each reviewer's answers to the stage's questions in words, question by question. */
function Replies({ stage }: { stage: Stage }) {
  const questions = stage.questions ?? [];
  if (questions.length === 0) return null;
  return (
    <section aria-labelledby="replies-heading" className="flex flex-col gap-3">
      <h3 id="replies-heading" className="text-base font-semibold text-ink">
        Answers in words
      </h3>
      {questions.map((question) => (
        <div key={question.id} className="flex flex-col gap-1">
          <h4 className="text-body font-medium text-ink">{question.label}</h4>
          <dl className="flex flex-col divide-y divide-divider border-y border-divider">
            {stage.reviews.map((review) => {
              const text = review.replies?.find((reply) => reply.questionId === question.id)?.text;
              return (
                <div key={review.assignmentId} className="flex flex-col gap-0.5 py-2">
                  <dt className="text-sm font-medium text-muted">{nameOf(review.reviewer.name)}</dt>
                  <dd className="text-body whitespace-pre-line text-ink">
                    {text ?? 'Not answered'}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      ))}
    </section>
  );
}

function Scores({ row, onClose }: { row: SpreadRow; onClose: () => void }) {
  const { state, retry } = useLoad(loadScores, row.submissionId);
  return (
    <WhenLoaded state={state} label="Loading scores" retry={retry}>
      {({ stages, withheld = [] }) => {
        const stage = stages.find((item) => item.stage.id === row.stage.id);
        const kept = withheld.find((item) => item.stageId === row.stage.id)?.because;
        return (
          <>
            {kept === 'conflict' ? (
              <EmptyState title="These scores are hidden from you" headingLevel="h3">
                <p>You declared a conflict of interest on this application.</p>
              </EmptyState>
            ) : kept === 'own_review' ? (
              <EmptyState title="Submit your own review first" headingLevel="h3">
                <p>You are reviewing this too, so you see the others&apos; scores after yours.</p>
              </EmptyState>
            ) : stage === undefined || stage.reviews.length === 0 ? (
              <EmptyState title="No submitted reviews yet" headingLevel="h3">
                <p>Scores appear here when a reviewer submits their review.</p>
              </EmptyState>
            ) : (
              <>
                <ScoresTable stage={stage} organisation={row.organisation.name} />
                <Replies stage={stage} />
              </>
            )}
            <div className="flex justify-end">
              <Button variant="primary" data-autofocus onClick={onClose}>
                Close
              </Button>
            </div>
          </>
        );
      }}
    </WhenLoaded>
  );
}

export interface ScoresDialogProps {
  /** The submission to show, or null while the dialog is closed. */
  row: SpreadRow | null;
  onClose: () => void;
}

/** How each reviewer scored one submission at its stage, criterion by criterion. */
export function ScoresDialog({ row, onClose }: ScoresDialogProps) {
  return (
    <Dialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      wide
      title={row === null ? 'Scores' : `Scores for ${row.organisation.name}`}
      description={
        row === null
          ? undefined
          : `Each reviewer's score for each criterion at ${row.stage.name}. Only staff see this.`
      }
    >
      {row !== null && <Scores key={row.submissionId} row={row} onClose={onClose} />}
    </Dialog>
  );
}
