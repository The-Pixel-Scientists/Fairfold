// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The questions every candidate is asked at interview, in order.

import { call } from '@pixel-scientists/domain/api';
import { Button, ErrorSummary, useLeaveGuard, useSubmit } from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  Entry,
  keep,
  moved,
  named,
  naming,
  pathField,
  send,
  TextField,
  useOpened,
  without,
  wrongIn,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { MAX_QUESTIONS, saveVacancyQuestions } from '../contracts/index.ts';
import type { QuestionsInput, Vacancy } from '../contracts/index.ts';

type Question = QuestionsInput['questions'][number];

export function QuestionsForm({
  vacancy,
  onSaved,
  onCancel,
}: {
  vacancy: Vacancy;
  onSaved: (vacancy: Vacancy) => void;
  onCancel: () => void;
}) {
  const [initial] = useState(() => vacancy.questions.map((question) => keep<Question>(question)));
  const [questions, setQuestions] = useState(initial);
  const [done, setDone] = useState(false);
  useLeaveGuard(!done && questions !== initial);
  const opened = useOpened({ updatedAt: vacancy.questionsUpdatedAt });
  const form = useSubmit(
    [
      'questions',
      ...questions.flatMap((_, index) =>
        ['words', 'listenFor', 'criterionId'].map((name) => `questions-${String(index)}-${name}`),
      ),
    ],
    naming(pathField, async () => {
      const saved = await opened((options) =>
        call(
          saveVacancyQuestions,
          {
            params: { vacancyId: vacancy.id },
            body: { questions: questions.map((question) => send(question, 'key')) },
          },
          options,
        ),
      );
      setDone(true);
      onSaved(saved);
    }),
  );
  const criteria = vacancy.criteria.filter(({ atInterview }) => atInterview);
  const change = (index: number, next: Partial<Question>) => {
    setQuestions(questions.map((item, at) => (at === index ? { ...item, ...next } : item)));
  };
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-4xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <ol
        id="questions"
        tabIndex={-1}
        className="flex flex-col divide-y divide-divider border-y border-divider empty:hidden"
      >
        {questions.map((each, index) => {
          const box = (name: string) => `questions-${String(index)}-${name}`;
          const criterion = criteria.find(({ id }) => id === each.criterionId);
          return (
            <Entry
              key={each.key}
              name={each.words}
              index={index}
              last={index === questions.length - 1}
              summary={
                criterion === undefined ? 'For nothing in particular' : `For: ${criterion.name}`
              }
              startOpen={each.id === null}
              wrong={wrongIn(form, box(''))}
              onMove={(to) => {
                setQuestions(moved(questions, index, to));
              }}
              onRemove={() => {
                setQuestions(without(questions, index));
              }}
            >
              <TextField
                form={form}
                id={box('words')}
                label="Question"
                value={each.words}
                onChange={(words) => {
                  change(index, { words });
                }}
              />
              <AreaField
                form={form}
                id={box('listenFor')}
                label="What to listen for (optional)"
                hint="Only the panel reads this."
                rows={3}
                value={each.listenFor}
                onChange={(listenFor) => {
                  change(index, { listenFor });
                }}
              />
              <ChoiceField
                form={form}
                id={box('criterionId')}
                label="What it helps you score (optional)"
                none="Nothing in particular"
                value={each.criterionId ?? ''}
                onChange={(id) => {
                  change(index, { criterionId: id === '' ? null : id });
                }}
                options={named(criteria)}
              />
            </Entry>
          );
        })}
      </ol>
      {questions.length < MAX_QUESTIONS && (
        <div>
          <Button
            onClick={() => {
              setQuestions([
                ...questions,
                keep<Question>({ id: null, words: '', listenFor: '', criterionId: null }),
              ]);
            }}
          >
            Add a question
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save questions
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
