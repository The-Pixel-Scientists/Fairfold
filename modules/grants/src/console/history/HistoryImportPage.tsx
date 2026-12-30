// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One import of grants history (#215). The file is read here and sent a
// page at a time: first to be checked, which keeps every row's problems and
// loads nothing, then to be loaded, which loads every row that is ready. A
// row loads once however often its page is sent, so a page closed halfway
// loses nothing: choose the file again and carry on.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  FormField,
  Input,
  Meter,
  Notice,
  PageHeader,
  Panel,
  PermittedLink,
  Select,
  Stats,
  Tag,
  WhenLoaded,
  asProblem,
  useLoad,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { fileWords } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';

import {
  checkHistoryRows,
  historyFieldLabels,
  historyKindLabels,
  historyPages,
  historyProblemText,
  historyRowStates,
  loadHistoryRows as loadRoute,
  mappedHeadings,
  readHistoryFile,
} from '../../contracts/index.ts';
import type {
  HistoryImport,
  HistoryKind,
  HistoryRow,
  HistoryRowState,
} from '../../contracts/index.ts';
import { grantPath } from '../finance/paths.ts';
import { useParam } from '../programme/Page.tsx';
import { HistoryGuard } from './Guard.tsx';
import {
  count,
  HISTORY_PATH,
  historyStateTones,
  historyStateWords,
  keepFile,
  keptFile,
  loadHistoryImport,
  loadHistoryRows,
  type ChosenFile,
} from './words.ts';

/** A file picker. */
function FilePicker(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <Input {...props} type="file" />;
}

type Run = 'check' | 'load';

interface Progress {
  readonly run: Run;
  readonly done: number;
  readonly total: number;
}

const runWords: Record<Run, { label: string; done: string }> = {
  check: { label: 'Rows checked', done: 'Every row is checked.' },
  load: { label: 'Rows sent to load', done: 'Every row that was ready is loaded.' },
};

/** The file, and the two runs over it. */
function FileStep({
  summary,
  onChange,
}: {
  summary: HistoryImport;
  onChange: (next: HistoryImport) => void;
}) {
  const [file, setFile] = useState<ChosenFile | null>(() => keptFile(summary.id));
  const [progress, setProgress] = useState<Progress | null>(null);
  const [problem, setProblem] = useState('');
  const stop = useRef<AbortController | null>(null);
  const started = useRef(false);
  const running = progress !== null && progress.done < progress.total;

  async function go(run: Run, chosen: ChosenFile) {
    const controller = new AbortController();
    stop.current = controller;
    const stopped = () => controller.signal.aborted;
    setProblem('');
    const total = chosen.rows.length;
    setProgress({ run, done: 0, total });
    const route = run === 'check' ? checkHistoryRows : loadRoute;
    for (const page of historyPages(chosen, summary.mapping)) {
      if (stopped()) break;
      try {
        const next = await call(route, { params: { importId: summary.id }, body: page });
        if (stopped()) break;
        onChange(next.import);
        setProgress({ run, done: page.rows.at(-1)?.row ?? total, total });
      } catch (error: unknown) {
        if (stopped()) break;
        setProblem(
          `${asProblem(error)?.detail ?? 'A page of rows could not be sent.'} Start again to carry on: rows already ${run === 'check' ? 'checked' : 'loaded'} are kept.`,
        );
        setProgress(null);
        stop.current = null;
        return;
      }
    }
    stop.current = null;
  }

  // A file chosen as the import started is checked straight away.
  useEffect(() => {
    if (started.current || file === null || summary.counts.unchecked < summary.rows) return;
    started.current = true;
    void go('check', file);
  });

  const ready = summary.counts.ready;
  return (
    <Panel title="The file" headingLevel="h2">
      <div className="flex flex-col gap-4">
        {file === null ? (
          <>
            <p className="text-body text-muted">
              Choose the file again to check or load it. Rows already loaded are never loaded twice.
            </p>
            <FormField id="history-file-again" label="CSV file">
              <FilePicker
                accept=".csv,text/csv"
                onChange={(event) => {
                  const picked = event.currentTarget.files?.[0];
                  if (picked === undefined) return;
                  void fileWords(picked).then((text) => {
                    const read = readHistoryFile(text);
                    if ('refusal' in read) {
                      setProblem(read.refusal);
                      return;
                    }
                    const absent = mappedHeadings(summary.mapping).filter(
                      (heading) => !read.headings.includes(heading),
                    );
                    if (absent.length > 0) {
                      setProblem(
                        `This file has no column headed ${absent.join(', ')}. Choose the file this import was started with.`,
                      );
                      return;
                    }
                    setProblem('');
                    const chosen = { ...read, name: picked.name };
                    keepFile(summary.id, chosen);
                    setFile(chosen);
                  });
                }}
              />
            </FormField>
          </>
        ) : (
          <p className="text-body">
            <strong>{file.name}</strong>: {count(file.rows.length)}{' '}
            {file.rows.length === 1 ? 'row' : 'rows'}.
          </p>
        )}
        {problem !== '' && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
        {file !== null && (
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={running}
              onClick={() => {
                void go('check', file);
              }}
            >
              Check every row
            </Button>
            <Button
              variant="primary"
              disabled={running || summary.counts.unchecked + ready === 0}
              onClick={() => {
                void go('load', file);
              }}
            >
              {summary.counts.unchecked > 0
                ? 'Check and load the rows that are ready'
                : `Load ${count(ready)} ready row${ready === 1 ? '' : 's'}`}
            </Button>
            {running && (
              <Button
                variant="quiet"
                onClick={() => {
                  stop.current?.abort();
                  setProgress(null);
                }}
              >
                Stop
              </Button>
            )}
          </div>
        )}
        {progress !== null && (
          <div className="flex flex-col gap-2">
            <Meter
              label={runWords[progress.run].label}
              value={progress.done}
              max={Math.max(progress.total, 1)}
              valueText={`${count(progress.done)} of ${count(progress.total)}`}
              tone={progress.done >= progress.total ? 'success' : 'accent'}
            />
            {progress.done >= progress.total && (
              <p role="status" className="text-body text-muted">
                {runWords[progress.run].done}
                {summary.counts.problem > 0 &&
                  ` ${count(summary.counts.problem)} row${summary.counts.problem === 1 ? ' has' : 's have'} a problem: fix them in the file and check it again.`}
              </p>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

function RowsTable({
  importId,
  kind,
  version,
}: {
  importId: string;
  kind: HistoryKind;
  version: number;
}) {
  const [state, setState] = useState<HistoryRowState | ''>('problem');
  const [more, setMore] = useState<{
    key: string;
    rows: readonly HistoryRow[];
    next: number | null;
  } | null>(null);
  const key = `${importId}|${state}|${String(version)}`;
  const { state: loaded, retry } = useLoad(loadRowsByKey, key);
  const columns: readonly Column<HistoryRow>[] = [
    // The row the spreadsheet shows it on, blank rows above it counted: from the file where it
    // is in hand, else as kept with the row. A row kept before that was has neither: the
    // headings are the file's first row, so its first row of history is row 2.
    {
      key: 'row',
      header: 'Row',
      align: 'end',
      cell: (row) => count(keptFile(importId)?.lines[row.row - 1] ?? row.line ?? row.row + 1),
    },
    {
      key: 'reference',
      header: 'Reference',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-32 break-all whitespace-normal">{row.reference ?? '-'}</span>
      ),
    },
    {
      key: 'state',
      header: 'State',
      cell: (row) => <Tag tone={historyStateTones[row.state]}>{historyStateWords[row.state]}</Tag>,
    },
    {
      key: 'detail',
      header: 'Detail',
      cell: (row) => (
        <div className="flex min-w-60 flex-col gap-1 whitespace-normal">
          {row.application !== null && (
            <PermittedLink permission="grants.applications.read" to={grantPath(row.application.id)}>
              {row.application.name || 'The application'}
            </PermittedLink>
          )}
          {row.state === 'ready' && kind === 'applications' && row.application !== null && (
            <span>
              Loading the row adds the decision, which this application does not have yet.
            </span>
          )}
          {row.problems.length > 0 && (
            <ul className="flex flex-col gap-1">
              {row.problems.map((item) => (
                <li key={`${item.field}-${item.code}`}>{historyProblemText(item)}</li>
              ))}
            </ul>
          )}
          {row.application === null && row.problems.length === 0 && (
            <span className="text-muted">No problems</span>
          )}
        </div>
      ),
    },
  ];
  return (
    <Panel
      title="Rows"
      actions={
        <FormField id="rows-state" label="Show" className="min-w-48">
          <Select
            value={state}
            onChange={(event) => {
              setState(event.currentTarget.value as HistoryRowState | '');
              setMore(null);
            }}
          >
            <option value="">Every row checked</option>
            {historyRowStates.map((item) => (
              <option key={item} value={item}>
                {historyStateWords[item]}
              </option>
            ))}
          </Select>
        </FormField>
      }
    >
      <WhenLoaded state={loaded} label="Loading the rows" retry={retry}>
        {(page) => {
          const extra = more?.key === key ? more : null;
          const rows = [...page.rows, ...(extra?.rows ?? [])];
          const next = extra === null ? page.next : extra.next;
          return rows.length === 0 ? (
            <p className="text-body text-muted">
              {state === 'problem' ? 'No rows have a problem.' : 'No rows to show.'}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <DataTable
                caption="Rows of the file"
                captionHidden
                columns={columns}
                rows={rows}
                rowKey={(row) => String(row.row)}
              />
              {next !== null && (
                <div>
                  <Button
                    onClick={() => {
                      void loadHistoryRows(importId, state === '' ? undefined : state, next).then(
                        (following) => {
                          setMore({
                            key,
                            rows: [...(extra?.rows ?? []), ...following.rows],
                            next: following.next,
                          });
                        },
                      );
                    }}
                  >
                    Show more rows
                  </Button>
                </div>
              )}
            </div>
          );
        }}
      </WhenLoaded>
    </Panel>
  );
}

function loadRowsByKey(key: string) {
  const [importId = '', state = ''] = key.split('|');
  return loadHistoryRows(importId, state === '' ? undefined : (state as HistoryRowState));
}

/** Which column each field came from, so a person can see what the file was read as. */
function MappingPanel({ summary }: { summary: HistoryImport }) {
  const { mapping } = summary;
  const pairs: [string, string][] =
    mapping.kind === 'applications'
      ? [
          [historyFieldLabels.reference, mapping.columns.reference],
          [historyFieldLabels.round, mapping.columns.round ?? 'One round for every row'],
          ['Organisation identifier', mapping.columns.organisation ?? 'Not in the file'],
          ['Organisation name', mapping.columns.organisationName ?? 'Not in the file'],
          [
            historyFieldLabels.contactEmail,
            mapping.columns.contactEmail ?? "The organisation's first contact",
          ],
          [historyFieldLabels.submittedOn, mapping.columns.submittedOn],
          [historyFieldLabels.outcome, mapping.columns.outcome ?? 'No decisions'],
          [historyFieldLabels.awarded, mapping.columns.awarded ?? 'Not in the file'],
          [historyFieldLabels.decidedOn, mapping.columns.decidedOn ?? 'The date submitted'],
          [
            historyFieldLabels.answers,
            mapping.columns.answers.length === 0 ? 'None kept' : mapping.columns.answers.join(', '),
          ],
        ]
      : [
          [historyFieldLabels.reference, mapping.columns.reference],
          [historyFieldLabels.application, mapping.columns.application],
          [historyFieldLabels.paidOn, mapping.columns.paidOn],
          [historyFieldLabels.amount, mapping.columns.amount],
          [historyFieldLabels.currency, mapping.columns.currency ?? "The application's currency"],
        ];
  return (
    <Panel title="Columns" headingLevel="h2">
      <dl className="grid gap-x-6 gap-y-2 text-body sm:grid-cols-[max-content_1fr]">
        {pairs.map(([field, column]) => (
          <div key={field} className="contents">
            <dt className="font-medium text-muted">{field}</dt>
            <dd className="break-words">{column}</dd>
          </div>
        ))}
        <div className="contents">
          <dt className="font-medium text-muted">Dates like 03/04/2020</dt>
          <dd>{mapping.dates === 'day_first' ? 'Day first' : 'Month first'}</dd>
        </div>
      </dl>
    </Panel>
  );
}

function ImportView({ initial }: { initial: HistoryImport }) {
  const [summary, setSummary] = useState(initial);
  const [version, setVersion] = useState(0);
  const { counts } = summary;
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Grants history', to: HISTORY_PATH }, { label: summary.title }]}
        title={summary.title}
        description={`${historyKindLabels[summary.kind]}${
          summary.programme === null ? '' : ` for ${summary.programme.title}`
        }, from your earlier system.`}
      />
      <div className="flex flex-col gap-6">
        <Stats
          label="Import summary"
          items={[
            { label: 'Rows', value: count(summary.rows) },
            {
              label: 'Loaded',
              value: count(counts.loaded),
              detail: summary.rows > 0 ? `of ${count(summary.rows)}` : undefined,
            },
            {
              label: 'Ready to load',
              value: count(counts.ready),
              detail:
                counts.decisions > 0
                  ? `${count(counts.decisions)} add${counts.decisions === 1 ? 's' : ''} a decision to an application already here`
                  : undefined,
            },
            { label: 'Already in Fairfold', value: count(counts.known) },
            { label: 'With a problem', value: count(counts.problem) },
            { label: 'Not checked yet', value: count(counts.unchecked) },
          ]}
        />
        {summary.rows > 0 && counts.loaded + counts.known === summary.rows && (
          <Notice
            tone="success"
            title={counts.loaded === 0 ? 'Nothing new to load' : 'Every row is loaded'}
          >
            {counts.loaded === 0
              ? 'Every row of this file was loaded before, and nothing in it has changed.'
              : 'The records are in Fairfold now, with their references from your earlier system.'}
          </Notice>
        )}
        <FileStep
          summary={summary}
          onChange={(next) => {
            setSummary(next);
            setVersion((value) => value + 1);
          }}
        />
        <RowsTable importId={summary.id} kind={summary.kind} version={version} />
        <MappingPanel summary={summary} />
      </div>
    </>
  );
}

function HistoryImportView() {
  const importId = useParam('importId');
  const { state, retry } = useLoad(loadHistoryImport, importId);
  return (
    <WhenLoaded state={state} label="Loading the import" retry={retry}>
      {(summary) => <ImportView key={summary.id} initial={summary} />}
    </WhenLoaded>
  );
}

/** One import of grants history: its file, its rows and its columns. */
export default function HistoryImportPage() {
  return (
    <HistoryGuard title="Grants history">
      <HistoryImportView />
    </HistoryGuard>
  );
}
