// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The counted questions split by the answers to one of them, a table for
// each question with a column for each group, so shares can be read across.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  DataTable,
  EmptyState,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { compareAnswers, MIN_COMPARISON_GROUP } from '../../contracts/index.ts';
import type { AnswerComparison } from '../../contracts/index.ts';
import { numberWords, plural, share } from './figures.ts';
import { queryOf } from './filters.ts';
import type { Counted, Filters } from './filters.ts';

async function load(key: string): Promise<AnswerComparison> {
  const { formId, filters, zone, by } = JSON.parse(key) as Counted & { by: string };
  return call(compareAnswers, {
    params: { formId },
    query: { ...queryOf(filters, zone), by },
  });
}

type Group = AnswerComparison['groups'][number];

interface Row {
  key: string;
  label: string;
  /** One cell for each group, in order. */
  cells: readonly string[];
}

const NONE = 'None';

/** Each option with how many of a group chose it, or each figure for a number or an amount. */
function rowsOf(groups: readonly Group[], index: number): Row[] {
  const questions = groups.flatMap(({ questions }) => questions[index] ?? []);
  const [first] = questions;
  if (first === undefined) return [];
  if (first.options.length > 0) {
    return first.options.map(({ value, label }) => ({
      key: value,
      label,
      cells: questions.map(({ options, answered }) => {
        const count = options.find((option) => option.value === value)?.count ?? 0;
        return `${formatNumber(count)} (${String(share(count, answered))}%)`;
      }),
    }));
  }
  const shown = numberWords(first);
  const figure = (key: string, label: string, read: (numbers: Numbers) => string): Row => ({
    key,
    label,
    cells: questions.map(({ numbers }) => (numbers === null ? NONE : read(numbers))),
  });
  return [
    figure('mean', 'Average', ({ mean }) => shown(mean)),
    figure('median', 'Middle value', ({ median }) => shown(median)),
    figure('range', 'Lowest to highest', ({ min, max }) => `${shown(min)} to ${shown(max)}`),
    figure('total', 'Total', ({ total }) => shown(total)),
  ];
}

type Numbers = NonNullable<Group['questions'][number]['numbers']>;

function Split({ groups, index }: { groups: readonly Group[]; index: number }) {
  const question = groups[0]?.questions[index];
  if (question === undefined) return null;
  const columns: readonly Column<Row>[] = [
    {
      key: 'label',
      header: 'Answer',
      rowHeader: true,
      cell: (row) => <span className="block min-w-32 whitespace-normal">{row.label}</span>,
    },
    ...groups.map((group, at): Column<Row> => ({
      key: group.value,
      header: `${group.label} (${formatNumber(group.responses)})`,
      align: 'end',
      cell: (row) => row.cells[at] ?? NONE,
    })),
  ];
  return (
    <DataTable
      caption={question.label}
      columns={columns}
      rows={rowsOf(groups, index)}
      rowKey={(row) => row.key}
    />
  );
}

export function Comparison({
  formId,
  filters,
  by,
}: {
  formId: string;
  filters: Filters;
  by: string;
}) {
  const zone = useTenantTimeZone();
  const { state, retry } = useLoad(load, JSON.stringify({ formId, filters, zone, by }));
  return (
    <WhenLoaded state={state} label="Comparing answers" retry={retry}>
      {({ groups, heldBack, unanswered }) => {
        const notes = [
          heldBack.groups > 0 &&
            `${plural(heldBack.groups, 'answer has', 'answers have')} fewer than ${String(MIN_COMPARISON_GROUP)} responses, too few to compare (${plural(heldBack.responses, 'response', 'responses')} in all).`,
          unanswered > 0 &&
            `${plural(unanswered, 'response', 'responses')} did not answer this question.`,
        ].filter((note) => note !== false);
        return (
          <div className="flex min-w-0 flex-col gap-6">
            {groups.length === 0 ? (
              <EmptyState title="Not enough responses to compare">
                <p>
                  {`An answer needs at least ${String(MIN_COMPARISON_GROUP)} responses before it is compared.`}
                </p>
              </EmptyState>
            ) : (
              <>
                <p className="max-w-prose text-body text-muted">
                  The number beside each answer is how many responses gave it. Shares are of the
                  people in that column who answered the question.
                </p>
                {groups[0]?.questions.map(({ fieldId }, index) => (
                  <Split key={fieldId} groups={groups} index={index} />
                ))}
              </>
            )}
            {notes.length > 0 && <p className="text-sm text-muted">{notes.join(' ')}</p>}
          </div>
        );
      }}
    </WhenLoaded>
  );
}
