// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether a fund suits the organisation, by its own questions. The score
// only adds the answers up. Whoever checks says what to do about it.

import { call } from '@pixel-scientists/domain/api';
import {
  EmptyState,
  Input,
  LoadingState,
  RadioGroup,
  Tag,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { checkFit, fitAnswers, fitDecisions } from '../contracts/index.ts';
import type {
  FitAnswer,
  FitCheckInput,
  FitDecision,
  FitQuestion,
  Fund,
} from '../contracts/index.ts';
import { AreaField } from './Fields.tsx';
import { loadFitQuestions } from './loaders.ts';
import { FormDialog } from './Page.tsx';
import { naming } from './problems.ts';
import { refuse } from './refuse.ts';
import { decisionWords, fitAnswerWords } from './words.ts';

function Form({
  fund,
  questions,
  onClose,
  onSaved,
}: {
  fund: Fund;
  questions: readonly FitQuestion[];
  onClose: () => void;
  onSaved: (fund: Fund) => void;
}) {
  // The last check is a start, as most of what it says will still hold.
  const last = new Map(fund.checks[0]?.answers.map((each) => [each.questionId, each]));
  const [answers, setAnswers] = useState<
    Readonly<Record<string, { answer: FitAnswer | ''; note: string }>>
  >(() =>
    Object.fromEntries(
      questions.map(({ id }) => {
        const before = last.get(id);
        return [id, { answer: before?.answer ?? '', note: before?.note ?? '' }];
      }),
    ),
  );
  const [decision, setDecision] = useState<FitDecision | ''>('');
  const [note, setNote] = useState('');
  const box = (id: string) => `answer-${id}`;
  const form = useSubmit(
    [...questions.map(({ id }) => box(id)), 'decision', 'note'],
    naming(
      (field) => {
        const at = /^body\.answers\.(\d+)/.exec(field)?.[1];
        const question = at === undefined ? undefined : questions[Number(at)];
        return question === undefined ? field.replace(/^body\./, '') : box(question.id);
      },
      async () => {
        const given: FitCheckInput['answers'] = [];
        const missing: string[] = [];
        for (const { id } of questions) {
          const held = answers[id];
          if (held === undefined || held.answer === '') missing.push(id);
          else given.push({ questionId: id, answer: held.answer, note: held.note });
        }
        if (missing.length > 0 || decision === '') {
          return refuse([
            ...missing.map((id) => ({
              field: box(id),
              message: `Answer “${questions.find((each) => each.id === id)?.question ?? ''}”`,
            })),
            ...(decision === ''
              ? [{ field: 'body.decision', message: 'Say what to do about it.' }]
              : []),
          ]);
        }
        onSaved(
          await call(checkFit, {
            params: { fundId: fund.id },
            body: { answers: given, decision, note },
          }),
        );
      },
    ),
  );
  return (
    <FormDialog
      title={`Does ${fund.name} fit?`}
      description="The answers are added up into a score. What to do about it is yours to say."
      submit="Save check"
      form={form}
      onClose={onClose}
    >
      {questions.map(({ id, question, guidance, must }) => {
        const held = answers[id] ?? { answer: '' as const, note: '' };
        const change = (part: Partial<typeof held>) => {
          setAnswers((before) => ({ ...before, [id]: { ...held, ...part } }));
        };
        return (
          <div key={id} className="flex flex-col gap-2 border-b border-divider pb-4">
            <RadioGroup
              id={box(id)}
              name={box(id)}
              legend={
                <span className="flex flex-wrap items-center gap-2">
                  {question}
                  {must && <Tag tone="warning">Must be a yes</Tag>}
                </span>
              }
              {...(guidance === null ? {} : { hint: guidance })}
              error={form.errorFor(box(id))}
              value={held.answer}
              onValueChange={(value) => {
                change({ answer: fitAnswers.find((each) => each === value) ?? '' });
              }}
              options={fitAnswers.map((value) => ({ value, label: fitAnswerWords[value] }))}
            />
            <Input
              aria-label={`Why, for: ${question}`}
              placeholder="Why, if it helps"
              maxLength={300}
              autoComplete="off"
              value={held.note}
              onChange={(event) => {
                change({ note: event.currentTarget.value });
              }}
            />
          </div>
        );
      })}
      <RadioGroup
        id="decision"
        name="decision"
        legend="What to do about it"
        error={form.errorFor('decision')}
        value={decision}
        onValueChange={(value) => {
          setDecision(fitDecisions.find((each) => each === value) ?? '');
        }}
        options={fitDecisions.map((value) => ({ value, label: decisionWords[value] }))}
      />
      <AreaField
        id="note"
        label="Anything else"
        optional
        rows={3}
        form={form}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

export function FitCheckDialog({
  fund,
  onClose,
  onSaved,
}: {
  fund: Fund;
  onClose: () => void;
  onSaved: (fund: Fund) => void;
}) {
  const { state } = useLoad(loadFitQuestions);
  if (state.status === 'loading') return <LoadingState label="Loading fit questions" />;
  if (state.status === 'failed') return <p role="alert">{state.message}</p>;
  const questions = state.value.questions.filter(({ archived }) => !archived);
  if (questions.length === 0) {
    return (
      <EmptyState title="There are no fit questions">
        <p>An administrator can add some under Settings.</p>
      </EmptyState>
    );
  }
  return <Form fund={fund} questions={questions} onClose={onClose} onSaved={onSaved} />;
}
