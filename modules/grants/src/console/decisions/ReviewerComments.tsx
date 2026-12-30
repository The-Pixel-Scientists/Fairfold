// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, Disclosure, EmptyState, LoadingState, useLoad } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { SubmissionScores } from '../../contracts/index.ts';
import { loadScores } from '../assessment/loaders.ts';
import { nameOf, withheldWords } from '../assessment/words.ts';

interface Comment {
  readonly key: string;
  readonly reviewer: string;
  /** Null for an answer in words, which is never scored. */
  readonly score: number | null;
  readonly text: string;
}

interface Question {
  readonly key: string;
  readonly label: string;
  readonly comments: readonly Comment[];
}

/** What the reviewers of one stage wrote, under the criterion or question it answers. */
function written({ criteria, questions = [], reviews }: SubmissionScores['stages'][number]) {
  const asked: Question[] = [
    ...criteria.map(({ id, label }) => ({
      key: id,
      label,
      comments: reviews.flatMap(({ assignmentId, reviewer, scores }) =>
        scores
          .filter(({ criterionId, comment }) => criterionId === id && comment !== '')
          .map(({ score, comment }) => ({
            key: `${assignmentId} ${id}`,
            reviewer: nameOf(reviewer.name),
            score,
            text: comment,
          })),
      ),
    })),
    ...questions.map(({ id, label }) => ({
      key: id,
      label,
      comments: reviews.flatMap(({ assignmentId, reviewer, replies = [] }) =>
        replies
          .filter(({ questionId, text }) => questionId === id && text !== '')
          .map(({ text }) => ({
            key: `${assignmentId} ${id}`,
            reviewer: nameOf(reviewer.name),
            score: null,
            text,
          })),
      ),
    })),
  ];
  return asked.filter(({ comments }) => comments.length > 0);
}

interface CommentsProps {
  submissionId: string;
  /** Adds a comment to the feedback. Undefined until there is a box to add it to. */
  onCopy: ((text: string) => void) | undefined;
}

function Comments({ submissionId, onCopy }: CommentsProps) {
  const { state, retry } = useLoad(loadScores, submissionId);
  const [copied, setCopied] = useState('');
  if (state.status === 'loading') return <LoadingState label="Loading reviewers’ comments" />;
  if (state.status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-body text-danger">{state.message}</p>
        <Button onClick={retry}>Try again</Button>
      </div>
    );
  }
  const { stages, withheld = [] } = state.value;
  const shown = stages
    .map((stage) => ({ ...stage.stage, questions: written(stage) }))
    .filter(({ questions }) => questions.length > 0);
  return (
    <div className="flex max-h-96 flex-col gap-4 overflow-y-auto rounded-md border border-divider p-3">
      {withheld.length > 0 && (
        <p className="text-sm text-muted">
          Some are left out: {withheldWords(withheld[0]?.because ?? 'conflict').toLowerCase()}.
        </p>
      )}
      {shown.length === 0 ? (
        <EmptyState title="No comments" headingLevel="h3">
          <p>Reviewers gave scores and wrote nothing with them.</p>
        </EmptyState>
      ) : (
        <p className="text-sm text-muted">
          {onCopy === undefined
            ? 'Choose an outcome to add any of these to the feedback.'
            : 'Written for staff. Read what you add before the applicant does.'}
        </p>
      )}
      {shown.map(({ id, name, questions }) => (
        <section key={id} className="flex flex-col gap-3">
          {shown.length > 1 && <h3 className="text-base font-semibold text-ink">{name}</h3>}
          {questions.map(({ key: question, label, comments }) => (
            <div key={question} className="flex flex-col gap-1">
              <p className="text-body font-medium text-ink">{label}</p>
              <ul role="list" className="flex flex-col divide-y divide-divider">
                {comments.map(({ key, reviewer, score, text }) => (
                  <li key={key} className="flex flex-col items-start gap-1 py-2">
                    <p className="text-sm text-muted">
                      {reviewer}
                      {score !== null && `, scored ${String(score)}`}
                    </p>
                    <p className="max-w-prose text-body whitespace-pre-line text-ink [overflow-wrap:anywhere]">
                      {text}
                    </p>
                    {onCopy !== undefined && (
                      <Button
                        onClick={() => {
                          onCopy(text);
                          setCopied(`Added what ${reviewer} wrote about ${label} to the feedback.`);
                        }}
                      >
                        Add to feedback{' '}
                        <span className="sr-only">
                          what {reviewer} wrote about {label}
                        </span>
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
      <p role="status" className="text-sm text-ink empty:hidden">
        {copied}
      </p>
    </div>
  );
}

/** What the reviewers wrote about one application, read when it is opened. */
export function ReviewerComments(props: CommentsProps) {
  const [opened, setOpened] = useState(false);
  return (
    <Disclosure
      label="What the reviewers wrote"
      onToggle={(open) => {
        if (open) setOpened(true);
      }}
    >
      {opened && <Comments {...props} />}
    </Disclosure>
  );
}
