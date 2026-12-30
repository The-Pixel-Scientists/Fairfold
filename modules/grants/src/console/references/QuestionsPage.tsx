// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a referee is asked about an applicant, in the organisation's own
// words (ADR 0117): `/reference-questions`.

import {
  Button,
  ErrorSummary,
  PageHeader,
  Panel,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  Entry,
  keep,
  moved,
  naming,
  TextField,
  useOpened,
  without,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { MAX_REFERENCE_QUESTIONS, referenceQuestionsInputSchema } from '../../contracts/index.ts';
import type { ReferenceQuestions } from '../../contracts/index.ts';
import { ManagePage } from '../programme/Page.tsx';
import { PROGRAMMES_PATH } from '../programme/paths.ts';
import { refuseUnless } from '../programme/problems.ts';
import { loadQuestions, saveQuestions } from './loaders.ts';

const TITLE = 'Reference questions';

/** `body.questions.2` is the third question. */
const placeOf = (field: string): number => Number(/questions\.(\d+)/.exec(field)?.[1] ?? 0);
const boxOf = (index: number) => `question-${String(index)}`;

function QuestionsForm({ initial }: { initial: ReferenceQuestions }) {
  const opened = useOpened(initial);
  const [said, setSaid] = useState('');
  const [saved, setSaved] = useState<readonly string[]>(initial.questions);
  const [questions, setQuestions] = useState(() =>
    initial.questions.map((words) => keep({ words })),
  );
  useLeaveGuard(JSON.stringify(questions.map(({ words }) => words)) !== JSON.stringify(saved));
  const form = useSubmit(
    questions.map((_, index) => boxOf(index)),
    naming(
      (field) => boxOf(placeOf(field)),
      async () => {
        const body = { questions: questions.map(({ words }) => words) };
        setSaid('');
        refuseUnless(referenceQuestionsInputSchema, body, [], placeOf);
        const next = await opened((options) => saveQuestions(body, options));
        setQuestions(next.questions.map((words) => keep({ words })));
        setSaved(next.questions);
        setSaid('Questions saved.');
      },
    ),
  );
  return (
    <Panel title="What you ask">
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <p className="max-w-prose text-body text-muted">
          Each referee answers these in their own words, and can leave any of them out. A change is
          for the next person you ask. Someone who already has a link keeps the questions they were
          sent.
        </p>
        {questions.length === 0 && (
          <p className="text-body text-ink">
            There are no questions, so nobody can be asked for a reference.
          </p>
        )}
        <ol className="flex flex-col divide-y divide-divider">
          {questions.map((question, index) => (
            <Entry
              key={question.key}
              name={question.words}
              index={index}
              last={index === questions.length - 1}
              onMove={(to) => {
                setQuestions(moved(questions, index, to));
              }}
              onRemove={() => {
                setQuestions(without(questions, index));
              }}
            >
              <div className="min-w-0 max-w-prose flex-1 basis-80">
                <TextField
                  form={form}
                  id={boxOf(index)}
                  label={`Question ${String(index + 1)}`}
                  value={question.words}
                  onChange={(words) => {
                    setQuestions((now) =>
                      now.map((one, at) => (at === index ? { ...one, words } : one)),
                    );
                  }}
                />
              </div>
            </Entry>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          {questions.length < MAX_REFERENCE_QUESTIONS && (
            <Button
              onClick={() => {
                setQuestions([...questions, keep({ words: '' })]);
              }}
            >
              Add a question
            </Button>
          )}
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save the questions
          </Button>
        </div>
        <p role="status" className="text-body text-ink empty:hidden">
          {said}
        </p>
      </form>
    </Panel>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadQuestions);
  return (
    <WhenLoaded state={state} label="Loading the questions" retry={retry}>
      {(questions) => <QuestionsForm initial={questions} />}
    </WhenLoaded>
  );
}

export default function QuestionsPage() {
  return (
    <ManagePage title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Programmes', to: PROGRAMMES_PATH }, { label: TITLE }]}
        description="What you ask someone who can speak for an applicant. You choose how many referees each applicant names on a round’s Who can apply tab."
      />
      <Loaded />
    </ManagePage>
  );
}
