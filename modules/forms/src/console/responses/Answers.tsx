// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form's answers at a glance (issue 187): each choice question as bars,
// each number or amount as its range, average and total, over the responses
// that match the filters and are not marked as spam. The server counts only
// what staff may read, so aggregate-only questions are never here. Every
// bar has its count and share in words beside it, so the chart reads the
// same without colour or sight.

import { call } from '@pixel-scientists/domain/api';
import { formatMoney } from '@pixel-scientists/domain/platform';
import {
  EmptyState,
  SummaryList,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { getAnswerSummary, MAX_SUMMARY_RESPONSES } from '../../contracts/index.ts';
import type { AnswerSummary, QuestionSummary } from '../../contracts/index.ts';
import type { Filters } from './filters.ts';
import { queryOf } from './filters.ts';

async function load(key: string): Promise<AnswerSummary> {
  const { formId, filters, zone } = JSON.parse(key) as {
    formId: string;
    filters: Filters;
    zone: string;
  };
  return call(getAnswerSummary, { params: { formId }, query: queryOf(filters, zone) });
}

const share = (count: number, of: number) => (of === 0 ? 0 : Math.round((count / of) * 100));

const plural = (count: number, one: string, other: string) =>
  `${count.toLocaleString('en-GB')} ${count === 1 ? one : other}`;

function Bars({ question }: { question: QuestionSummary }) {
  const most = Math.max(1, ...question.options.map((option) => option.count));
  return (
    <ul className="flex flex-col gap-2" aria-label={`Answers to ${question.label}`}>
      {question.options.map((option) => (
        <li
          key={option.value}
          className="grid grid-cols-1 items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(8rem,14rem)_1fr]"
        >
          <span className="text-sm text-ink">{option.label}</span>
          <span className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="h-3 rounded-full bg-accent"
              style={{ width: `${String(Math.max(1, (option.count / most) * 100) * 0.8)}%` }}
            />
            <span className="text-sm whitespace-nowrap text-muted tabular-nums">
              {`${plural(option.count, 'response', 'responses')} (${String(share(option.count, question.answered))}%)`}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Figures({ question }: { question: QuestionSummary }) {
  const { numbers, currency } = question;
  if (numbers === null) return <p className="text-sm text-muted">Nobody has answered this yet.</p>;
  const shown = (value: number) =>
    currency === null
      ? value.toLocaleString('en-GB', { maximumFractionDigits: 2 })
      : formatMoney({ amountMinor: Math.round(value), currency });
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
          {`Answered by ${plural(question.answered, 'response', 'responses')} of ${responses.toLocaleString('en-GB')}`}
        </p>
      </header>
      {question.options.length > 0 ? <Bars question={question} /> : <Figures question={question} />}
    </section>
  );
}

/** The answers to a form's choice and number questions, counted, for the filters chosen. */
export function Answers({ formId, filters }: { formId: string; filters: Filters }) {
  const zone = useTenantTimeZone();
  const { state, retry } = useLoad(load, JSON.stringify({ formId, filters, zone }));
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
                  {`Counted over the newest ${MAX_SUMMARY_RESPONSES.toLocaleString('en-GB')} responses. Narrow the dates to count the rest.`}
                </p>
              )}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {summary.questions.map((question) => (
                  <Question
                    key={question.fieldId}
                    question={question}
                    responses={summary.responses}
                  />
                ))}
              </div>
            </>
          )
        }
      </WhenLoaded>
    </section>
  );
}
