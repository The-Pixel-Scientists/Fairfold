// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The figures grantees sent from the portal against this framework's
// indicators, latest period first, a page at a time. The list opens on those
// waiting on someone, staff or the grantee (#291). A member who records results accepts a
// figure, which records it as a result from the grantee's report, or sends
// it back with a question. An accepted figure is listed as it was accepted.

import { apiBasePath, call, ProblemError } from '@pixel-scientists/domain/api';
import {
  Button,
  EmptyState,
  FormField,
  Link,
  LoadingState,
  LongText,
  Notice,
  Select,
  Tag,
  Textarea,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import {
  acceptFigure,
  downloadReportedEvidence,
  listReportedFigures,
  queryFigure,
} from '../contracts/index.ts';
import type {
  Framework,
  ReportedFigureList,
  ReportedShow,
  ReportedState,
} from '../contracts/index.ts';
import { FormDialog, Section } from './Page.tsx';
import { submissionPath } from './paths.ts';
import { topField } from './problems.ts';
import { formatFigure, formatPeriod } from './words.ts';

type Figure = ReportedFigureList['figures'][number];

/** What the list can show, in the words of its choice. */
const shows = {
  open: 'Waiting on someone',
  submitted: 'Waiting for you',
  queried: 'Asked the grantee',
  accepted: 'Accepted',
  all: 'Every figure',
} as const satisfies Record<ReportedShow | 'all', string>;

type Show = keyof typeof shows;

const figuresCount = (count: number) => `${String(count)} ${count === 1 ? 'figure' : 'figures'}`;

/** "3 waiting for you, 1 asked the grantee and 40 accepted". */
const countWords = (counts: ReportedFigureList['counts']) =>
  `${String(counts.submitted)} waiting for you, ${String(counts.queried)} asked the grantee and ${String(counts.accepted)} accepted`;

const stateTags = {
  submitted: { tone: 'info', words: 'Waiting for you' },
  queried: { tone: 'warning', words: 'Asked the grantee' },
  accepted: { tone: 'success', words: 'Accepted' },
} as const satisfies Record<ReportedState, { tone: string; words: string }>;

/** Where one of a figure's files downloads from, made from ids alone. */
const evidenceHref = (figureId: string, fileId: string) =>
  `${apiBasePath}${downloadReportedEvidence.path
    .replace(':figureId', encodeURIComponent(figureId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

function QuestionDialog({
  figure,
  onClose,
  onSent,
}: {
  figure: Figure;
  onClose: () => void;
  onSent: () => void;
}) {
  const [question, setQuestion] = useState(figure.question);
  const form = useSubmit(['question'], async () => {
    try {
      await call(queryFigure, { params: { figureId: figure.id }, body: { question } });
    } catch (error) {
      if (error instanceof ProblemError && error.errors.length > 0) {
        throw new ProblemError(error.status, error.detail, {
          errors: error.errors.map(({ field, message }) => ({ field: topField(field), message })),
        });
      }
      throw error;
    }
    onSent();
  });
  return (
    <FormDialog
      title="Ask the grantee about this figure"
      description="The grantee sees your question beside the figure, and can change it and send it again."
      submit="Send question"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="question"
        label="Your question"
        hint="Do not name anyone."
        error={form.errorFor('question')}
      >
        <Textarea
          rows={4}
          value={question}
          onChange={(event) => {
            setQuestion(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

/** Grantees' figures for the framework, with accept and ask for a member who may record results. */
export function ReportedSection({
  framework,
  canChange,
  accepted,
}: {
  framework: Framework;
  canChange: boolean;
  /** Called once a figure is accepted, so progress and results read it. */
  accepted: () => Promise<void>;
}) {
  const [figures, setFigures] = useState<Figure[] | null>(null);
  const [counts, setCounts] = useState<ReportedFigureList['counts'] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [show, setShow] = useState<Show>('open');
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<Figure | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const canReadGrants = useCan('grants.applications.read');
  const words = (error: unknown) =>
    error instanceof ProblemError ? error.detail : 'Something went wrong. Try again.';

  useEffect(() => {
    let current = true;
    call(listReportedFigures, {
      query: { frameworkId: framework.id, ...(show === 'all' ? {} : { state: show }) },
    }).then(
      (list) => {
        if (!current) return;
        setFigures(list.figures);
        setCounts(list.counts);
        setNext(list.nextCursor);
        setProblem(null);
      },
      (error: unknown) => {
        if (current) setProblem(words(error));
      },
    );
    return () => {
      current = false;
    };
  }, [framework.id, reads, show]);

  async function more() {
    if (next === null) return;
    try {
      const list = await call(listReportedFigures, {
        query: {
          frameworkId: framework.id,
          ...(show === 'all' ? {} : { state: show }),
          cursor: next,
        },
      });
      setFigures((shown) => [...(shown ?? []), ...list.figures]);
      setCounts(list.counts);
      setNext(list.nextCursor);
    } catch (error) {
      setProblem(words(error));
    }
  }

  const total =
    counts === null
      ? 0
      : show === 'open'
        ? counts.submitted + counts.queried
        : show === 'all'
          ? counts.submitted + counts.queried + counts.accepted
          : counts[show];

  const refresh = () => {
    setReads((count) => count + 1);
  };

  async function accept(figure: Figure) {
    setBusy(figure.id);
    try {
      await call(acceptFigure, { params: { figureId: figure.id } });
      refresh();
      await accepted();
    } catch (error) {
      setProblem(words(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Section title="Figures from grantees">
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {counts !== null && counts.submitted + counts.queried + counts.accepted > 0 && (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <FormField id="figures-show" label="Show" className="w-72">
            <Select
              value={show}
              onChange={(event) => {
                setShow(event.currentTarget.value as Show);
              }}
            >
              {(Object.entries(shows) as [Show, string][]).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </FormField>
          <p className="text-body text-muted" role="status">
            {figures === null || figures.length >= total
              ? `${figuresCount(total)} shown. Of every figure, ${countWords(counts)}.`
              : `The latest ${String(figures.length)} of ${figuresCount(total)} shown. Of every figure, ${countWords(counts)}.`}
          </p>
        </div>
      )}
      {figures === null ? (
        problem === null && <LoadingState label="Loading grantees' figures" />
      ) : figures.length === 0 &&
        counts !== null &&
        counts.submitted + counts.queried + counts.accepted > 0 ? (
        <p className="text-body text-muted">
          {show === 'open'
            ? 'Nothing is waiting on anyone. Choose Every figure to see those accepted.'
            : 'No figures match.'}
        </p>
      ) : figures.length === 0 ? (
        <EmptyState title="No figures from grantees yet">
          <p>
            Grantees report figures from the portal once their award is released: for the indicators
            their programme has a target for, and wherever a progress report asks for one.
          </p>
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y divide-divider rounded-lg border border-divider bg-surface">
          {figures.map((figure) => {
            const indicator = framework.indicators[figure.indicatorId];
            const tag = stateTags[figure.state];
            const label = `${indicator?.name ?? 'An indicator'}, ${formatPeriod(figure.periodStart, figure.periodEnd)}`;
            return (
              <li key={figure.id} className="flex flex-col gap-2 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-body font-semibold text-ink">{label}</h3>
                  <Tag tone={tag.tone}>{tag.words}</Tag>
                </div>
                <p className="text-sm text-muted">
                  {figure.grant}
                  {figure.report !== null && (
                    <>
                      {', in the progress report '}
                      {canReadGrants ? (
                        <Link to={submissionPath(figure.applicationId)}>{figure.report}</Link>
                      ) : (
                        figure.report
                      )}
                    </>
                  )}
                </p>
                <p className="text-body text-ink">
                  {indicator === undefined
                    ? String(figure.value)
                    : formatFigure(indicator, figure.value)}
                </p>
                {figure.note !== '' && (
                  <LongText lines={4} label="the grantee's note" className="text-body text-ink">
                    {figure.note}
                  </LongText>
                )}
                {figure.question !== '' && (
                  <p className="whitespace-pre-line text-sm text-muted">
                    You asked: {figure.question}
                  </p>
                )}
                {figure.evidence.length > 0 && (
                  <ul role="list" className="flex flex-wrap gap-x-4 gap-y-1">
                    {figure.evidence.map((file) => (
                      <li key={file.id}>
                        <a
                          className="text-body text-ink underline decoration-current/45 underline-offset-[0.22em]"
                          href={evidenceHref(figure.id, file.id)}
                        >
                          {file.name}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                {figure.overlaps.length > 0 && (
                  <Notice tone="warning" title="Some of these dates are reported already">
                    <ul role="list">
                      {figure.overlaps.map((other, index) => (
                        <li key={index}>
                          {`${
                            indicator === undefined
                              ? String(other.value)
                              : formatFigure(indicator, other.value)
                          } for ${formatPeriod(other.periodStart, other.periodEnd)}, ${
                            other.accepted ? 'accepted' : 'not accepted yet'
                          }`}
                        </li>
                      ))}
                    </ul>
                    Check that the same work is not counted twice before you accept this figure.
                  </Notice>
                )}
                {canChange && figure.state !== 'accepted' && (
                  <div className="flex flex-wrap gap-3">
                    <Button
                      variant="primary"
                      aria-disabled={busy === figure.id || undefined}
                      onClick={() => {
                        if (busy === null) void accept(figure);
                      }}
                    >
                      Accept{' '}
                      <span className="sr-only">
                        {label}, from {figure.grant}
                      </span>
                    </Button>
                    <Button
                      onClick={() => {
                        setAsking(figure);
                      }}
                    >
                      Ask the grantee{' '}
                      <span className="sr-only">
                        about {label}, for {figure.grant}
                      </span>
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {next !== null && (
        <div>
          <Button
            onClick={() => {
              void more();
            }}
          >
            Show more figures
          </Button>
        </div>
      )}
      {asking !== null && (
        <QuestionDialog
          figure={asking}
          onClose={() => {
            setAsking(null);
          }}
          onSent={() => {
            setAsking(null);
            refresh();
          }}
        />
      )}
    </Section>
  );
}
