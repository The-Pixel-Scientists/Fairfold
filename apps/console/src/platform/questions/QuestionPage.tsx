// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One question in the bank (issue 196): where it is asked, the answers each
// form has had side by side, and its wording, which can be improved. What
// it asks and how it is answered stay as saved, so every answer to it can be
// counted together. Totals only: never one person's answer.

import { formatNumber, formatMoney } from '@pixel-scientists/domain/platform';
import type {
  BankQuestion,
  BankQuestionDetail,
  QuestionUse,
} from '@pixel-scientists/domain/platform/questions';
import {
  PermittedLink,
  AccessAdvice,
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  PageHeading,
  Panel,
  Stats,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useParams,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { kindOf, typeLabel } from '@pixel-scientists/ui/form-builder';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { asProblemText } from './problem.ts';
import { changeQuestion, loadBankQuestion, restoreQuestion, retireQuestion } from './loaders.ts';
import { QUESTION_BANK_PATH } from './paths.ts';
import { answeredText, usesOf, usesText } from './words.ts';

const kindWords: Record<QuestionUse['kind'], string> = {
  application: 'Application form',
  report: 'Progress report form',
  survey: 'Survey',
};

/** Where each kind of form is edited, in the funder's address. */
const formPath = (use: QuestionUse) =>
  use.kind === 'application'
    ? `/rounds/${use.id}`
    : use.kind === 'report'
      ? `/rounds/${use.id}/report-form`
      : `/forms/${use.id}`;

/** What opens each kind of form. The question bank's keeper does not always hold it, and then the form's name is not a link. */
const formPermission: Record<QuestionUse['kind'], string> = {
  application: 'grants.programmes.manage',
  report: 'grants.programmes.manage',
  survey: 'forms.forms.manage',
};

const percent = (count: number, of: number) =>
  of === 0 ? '0%' : `${String(Math.round((count / of) * 100))}%`;

function amount(question: BankQuestion['question'], value: number, average = false): string {
  if (question.type === 'currency') {
    return formatMoney({ amountMinor: Math.round(value), currency: question.currency });
  }
  // Averages to one place, so a column of them lines up (15.6, 15.8, not 15.56, 15.8).
  return formatNumber(
    value,
    average ? { minimumFractionDigits: 1, maximumFractionDigits: 1 } : { maximumFractionDigits: 2 },
  );
}

/** One option's share of a form's answers, as a figure and a bar. */
function Share({ count, of }: { count: number; of: number }) {
  const width = of === 0 ? 0 : Math.round((count / of) * 100);
  return (
    <span className="flex min-w-24 flex-col gap-1">
      <span className="tabular-nums">
        <span className="font-medium text-ink">{percent(count, of)}</span>{' '}
        <span className="text-sm text-muted">({formatNumber(count)})</span>
      </span>
      <span
        aria-hidden="true"
        className="forced-outline h-1.5 w-full overflow-hidden rounded-full bg-divider"
      >
        <span
          className="forced-mark block h-full rounded-full bg-accent"
          style={{ width: `${String(width)}%` }}
        />
      </span>
    </span>
  );
}

function Compared({ detail }: { detail: BankQuestionDetail }) {
  const { question } = detail.question;
  const uses = detail.usedIn;
  const options = uses.find((use) => use.options !== null)?.options ?? null;
  const summed = uses.some((use) => use.total !== null);
  const hidden = (use: QuestionUse) =>
    use.figures ? null : <span className="text-sm text-muted">You cannot read these answers</span>;

  const columns: Column<QuestionUse>[] = [
    {
      key: 'form',
      header: 'Form',
      rowHeader: true,
      cell: (use) => (
        <span className="block min-w-48 max-w-sm whitespace-normal">
          <span className="block text-xs font-medium tracking-wide text-muted uppercase">
            {kindWords[use.kind]}
          </span>
          <PermittedLink permission={formPermission[use.kind]} to={formPath(use)}>
            {use.title}
          </PermittedLink>
          {use.programme !== null && (
            <span className="block text-sm text-muted">{use.programme}</span>
          )}
        </span>
      ),
    },
    {
      key: 'answered',
      header: 'Answered',
      align: 'end',
      cell: (use) => hidden(use) ?? formatNumber(use.answered),
    },
    ...(options ?? []).map((option): Column<QuestionUse> => ({
      key: `option-${option.value}`,
      header: option.label,
      cell: (use) => {
        if (!use.figures) return '';
        const count = use.options?.find((item) => item.value === option.value)?.count ?? 0;
        return <Share count={count} of={use.answered} />;
      },
    })),
    ...(summed
      ? [
          {
            key: 'total',
            header: 'Total',
            align: 'end' as const,
            cell: (use: QuestionUse) =>
              use.figures && use.total !== null ? amount(question, use.total) : '',
          },
          {
            key: 'average',
            header: 'Average',
            align: 'end' as const,
            cell: (use: QuestionUse) =>
              use.figures && use.total !== null && use.answered > 0
                ? amount(question, use.total / use.answered, true)
                : '',
          },
        ]
      : []),
  ];

  if (uses.length === 0) {
    return (
      <EmptyState title="No form asks this question yet" headingLevel="h2">
        <p>
          In any application, progress report or survey form, select Add from question bank and
          choose it. Each form that asks it shows here with its answers.
        </p>
      </EmptyState>
    );
  }
  return (
    <section aria-labelledby="compared" className="flex flex-col gap-3">
      <h2 id="compared" className="text-lg font-semibold tracking-tight text-ink">
        Answers compared
      </h2>
      <p className="max-w-prose text-body text-muted">
        {options === null && !summed
          ? 'How many answered in each form. This kind of question is counted, not totalled.'
          : 'Submitted answers only, as totals. Questions whose answers are seen only in totals elsewhere, or are special category, show how many answered and nothing more.'}
      </p>
      <DataTable
        caption="Answers compared across forms"
        captionHidden
        columns={columns}
        rows={uses}
        rowKey={(use) => `${use.kind}-${use.id}`}
      />
    </section>
  );
}

function Wording({
  question,
  onSaved,
}: {
  question: BankQuestion;
  onSaved: (question: BankQuestion) => void;
}) {
  const opened = useOpened(question);
  const [label, setLabel] = useState(question.question.label);
  const [hint, setHint] = useState(question.question.hint ?? '');
  const [topic, setTopic] = useState(question.topic ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const choices =
    'options' in question.question ? question.question.options.map((item) => item.label) : [];

  return (
    <Panel title="Wording">
      <p className="text-body text-muted">
        Improve the wording, hint or topic here. Forms that already ask it keep their own copy;
        forms it is added to from now on get the new wording. What it asks and how it is answered
        stay as saved, so its answers can always be compared.
      </p>
      <dl className="flex flex-col gap-1 text-body">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted">Type</dt>
          <dd className="text-ink">{typeLabel(kindOf(question.question))}</dd>
        </div>
        {choices.length > 0 && (
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted">Choices</dt>
            <dd className="text-ink">{choices.join(', ')}</dd>
          </div>
        )}
      </dl>
      {question.retired ? (
        <p className="text-body text-muted">Restore the question to change its wording.</p>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            if (label.trim() === '') {
              setMessage({ ok: false, text: 'Enter the question.' });
              return;
            }
            setBusy(true);
            setMessage(null);
            const body = {
              label: label.trim(),
              hint: hint.trim() === '' ? null : hint.trim(),
              topic: topic.trim() === '' ? null : topic.trim(),
            };
            opened((options) => changeQuestion(question.id, body, options)).then(
              (saved) => {
                setBusy(false);
                setMessage({ ok: true, text: `Saved as version ${String(saved.version)}.` });
                onSaved(saved);
              },
              (error: unknown) => {
                setBusy(false);
                setMessage({ ok: false, text: asProblemText(error) });
              },
            );
          }}
        >
          <FormField id="bank-label" label="Question">
            <Input
              value={label}
              maxLength={500}
              onChange={(event) => {
                setLabel(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField id="bank-hint" label="Hint" optional>
            <Textarea
              rows={2}
              value={hint}
              maxLength={1000}
              onChange={(event) => {
                setHint(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField id="bank-question-topic" label="Topic" optional>
            <Input
              value={topic}
              maxLength={80}
              onChange={(event) => {
                setTopic(event.currentTarget.value);
              }}
            />
          </FormField>
          {message !== null && (
            <p
              role={message.ok ? 'status' : 'alert'}
              className={message.ok ? 'text-body text-success' : 'text-body text-danger'}
            >
              {message.text}
            </p>
          )}
          <Button
            type="submit"
            variant="primary"
            className="self-start"
            aria-disabled={busy || undefined}
          >
            Save wording
          </Button>
        </form>
      )}
    </Panel>
  );
}

function QuestionView({ loaded }: { loaded: BankQuestionDetail }) {
  const [question, setQuestion] = useState(loaded.question);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const answered = loaded.usedIn
    .filter((use) => use.figures)
    .reduce((sum, use) => sum + use.answered, 0);

  const toggle = () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    (question.retired ? restoreQuestion : retireQuestion)(question.id).then(
      (next) => {
        setBusy(false);
        setQuestion(next);
      },
      (error: unknown) => {
        setBusy(false);
        setProblem(asProblemText(error));
      },
    );
  };

  return (
    <>
      <PageHeader
        title={question.question.label}
        breadcrumbs={[{ label: 'Question bank', to: QUESTION_BANK_PATH }, { label: 'Question' }]}
        eyebrow={
          <>
            <span>{typeLabel(kindOf(question.question))}</span>
            {question.topic !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{question.topic}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>Version {question.version}</span>
            {question.retired && <Tag tone="neutral">Retired</Tag>}
          </>
        }
        description={question.question.hint}
        actions={
          <Button aria-disabled={busy || undefined} onClick={toggle}>
            {question.retired ? 'Restore to the bank' : 'Retire'}
          </Button>
        }
      />
      {problem !== null && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <Stats
        label="This question at a glance"
        items={[
          { label: 'Asked in', value: String(usesOf(question)), detail: usesText(question.uses) },
          {
            label: 'Answers',
            value: formatNumber(answered),
            detail: answeredText(answered),
          },
          {
            label: 'Programmes',
            value: String(
              new Set(
                loaded.usedIn.flatMap((use) => (use.programme === null ? [] : [use.programme])),
              ).size,
            ),
            detail: 'With a form that asks it',
          },
          {
            label: 'Status',
            value: question.retired ? 'Retired' : 'In the bank',
            detail: question.retired ? 'Forms that ask it keep it' : 'Ready to add to a form',
          },
        ]}
      />
      {/* The comparison has a column per choice: give it the full width until
          the screen is wide enough to keep the wording beside it. */}
      <div className="grid items-start gap-6 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Compared detail={loaded} />
        {/* A question that is restored is opened afresh, as it is now. */}
        <Wording
          key={question.retired ? 'retired' : 'asked'}
          question={question}
          onSaved={setQuestion}
        />
      </div>
    </>
  );
}

function Detail({ questionId }: { questionId: string }) {
  const { state, retry } = useLoad(loadBankQuestion, questionId);
  return (
    <WhenLoaded state={state} label="Loading the question" retry={retry}>
      {(detail) => <QuestionView loaded={detail} />}
    </WhenLoaded>
  );
}

/** One question in the funder's question bank. */
export default function QuestionPage() {
  const allowed = useCan('platform.questions.manage');
  const { questionId } = useParams();
  return (
    <div className="flex flex-col gap-stack">
      {allowed && questionId !== undefined ? (
        <Detail questionId={questionId} />
      ) : (
        <>
          <PageHeading>Question bank</PageHeading>
          <EmptyState title="You cannot open the question bank">
            <AccessAdvice />
          </EmptyState>
        </>
      )}
    </div>
  );
}
