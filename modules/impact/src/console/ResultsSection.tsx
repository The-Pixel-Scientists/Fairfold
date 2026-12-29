// SPDX-License-Identifier: AGPL-3.0-or-later

import { call, ProblemError } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  Dialog,
  EmptyState,
  FormField,
  Input,
  Link,
  LoadingState,
  Notice,
  SaidNotice,
  Select,
  Textarea,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { createResult, removeResult, updateResult } from '../contracts/index.ts';
import type {
  Framework,
  ProgrammeChoiceList,
  ReportChoiceList,
  Result,
  ResultPage,
  ResultSource,
} from '../contracts/index.ts';
import { figureIn, periodProblems, plainFigure, refuse } from './forms.ts';
import { saveText } from './download.ts';
import {
  exportTheResults,
  loadGrantChoices,
  loadReportChoices,
  loadResult,
  loadResults,
  MAX_GRANT_CHOICES,
} from './loaders.ts';
import type { GrantChoice } from './loaders.ts';
import { captionBox, EvidenceDialog, EvidenceFields } from './EvidenceFields.tsx';
import type { Evidence } from './EvidenceFields.tsx';
import { FormDialog, RemoveDialog, RowButton, Section } from './Page.tsx';
import { caseFiguresPath, formResponsesPath, projectPath, submissionPath } from './paths.ts';
import { naming, topField } from './problems.ts';
import {
  figureLabel,
  figureText,
  formatFigure,
  formatPeriod,
  scopeWords,
  sourceWords,
} from './words.ts';

type Row = ResultPage['results'][number];
type Programmes = ProgrammeChoiceList['programmes'];

type Grants =
  | { state: 'idle' | 'loading' }
  | { state: 'ready'; grants: readonly GrantChoice[]; more: boolean }
  | { state: 'failed'; problem: string };

/** The programme's applications, read again whenever another programme is chosen. */
function useGrantChoices(programmeId: string, wanted: boolean): Grants {
  const [found, setFound] = useState<{ programmeId: string; grants: Grants } | null>(null);
  useEffect(() => {
    if (!wanted || programmeId === '') return;
    let current = true;
    loadGrantChoices(programmeId).then(
      (loaded) => {
        if (current) setFound({ programmeId, grants: { state: 'ready', ...loaded } });
      },
      (error: unknown) => {
        if (!current) return;
        const problem =
          error instanceof ProblemError ? error.detail : 'Something went wrong. Try again.';
        setFound({ programmeId, grants: { state: 'failed', problem } });
      },
    );
    return () => {
      current = false;
    };
  }, [programmeId, wanted]);
  if (!wanted || programmeId === '') return { state: 'idle' };
  return found?.programmeId === programmeId ? found.grants : { state: 'loading' };
}

type Reports = ReportChoiceList['reports'];
const noReports: Reports = [];

/** The progress reports the chosen application has sent; none while they load or if they cannot be read. */
function useReportChoices(applicationId: string, wanted: boolean): Reports {
  const [found, setFound] = useState<{ applicationId: string; reports: Reports } | null>(null);
  useEffect(() => {
    if (!wanted || applicationId === '') return;
    let current = true;
    loadReportChoices(applicationId).then(
      ({ reports }) => {
        if (current) setFound({ applicationId, reports });
      },
      () => {
        if (current) setFound({ applicationId, reports: noReports });
      },
    );
    return () => {
      current = false;
    };
  }, [applicationId, wanted]);
  return wanted && found?.applicationId === applicationId ? found.reports : noReports;
}

/** `body.evidence.1.caption` is the caption box of the second file. */
function boxFor(field: string): string {
  const index = /^body\.evidence\.(\d+)\./.exec(field)?.[1];
  return index === undefined ? topField(field) : `evidence-${index}-caption`;
}

/**
 * Records a result or, given one, corrects its figure, note and evidence:
 * files are added, captioned and removed here. A new result may be for one programme, and may be a
 * figure from a grantee's report, which names the application it is for. On a project's page in
 * Activities it is for that project, so it asks for neither.
 */
export function ResultDialog({
  framework,
  programmes,
  scope = '',
  project,
  result,
  onClose,
  onSaved,
}: {
  framework: Framework;
  programmes: Programmes;
  /** The programme the page shows, which a new result starts with. */
  scope?: string;
  /** The charity's own project a new result is from. */
  project?: { id: string; name: string };
  result?: Result;
  onClose: () => void;
  onSaved: () => void;
}) {
  const canReadGrants = useCan('grants.applications.read');
  const offersReports =
    result === undefined && project === undefined && canReadGrants && programmes.length > 0;
  const [indicatorId, setIndicatorId] = useState(result?.indicatorId ?? '');
  const [programmeId, setProgrammeId] = useState(scope);
  const [source, setSource] = useState<ResultSource>('manual');
  const [applicationId, setApplicationId] = useState('');
  const [reportId, setReportId] = useState('');
  const reported = offersReports && source === 'monitoring_report';
  const grants = useGrantChoices(programmeId, reported);
  const reports = useReportChoices(applicationId, reported);
  const [periodStart, setPeriodStart] = useState(result?.periodStart ?? '');
  const [periodEnd, setPeriodEnd] = useState(result?.periodEnd ?? '');
  const indicator = framework.indicators[indicatorId];
  const [value, setValue] = useState(
    result === undefined || indicator === undefined ? '' : figureText(indicator, result.value),
  );
  const [note, setNote] = useState(result?.note ?? '');
  const [evidence, setEvidence] = useState<Evidence>(result?.evidence ?? []);
  const [saved] = useState(() => new Set(result?.evidence.map(({ fileId }) => fileId)));
  const [uploading, setUploading] = useState(false);

  const opened = useOpened(result);
  const form = useSubmit(
    [
      'indicatorId',
      'programmeId',
      'periodStart',
      'periodEnd',
      'source',
      'applicationId',
      'reportId',
      'value',
      'note',
      ...evidence.map((_, index) => captionBox(index)),
    ],
    naming(boxFor, async () => {
      const problems: FieldProblem[] = [];
      if (uploading) {
        problems.push({ field: 'note', message: 'Wait for the file to finish adding, then save.' });
      }
      if (indicator === undefined) {
        problems.push({ field: 'indicatorId', message: 'Choose an indicator.' });
      }
      if (result === undefined) problems.push(...periodProblems(periodStart, periodEnd));
      if (reported && programmeId === '') {
        problems.push({
          field: 'programmeId',
          message: 'Choose the programme the grant was made under.',
        });
      } else if (reported && applicationId === '') {
        problems.push({
          field: 'applicationId',
          message: 'Choose the application the report is for.',
        });
      }
      const figure = figureIn('value', indicator ?? plainFigure, value, problems);
      refuse(problems);
      if (result === undefined) {
        await call(createResult, {
          body: {
            frameworkId: framework.id,
            indicatorId,
            programmeId: programmeId === '' ? null : programmeId,
            applicationId: reported ? applicationId : null,
            reportId: reported && reportId !== '' ? reportId : null,
            projectId: project?.id ?? null,
            periodStart,
            periodEnd,
            value: figure,
            note,
            evidence,
          },
        });
      } else {
        await opened((options) =>
          call(
            updateResult,
            {
              params: { resultId: result.id },
              body: { value: figure, note, evidence },
            },
            options,
          ),
        );
      }
      onSaved();
    }),
  );

  return (
    <FormDialog
      title={result === undefined ? 'Record a result' : 'Correct result'}
      description={
        result === undefined
          ? project === undefined
            ? 'A result is the figure you measured for an indicator over a period.'
            : `What ${project.name} achieved for an indicator over a period.`
          : `${indicator?.name ?? ''}, ${formatPeriod(result.periodStart, result.periodEnd)}, ${scopeWords(result.programmeId, programmes)}`
      }
      submit={result === undefined ? 'Record result' : 'Save result'}
      form={form}
      onClose={onClose}
    >
      {result === undefined && (
        <>
          <FormField id="indicatorId" label="Indicator" error={form.errorFor('indicatorId')}>
            <Select
              value={indicatorId}
              onChange={(event) => {
                setIndicatorId(event.currentTarget.value);
              }}
            >
              <option value="">Choose an indicator</option>
              {Object.entries(framework.indicators).map(([id, { name }]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </FormField>
          {project === undefined && programmes.length > 0 && (
            <FormField
              id="programmeId"
              label="Programme"
              hint="Choose all programmes for a figure about your funding as a whole."
              error={form.errorFor('programmeId')}
            >
              <Select
                value={programmeId}
                onChange={(event) => {
                  setProgrammeId(event.currentTarget.value);
                  setApplicationId('');
                  setReportId('');
                }}
              >
                <option value="">All programmes</option>
                {programmes.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="periodStart" label="Period starts" error={form.errorFor('periodStart')}>
              <Input
                type="date"
                value={periodStart}
                onChange={(event) => {
                  setPeriodStart(event.currentTarget.value);
                }}
              />
            </FormField>
            <FormField id="periodEnd" label="Period ends" error={form.errorFor('periodEnd')}>
              <Input
                type="date"
                value={periodEnd}
                onChange={(event) => {
                  setPeriodEnd(event.currentTarget.value);
                }}
              />
            </FormField>
          </div>
          {offersReports && (
            <FormField
              id="source"
              label="Where the figure came from"
              error={form.errorFor('source')}
            >
              <Select
                value={source}
                onChange={(event) => {
                  setSource(event.currentTarget.value as ResultSource);
                }}
              >
                <option value="manual">{sourceWords.manual}</option>
                <option value="monitoring_report">{sourceWords.monitoring_report}</option>
              </Select>
            </FormField>
          )}
          {reported && (
            <FormField
              id="applicationId"
              label="Application the report is for"
              hint={
                programmeId === ''
                  ? 'Choose a programme above to list its applications.'
                  : grants.state === 'loading'
                    ? 'Loading the applications.'
                    : grants.state === 'failed'
                      ? grants.problem
                      : grants.state === 'ready' && grants.grants.length === 0
                        ? 'This programme has no submitted applications yet.'
                        : grants.state === 'ready' && grants.more
                          ? `The latest ${String(MAX_GRANT_CHOICES)} applications are listed.`
                          : undefined
              }
              error={form.errorFor('applicationId')}
            >
              <Select
                value={applicationId}
                onChange={(event) => {
                  setApplicationId(event.currentTarget.value);
                  setReportId('');
                }}
              >
                <option value="">Choose an application</option>
                {grants.state === 'ready' &&
                  grants.grants.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
              </Select>
            </FormField>
          )}
          {reports.length > 0 && (
            <FormField
              id="reportId"
              label="Progress report it was in"
              optional
              error={form.errorFor('reportId')}
            >
              <Select
                value={reportId}
                onChange={(event) => {
                  setReportId(event.currentTarget.value);
                }}
              >
                <option value="">None of these</option>
                {reports.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
        </>
      )}
      <FormField id="value" label={figureLabel('Result', indicator)} error={form.errorFor('value')}>
        <Input
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(event) => {
            setValue(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="note"
        label="Note"
        optional
        hint="How you measured it, or anything a reader should know."
        error={form.errorFor('note')}
      >
        <Textarea
          rows={3}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
      <EvidenceFields
        resultId={result?.id}
        saved={saved}
        evidence={evidence}
        onChange={setEvidence}
        errorFor={form.errorFor}
        onBusy={setUploading}
      />
    </FormDialog>
  );
}

/** Reads the whole result, with its note and evidence, before it can be corrected. */
function CorrectResult({
  framework,
  programmes,
  resultId,
  onClose,
  onSaved,
}: {
  framework: Framework;
  programmes: Programmes;
  resultId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    loadResult(resultId).then(setResult, (error: unknown) => {
      setProblem(error instanceof ProblemError ? error.detail : 'Something went wrong. Try again.');
    });
  }, [resultId]);
  if (result !== null) {
    return (
      <ResultDialog
        framework={framework}
        programmes={programmes}
        result={result}
        onClose={onClose}
        onSaved={onSaved}
      />
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Correct result"
      actions={<Button onClick={onClose}>Cancel</Button>}
    >
      {problem === null ? (
        <LoadingState label="Loading the result" />
      ) : (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

type Open = { kind: 'new' } | { kind: 'correct' | 'remove' | 'evidence'; row: Row } | null;

/**
 * A framework's results, latest period first a page at a time, for the
 * programme the page shows or for all, with a way to record, correct and
 * remove them for a member who may.
 */
export function ResultsSection({
  framework,
  programmes,
  programmeId,
  canChange,
  changed,
}: {
  framework: Framework;
  programmes: Programmes;
  /** The programme the page shows; empty for every programme. */
  programmeId: string;
  canChange: boolean;
  /** Called after a result is recorded, corrected or removed, so the progress can be read again. */
  changed: () => Promise<void>;
}) {
  const [indicatorId, setIndicatorId] = useState('');
  const [rows, setRows] = useState<readonly Row[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [taking, setTaking] = useState(false);
  const [taken, setTaken] = useState<string | null>(null);
  /** Why the download failed. It is not a result, so it does not wear the tick. */
  const [notTaken, setNotTaken] = useState<string | null>(null);
  const canReadGrants = useCan('grants.applications.read');
  const canReadProjects = useCan('dca.records.read');
  const canReadResponses = useCan('forms.responses.read');
  const canReadCaseFigures = useCan('cases.figures.read');

  const [reads, setReads] = useState(0);
  const refresh = () => {
    setReads((count) => count + 1);
  };
  const words = (error: unknown) =>
    error instanceof ProblemError ? error.detail : 'Something went wrong. Try again.';

  // Reads the first page again for another indicator, or after a change, keeping the rows shown until it arrives.
  useEffect(() => {
    let current = true;
    loadResults(framework.id, indicatorId, programmeId, null).then(
      (page) => {
        if (!current) return;
        setRows(page.results);
        setNext(page.nextCursor);
        setProblem(null);
      },
      (error: unknown) => {
        if (current) setProblem(words(error));
      },
    );
    return () => {
      current = false;
    };
  }, [framework.id, indicatorId, programmeId, reads]);

  async function showMore(cursor: string) {
    setMore(true);
    try {
      const page = await loadResults(framework.id, indicatorId, programmeId, cursor);
      setRows((before) => [...(before ?? []), ...page.results]);
      setNext(page.nextCursor);
    } catch (error) {
      setProblem(words(error));
    } finally {
      setMore(false);
    }
  }

  /** Saves the results the section shows as CSV, and says how many went in. */
  async function download() {
    setTaking(true);
    setTaken(null);
    setNotTaken(null);
    try {
      const file = await exportTheResults(framework.id, indicatorId, programmeId);
      saveText(file.filename, file.csv, 'text/csv');
      const count = `${formatNumber(file.count)} ${file.count === 1 ? 'result' : 'results'}`;
      setTaken(
        file.truncated
          ? `Downloaded the latest ${count}, the most one file holds.${indicatorId === '' ? ' Choose one indicator to take out the rest.' : ''}`
          : `Downloaded ${count}.`,
      );
    } catch (error) {
      setNotTaken(words(error));
    } finally {
      setTaking(false);
    }
  }

  const close = () => {
    setOpen(null);
  };
  const saved = async () => {
    close();
    refresh();
    await changed();
  };

  const nameOf = (row: Row) => framework.indicators[row.indicatorId]?.name ?? '';
  const columns: readonly Column<Row>[] = [
    {
      key: 'indicator',
      header: 'Indicator',
      rowHeader: true,
      // The programme sits under the indicator, as its outcome does under Progress, so the table fits the page.
      cell: (row) =>
        programmes.length > 0 ? (
          <span className="flex min-w-48 max-w-72 flex-col wrap-anywhere whitespace-normal">
            {nameOf(row)}
            <span className="text-sm font-normal text-muted">
              {scopeWords(row.programmeId, programmes)}
            </span>
          </span>
        ) : (
          nameOf(row)
        ),
    },
    {
      key: 'period',
      header: 'Period',
      cell: (row) => formatPeriod(row.periodStart, row.periodEnd),
    },
    {
      key: 'value',
      header: 'Result',
      align: 'end',
      cell: (row) => {
        const indicator = framework.indicators[row.indicatorId];
        return indicator === undefined ? row.value : formatFigure(indicator, row.value);
      },
    },
    {
      key: 'source',
      header: 'Source',
      cell: (row) => {
        const from =
          row.applicationId !== null && canReadGrants
            ? { path: submissionPath(row.applicationId), what: 'the application' }
            : row.projectId !== null && canReadProjects
              ? { path: projectPath(row.projectId), what: 'the project' }
              : row.formId !== null && canReadResponses
                ? { path: formResponsesPath(row.formId), what: 'the responses' }
                : row.caseServiceId !== null && canReadCaseFigures
                  ? { path: caseFiguresPath(row.caseServiceId), what: 'the figures' }
                  : null;
        const words = row.report ?? row.form ?? row.caseService ?? sourceWords[row.source];
        return from === null ? (
          words
        ) : (
          <Link to={from.path}>
            {words}
            <span className="sr-only">
              , {from.what} for {nameOf(row)}, {formatPeriod(row.periodStart, row.periodEnd)}
            </span>
          </Link>
        );
      },
    },
    // Shown once a listed result has a file, so a funder that attaches none has no column of noughts.
    ...((rows ?? []).some((row) => row.evidenceCount > 0)
      ? [
          {
            key: 'evidence',
            header: 'Evidence',
            align: 'end' as const,
            cell: (row: Row) =>
              row.evidenceCount === 0 ? (
                'None'
              ) : (
                <RowButton
                  label={row.evidenceCount === 1 ? '1 file' : `${String(row.evidenceCount)} files`}
                  target={`for the result for ${nameOf(row)}, ${formatPeriod(row.periodStart, row.periodEnd)}`}
                  onClick={() => {
                    setOpen({ kind: 'evidence', row });
                  }}
                />
              ),
          },
        ]
      : []),
    ...(canChange
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Row) => {
              const name = `result for ${nameOf(row)}, ${formatPeriod(row.periodStart, row.periodEnd)}`;
              return (
                <span className="flex gap-1">
                  <RowButton
                    label="Correct"
                    target={name}
                    onClick={() => {
                      setOpen({ kind: 'correct', row });
                    }}
                  />
                  <RowButton
                    label="Remove"
                    target={name}
                    onClick={() => {
                      setOpen({ kind: 'remove', row });
                    }}
                  />
                </span>
              );
            },
          },
        ]
      : []),
  ];

  const hasIndicators = Object.keys(framework.indicators).length > 0;
  return (
    <Section
      title="Results"
      action={
        canChange &&
        hasIndicators && (
          <Button
            onClick={() => {
              setOpen({ kind: 'new' });
            }}
          >
            Record a result
          </Button>
        )
      }
    >
      {hasIndicators && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-full max-w-sm">
            <FormField id="results-indicator" label="Show results for">
              <Select
                value={indicatorId}
                onChange={(event) => {
                  setRows(null);
                  setIndicatorId(event.currentTarget.value);
                }}
              >
                <option value="">All indicators</option>
                {Object.entries(framework.indicators).map(([id, { name }]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          {rows !== null && rows.length > 0 && (
            <Button
              aria-disabled={taking || undefined}
              onClick={() => {
                if (taking) return;
                void download();
              }}
            >
              {taking ? 'Preparing the file' : 'Download results'}
            </Button>
          )}
        </div>
      )}
      <SaidNotice>{taken ?? ''}</SaidNotice>
      {notTaken !== null && (
        <div role="alert">
          <Notice tone="danger" title={notTaken} />
        </div>
      )}
      {problem !== null ? (
        <EmptyState
          title="We could not load the results"
          action={
            <Button
              onClick={() => {
                setRows(null);
                setProblem(null);
                refresh();
              }}
            >
              Try again
            </Button>
          }
        >
          <p>{problem}</p>
        </EmptyState>
      ) : rows === null ? (
        <LoadingState label="Loading results" className="rounded-lg bg-surface" />
      ) : rows.length === 0 ? (
        <EmptyState title="No results yet">
          <p>
            {!hasIndicators
              ? 'Add an indicator to the framework first. Then you can record results for it.'
              : canChange
                ? 'Record a result when you have measured an indicator for a period. Progress towards each target updates as you add them.'
                : 'Results appear here once someone who records results adds them.'}
          </p>
        </EmptyState>
      ) : (
        <>
          <DataTable
            caption="Results by indicator"
            captionHidden
            columns={columns}
            rows={rows}
            rowKey={(row) => row.id}
          />
          {next !== null && (
            <div>
              <Button
                aria-disabled={more || undefined}
                onClick={() => {
                  if (more) return;
                  void showMore(next);
                }}
              >
                Show more results
              </Button>
            </div>
          )}
        </>
      )}
      {open?.kind === 'new' && (
        <ResultDialog
          framework={framework}
          programmes={programmes}
          scope={programmeId}
          onClose={close}
          onSaved={() => void saved()}
        />
      )}
      {open?.kind === 'correct' && (
        <CorrectResult
          framework={framework}
          programmes={programmes}
          resultId={open.row.id}
          onClose={close}
          onSaved={() => void saved()}
        />
      )}
      {open?.kind === 'evidence' && (
        <EvidenceDialog
          resultId={open.row.id}
          title={`${nameOf(open.row)}, ${formatPeriod(open.row.periodStart, open.row.periodEnd)}`}
          onClose={close}
        />
      )}
      {open?.kind === 'remove' && (
        <RemoveDialog
          title="Remove this result?"
          description={`${nameOf(open.row)}, ${formatPeriod(open.row.periodStart, open.row.periodEnd)}. Only remove a result that was recorded by mistake.`}
          submit="Remove result"
          onClose={close}
          action={async () => {
            await call(removeResult, { params: { resultId: open.row.id } });
            await saved();
          }}
        />
      )}
    </Section>
  );
}
