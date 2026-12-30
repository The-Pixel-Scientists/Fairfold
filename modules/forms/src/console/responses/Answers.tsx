// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form's answers at a glance (issue 187): each choice question as bars,
// each number or amount as its range, average and total, over the responses
// that match the filters and are not marked as spam. The server counts only
// what staff may read, so aggregate-only questions are never here. Every
// bar has its count and share in words beside it, so the chart reads the
// same without colour or sight.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  EmptyState,
  FormField,
  Select,
  SummaryList,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  comparedFieldTypes,
  getAnswerSummary,
  MAX_SUMMARY_RESPONSES,
} from '../../contracts/index.ts';
import type { AnswerSummary, QuestionSummary } from '../../contracts/index.ts';
import type { Filters } from './filters.ts';
import { queryOf, readKey } from './filters.ts';
import { Comparison } from './Comparison.tsx';
import { numberWords, plural, share } from './figures.ts';

async function load(key: string): Promise<AnswerSummary> {
  const { formId, filters, zone } = readKey(key);
  return call(getAnswerSummary, { params: { formId }, query: queryOf(filters, zone) });
}

function Bars({ question }: { question: QuestionSummary }) {
  const most = Math.max(1, ...question.options.map((option) => option.count));
  return (
    <ul className="flex flex-col gap-3" aria-label={`Answers to ${question.label}`}>
      {question.options.map((option) => (
        <li key={option.value} className="flex flex-col gap-1">
          <span className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 text-ink">{option.label}</span>
            <span className="shrink-0 whitespace-nowrap text-muted tabular-nums">
              {`${plural(option.count, 'response', 'responses')} (${String(share(option.count, question.answered))}%)`}
            </span>
          </span>
          <span
            aria-hidden="true"
            className="forced-mark h-3 rounded-full bg-accent"
            style={{ width: `${String(Math.max(1, (option.count / most) * 100))}%` }}
          />
        </li>
      ))}
    </ul>
  );
}

function Figures({ question }: { question: QuestionSummary }) {
  const { numbers } = question;
  if (numbers === null) return <p className="text-sm text-muted">Nobody has answered this yet.</p>;
  const shown = numberWords(question);
  return (
    <SummaryList
      items={[
        { term: 'Lowest to highest', value: `${shown(numbers.min)} to ${shown(numbers.max)}` },
        { term: 'Average', value: shown(numbers.mean) },
        { term: 'Middle value', value: shown(numbers.median) },
        { term: 'Total', value: shown(numbers.total) },
      ]}
    />
  );
}

function Question({ question, responses }: { question: QuestionSummary; responses: number }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-divider bg-surface p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-body font-semibold text-ink">{question.label}</h3>
        <p className="text-sm text-muted">
          {`Answered by ${plural(question.answered, 'response', 'responses')} of ${formatNumber(responses)}`}
        </p>
      </header>
      {question.options.length > 0 ? <Bars question={question} /> : <Figures question={question} />}
    </section>
  );
}

const compared: readonly string[] = comparedFieldTypes;

/** Splits the counts by a question with one answer. Not shown where there is nothing to split. */
function CompareBy({
  questions,
  value,
  onChange,
}: {
  questions: readonly QuestionSummary[];
  value: string;
  onChange: (fieldId: string) => void;
}) {
  const choices = questions.filter(({ type }) => compared.includes(type));
  if (choices.length === 0 || questions.length < 2) return null;
  return (
    <FormField
      label="Compare by"
      hint="Splits every other question by the answers to this one."
      className="max-w-xl"
    >
      <Select
        value={choices.some(({ fieldId }) => fieldId === value) ? value : ''}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        <option value="">Nothing: count everyone together</option>
        {choices.map(({ fieldId, label }) => (
          <option key={fieldId} value={fieldId}>
            {label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

/** The answers to a form's choice and number questions, counted, for the filters chosen. */
export function Answers({ formId, filters }: { formId: string; filters: Filters }) {
  const zone = useTenantTimeZone();
  const { state, retry } = useLoad(load, JSON.stringify({ formId, filters, zone }));
  const [by, setBy] = useState('');
  return (
    <section aria-labelledby="answers-heading" className="flex flex-col gap-4">
      <h2 id="answers-heading" className="text-lg font-semibold text-ink">
        Answers at a glance
      </h2>
      <WhenLoaded state={state} label="Counting answers" retry={retry}>
        {(summary) =>
          summary.questions.length === 0 ? (
            <EmptyState title="Nothing to count">
              <p>
                This form has no choice, yes or no, number or amount questions that staff may read.
              </p>
            </EmptyState>
          ) : (
            <>
              {summary.more && (
                <p className="text-sm text-muted">
                  {`Counted over the newest ${formatNumber(MAX_SUMMARY_RESPONSES)} responses. Narrow the dates to count the rest.`}
                </p>
              )}
              <CompareBy questions={summary.questions} value={by} onChange={setBy} />
              {summary.questions.some(({ fieldId }) => fieldId === by) ? (
                <Comparison formId={formId} filters={filters} by={by} />
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {summary.questions.map((question) => (
                    <Question
                      key={question.fieldId}
                      question={question}
                      responses={summary.responses}
                    />
                  ))}
                </div>
              )}
            </>
          )
        }
      </WhenLoaded>
    </section>
  );
}
