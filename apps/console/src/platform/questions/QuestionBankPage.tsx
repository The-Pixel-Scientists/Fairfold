// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The question bank (issue 196): how many questions it holds, how many are
// asked in a form and in how many forms, then every question, searchable by
// wording and filtered by topic, type and whether it is in use. A question
// opens on its own page, with the answers compared across the forms.

import type { BankQuestion, QuestionBank } from '@pixel-scientists/domain/platform/questions';
import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  PageHeading,
  Stats,
  Tag,
  useCan,
  useListView,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { typeLabel } from '@pixel-scientists/ui/form-builder';

import { loadQuestionBank } from './loaders.ts';
import { bankQuestionPath } from './paths.ts';
import { formsCount, usesOf, usesText } from './words.ts';

const wrap = 'block min-w-48 max-w-xl whitespace-normal';

function BankView({ bank }: { bank: QuestionBank }) {
  const types = [...new Set(bank.questions.map((item) => item.question.type))];
  const view = useListView({
    list: 'question_bank',
    noun: { one: 'question', other: 'questions' },
    fileName: 'question-bank',
    rows: bank.questions,
    search: {
      label: 'Question or topic',
      text: (row) => `${row.question.label} ${row.topic ?? ''}`,
    },
    filters: [
      {
        key: 'topic',
        label: 'Topic',
        all: 'Every topic',
        options: bank.topics.map((topic) => ({ value: topic, label: topic })),
        matches: (row, value) => row.topic === value,
      },
      {
        key: 'type',
        label: 'Type',
        all: 'Every type',
        options: types.map((type) => ({ value: type, label: typeLabel(type) })),
        matches: (row, value) => row.question.type === value,
      },
      {
        key: 'state',
        label: 'In use',
        all: 'In the bank',
        options: [
          { value: 'used', label: 'Asked in a form' },
          { value: 'unused', label: 'Not asked yet' },
          { value: 'retired', label: 'Retired' },
        ],
        matches: (row, value) =>
          value === 'retired'
            ? row.retired
            : !row.retired && usesOf(row) > 0 === (value === 'used'),
      },
    ],
    sorts: {
      question: (row) => row.question.label.toLowerCase(),
      uses: (row) => usesOf(row),
      updated: (row) => row.updatedAt,
    },
    csv: [
      { header: 'Question', value: (row) => row.question.label },
      { header: 'Type', value: (row) => typeLabel(row.question.type) },
      { header: 'Topic', value: (row) => row.topic ?? '' },
      { header: 'Version', value: (row) => row.version },
      { header: 'Application forms', value: (row) => row.uses.applicationForms },
      { header: 'Report forms', value: (row) => row.uses.reportForms },
      { header: 'Surveys', value: (row) => row.uses.surveys },
      { header: 'Retired', value: (row) => (row.retired ? 'Yes' : 'No') },
    ],
  });

  const columns: readonly Column<BankQuestion>[] = [
    {
      key: 'question',
      header: 'Question',
      rowHeader: true,
      sortable: true,
      cell: (row) => (
        <span className={wrap}>
          {row.topic !== null && (
            <span className="block text-xs font-medium tracking-wide text-muted uppercase">
              {row.topic}
            </span>
          )}
          <Link to={bankQuestionPath(row.id)}>{row.question.label}</Link>
        </span>
      ),
    },
    { key: 'type', header: 'Type', cell: (row) => typeLabel(row.question.type) },
    {
      key: 'uses',
      header: 'Asked in',
      sortable: true,
      cell: (row) =>
        row.retired ? <Tag tone="neutral">Retired</Tag> : <span>{usesText(row.uses)}</span>,
    },
    { key: 'version', header: 'Version', cell: (row) => String(row.version) },
  ];

  if (bank.questions.length === 0) {
    return (
      <EmptyState title="The bank is empty" headingLevel="h2">
        <p>
          Open any application, progress report or survey form, choose a question and select Save to
          question bank. It shows here, ready to add to other forms, and its answers can then be
          compared across programmes.
        </p>
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Stats
        label="The question bank at a glance"
        items={[
          {
            label: 'Questions',
            value: String(bank.figures.saved),
            detail: 'Ready to add to a form',
          },
          {
            label: 'Asked in a form',
            value: String(bank.figures.inUse),
            detail: 'Answers can be compared',
          },
          {
            label: 'Forms using the bank',
            value: String(bank.figures.forms),
            detail: formsCount(bank.figures.forms),
          },
          {
            label: 'Retired',
            value: String(bank.figures.retired),
            detail: 'Kept for the forms that ask them',
          },
        ]}
      />
      {view.toolbar}
      {view.rows.length === 0 ? (
        <EmptyState title="No questions match" headingLevel="h2">
          <p>Try other words, or clear the search and filters.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Questions in the bank"
          captionHidden
          columns={columns}
          rows={view.rows}
          rowKey={(row) => row.id}
          sort={view.sort}
          onSortChange={view.onSortChange}
        />
      )}
      {view.pager}
    </div>
  );
}

function Bank() {
  const { state, retry } = useLoad(loadQuestionBank);
  return (
    <>
      <PageHeader
        title="Question bank"
        description="Questions saved once and asked in any application, progress report or survey form. Every form that asks one is linked to it, so its answers can be compared across programmes and years."
      />
      <WhenLoaded state={state} label="Loading the question bank" retry={retry}>
        {(bank) => <BankView bank={bank} />}
      </WhenLoaded>
    </>
  );
}

/** The funder's question bank. */
export default function QuestionBankPage() {
  const allowed = useCan('platform.questions.manage');
  return (
    <div className="flex flex-col gap-stack">
      {allowed ? (
        <Bank />
      ) : (
        <>
          <PageHeading>Question bank</PageHeading>
          <EmptyState title="You cannot open the question bank">
            <p>Ask an administrator at your funder to give you access.</p>
          </EmptyState>
        </>
      )}
    </div>
  );
}
