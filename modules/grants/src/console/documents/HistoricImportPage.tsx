// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One historic file import (#213), in two steps. First the manifest: a CSV
// read here in the browser and sent on in pages, each row matched to its
// grant or organisation as it arrives. Then the files: chosen in any number,
// matched to their rows by name, and sent one at a time, each scanned and
// stored on its own. A page closed halfway loses nothing: rows already sent
// are kept, and the files still waiting are the ones to choose again.

import { call, upload, uploadInParts } from '@pixel-scientists/domain/api';
import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  Button,
  DataTable,
  Disclosure,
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
import { useRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  addManifestRows,
  historicFileUploads,
  historicStates,
  MANIFEST_PAGE,
  parseManifest,
  storeHistoricUpload,
  type ManifestProblem,
  uploadHistoricFile,
} from '../../contracts/index.ts';
import type {
  HistoricImport,
  HistoricRow,
  HistoricState,
  ManifestRow,
  ParsedManifest,
} from '../../contracts/index.ts';
import { grantPath } from '../finance/paths.ts';
import { useParam } from '../programme/Page.tsx';
import { DocumentsGuard } from './Guard.tsx';
import {
  DOCUMENTS_PATH,
  historicStateTones,
  historicStateWords,
  loadHistoricRows,
  refusalWords,
} from './words.ts';

const count = (value: number) => formatNumber(value);

/** How many rows with a problem are listed before the rest are folded away. */
const PROBLEMS_SHOWN = 10;

const problemLine = (item: ManifestProblem) => (
  <li key={item.line}>
    Line {item.line}: {item.message}
  </li>
);

/** A file picker. */
function FilePicker(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <Input {...props} type="file" />;
}

interface Progress {
  readonly done: number;
  readonly total: number;
  readonly refused: number;
  readonly note: string;
}

/** Step 1: read the manifest and send its rows on, a page at a time. */
function ManifestStep({
  summary,
  onSent,
}: {
  summary: HistoricImport;
  onSent: (next: HistoricImport) => void;
}) {
  const [parsed, setParsed] = useState<(ParsedManifest & { name: string }) | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [problem, setProblem] = useState('');

  async function send(rows: readonly ManifestRow[]) {
    setProblem('');
    for (let start = 0; start < rows.length; start += MANIFEST_PAGE) {
      const page = rows.slice(start, start + MANIFEST_PAGE);
      setProgress({ done: start, total: rows.length, refused: 0, note: '' });
      try {
        const next = await call(addManifestRows, {
          params: { importId: summary.id },
          body: { rows: page },
        });
        onSent(next);
      } catch (error: unknown) {
        setProblem(
          `${asProblem(error)?.detail ?? 'The rows could not be sent.'} Send the manifest again to carry on: rows already sent are kept.`,
        );
        setProgress(null);
        return;
      }
    }
    setProgress({ done: rows.length, total: rows.length, refused: 0, note: '' });
    setParsed(null);
  }

  return (
    <Panel title="1. Send the manifest" headingLevel="h2">
      <div className="flex flex-col gap-4">
        <p className="text-body text-muted">
          A CSV file with a header row and a row for each file: <strong>File</strong> (its name),{' '}
          <strong>Reference</strong> (the{' '}
          {summary.matchOn === 'application' ? 'grant' : 'organisation'} it belongs to), and
          optionally <strong>Label</strong> and <strong>Date</strong>. Any number of rows.
          {summary.rows > 0 &&
            ` ${count(summary.rows)} rows are in already. Sending the file again adds rows that are new, and reads again each row that matched no record; the others stay as they are.`}
        </p>
        {problem !== '' && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
        <FormField id="manifest-file" label="Manifest">
          <FilePicker
            accept=".csv,text/csv"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file === undefined) return;
              setProgress(null);
              void fileWords(file).then((text) => {
                setParsed({ ...parseManifest(text), name: file.name });
              });
            }}
          />
        </FormField>
        {parsed !== null &&
          (parsed.refusal !== null ? (
            <p role="alert" className="text-body text-danger">
              {parsed.refusal}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <p role="status" className="text-body">
                {parsed.name} has {count(parsed.rows.length)} row
                {parsed.rows.length === 1 ? '' : 's'} to send
                {parsed.problems.length > 0 &&
                  ` and ${count(parsed.problems.length)} with a problem, which will be left out`}
                .
              </p>
              {parsed.problems.length > 0 && (
                <ul className="list-disc pl-5 text-sm text-muted" aria-label="Rows left out">
                  {parsed.problems.slice(0, PROBLEMS_SHOWN).map(problemLine)}
                </ul>
              )}
              {/* Every row is named, so each can be put right: the rest open when asked for. */}
              {parsed.problems.length > PROBLEMS_SHOWN && (
                <Disclosure label={`and ${count(parsed.problems.length - PROBLEMS_SHOWN)} more`}>
                  <ul className="list-disc pl-5 text-sm text-muted" aria-label="More rows left out">
                    {parsed.problems.slice(PROBLEMS_SHOWN).map(problemLine)}
                  </ul>
                </Disclosure>
              )}
              <div>
                <Button
                  variant="primary"
                  disabled={
                    parsed.rows.length === 0 ||
                    (progress !== null && progress.done < progress.total)
                  }
                  onClick={() => {
                    void send(parsed.rows);
                  }}
                >
                  Send {count(parsed.rows.length)} {parsed.rows.length === 1 ? 'row' : 'rows'}
                </Button>
              </div>
            </div>
          ))}
        {progress !== null && (
          <Meter
            label="Manifest rows sent"
            value={progress.done}
            max={Math.max(progress.total, 1)}
            valueText={`${count(progress.done)} of ${count(progress.total)}`}
            tone={progress.done === progress.total ? 'success' : 'accent'}
          />
        )}
      </div>
    </Panel>
  );
}

/** Every row still waiting for its file (or refused, to try again), by file name. */
async function rowsAwaitingFiles(importId: string): Promise<Map<string, HistoricRow[]>> {
  const byName = new Map<string, HistoricRow[]>();
  for (const state of ['waiting', 'refused'] as const) {
    let after: number | undefined;
    for (;;) {
      const page = await loadHistoricRows(importId, state, after);
      for (const row of page.rows) {
        const name = row.fileName.normalize('NFC');
        byName.set(name, [...(byName.get(name) ?? []), row]);
      }
      if (page.next === null) break;
      after = page.next;
    }
  }
  return byName;
}

/** Step 2: choose the files and send each to the rows that name it. */
function FilesStep({ summary, onSent }: { summary: HistoricImport; onSent: () => void }) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [failures, setFailures] = useState<readonly { name: string; why: string }[]>([]);
  const stop = useRef<AbortController | null>(null);
  const awaiting = summary.counts.waiting + summary.counts.refused;
  const running = progress !== null && progress.done < progress.total;

  async function send(files: readonly File[]) {
    const controller = new AbortController();
    stop.current = controller;
    setFailures([]);
    setProgress({ done: 0, total: 0, refused: 0, note: 'Matching the files to the manifest' });
    let byName: Map<string, HistoricRow[]>;
    try {
      byName = await rowsAwaitingFiles(summary.id);
    } catch (error: unknown) {
      setProgress(null);
      setFailures([{ name: '', why: asProblem(error)?.detail ?? 'The rows could not be read.' }]);
      return;
    }
    const jobs = files.flatMap((file) =>
      (byName.get(file.name.normalize('NFC')) ?? []).map((row) => ({ file, row })),
    );
    const unknown = files.filter((file) => !byName.has(file.name.normalize('NFC'))).length;
    const note =
      unknown === 0
        ? ''
        : `${count(unknown)} file${unknown === 1 ? ' is' : 's are'} not waiting in this manifest and will be left.`;
    const failed: { name: string; why: string }[] = [];
    const stopped = () => controller.signal.aborted;
    for (const [index, job] of jobs.entries()) {
      if (stopped()) break;
      setProgress({ done: index, total: jobs.length, refused: failed.length, note });
      try {
        const params = { documentId: job.row.id };
        const { signal } = controller;
        const row =
          job.file.size > MAX_FILE_BYTES
            ? await call(storeHistoricUpload, {
                params: {
                  ...params,
                  uploadId: await uploadInParts(historicFileUploads, params, job.file, { signal }),
                },
              })
            : await upload(uploadHistoricFile, { params }, job.file, { signal });
        if (row.state === 'refused') {
          failed.push({ name: job.file.name, why: refusalWords(row.refusal) });
        }
      } catch (error: unknown) {
        if (stopped()) break;
        failed.push({
          name: job.file.name,
          why: asProblem(error)?.detail ?? 'The file could not be sent.',
        });
      }
    }
    setFailures(failed);
    setProgress({ done: jobs.length, total: jobs.length, refused: failed.length, note });
    stop.current = null;
    onSent();
  }

  return (
    <Panel title="2. Send the files" headingLevel="h2">
      <div className="flex flex-col gap-4">
        <p className="text-body text-muted">
          {awaiting === 0
            ? 'No rows are waiting for a file. Send a manifest first, or check the rows below.'
            : `${count(awaiting)} row${awaiting === 1 ? ' is' : 's are'} waiting for a file. Choose the files, as many at a time as you like: each is matched to its row by name, checked for viruses and stored. Close the page at any point and choose the rest later.`}
        </p>
        {awaiting > 0 && (
          <FormField id="historic-files" label="Files">
            <FilePicker
              multiple
              disabled={running}
              onChange={(event) => {
                const chosen = [...(event.currentTarget.files ?? [])];
                event.currentTarget.value = '';
                if (chosen.length > 0) void send(chosen);
              }}
            />
          </FormField>
        )}
        {progress !== null && (
          <div className="flex flex-col gap-2">
            {progress.total > 0 ? (
              <Meter
                label="Files sent"
                value={progress.done}
                max={progress.total}
                valueText={`${count(progress.done)} of ${count(progress.total)}${progress.refused > 0 ? `, ${count(progress.refused)} refused` : ''}`}
                tone={progress.done === progress.total ? 'success' : 'accent'}
              />
            ) : (
              <p role="status" className="text-body text-muted">
                {progress.note === ''
                  ? 'None of these files is waiting in this manifest.'
                  : progress.note}
              </p>
            )}
            {progress.total > 0 && progress.note !== '' && (
              <p className="text-sm text-muted">{progress.note}</p>
            )}
            {running && (
              <div>
                <Button
                  variant="quiet"
                  onClick={() => {
                    stop.current?.abort();
                  }}
                >
                  Stop sending
                </Button>
              </div>
            )}
          </div>
        )}
        {failures.length > 0 && (
          <Notice tone="warning" title="Some files were not stored">
            <ul className="list-disc pl-5">
              {failures.slice(0, 20).map((item, index) => (
                <li key={`${item.name}-${String(index)}`}>
                  {item.name === '' ? item.why : `${item.name}: ${item.why}`}
                </li>
              ))}
              {failures.length > 20 && <li>And {count(failures.length - 20)} more.</li>}
            </ul>
          </Notice>
        )}
      </div>
    </Panel>
  );
}

function RowsTable({ importId, version }: { importId: string; version: number }) {
  const [state, setState] = useState<HistoricState | ''>('');
  const [more, setMore] = useState<{
    key: string;
    rows: readonly HistoricRow[];
    next: number | null;
  } | null>(null);
  const key = `${importId}|${state}|${String(version)}`;
  const { state: loaded, retry } = useLoad(loadRowsByKey, key);
  const columns: readonly Column<HistoricRow>[] = [
    { key: 'row', header: 'Row', align: 'end', cell: (row) => count(row.row) },
    {
      key: 'file',
      header: 'File',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-40 break-all whitespace-normal">{row.fileName}</span>
      ),
    },
    {
      key: 'record',
      header: 'Record',
      cell: (row) =>
        row.record === null ? (
          <span className="text-muted">{row.reference}</span>
        ) : row.record.kind === 'application' ? (
          <PermittedLink permission="grants.applications.read" to={grantPath(row.record.id)}>
            {row.record.name}
          </PermittedLink>
        ) : (
          row.record.name
        ),
    },
    {
      key: 'state',
      header: 'State',
      cell: (row) => (
        <span className="flex flex-col gap-0.5">
          <Tag tone={historicStateTones[row.state]}>{historicStateWords[row.state]}</Tag>
          {row.state === 'refused' && (
            <span className="text-sm text-muted">{refusalWords(row.refusal)}</span>
          )}
        </span>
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
              setState(event.currentTarget.value as HistoricState | '');
              setMore(null);
            }}
          >
            <option value="">Every row</option>
            {historicStates.map((item) => (
              <option key={item} value={item}>
                {historicStateWords[item]}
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
            <p className="text-body text-muted">No rows to show.</p>
          ) : (
            <div className="flex flex-col gap-3">
              <DataTable
                caption="Manifest rows"
                captionHidden
                columns={columns}
                rows={rows}
                rowKey={(row) => row.id}
              />
              {next !== null && (
                <div>
                  <Button
                    onClick={() => {
                      void loadHistoricRows(importId, state === '' ? undefined : state, next).then(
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
  return loadHistoricRows(importId, state === '' ? undefined : (state as HistoricState));
}

function ImportView({ initial }: { initial: HistoricImport }) {
  const [summary, setSummary] = useState(initial);
  const [version, setVersion] = useState(0);
  const matched = summary.rows - summary.counts.unmatched;
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Documents', to: DOCUMENTS_PATH }, { label: summary.title }]}
        title={summary.title}
        description={
          summary.matchOn === 'application'
            ? 'Files from your earlier system, matched to grants.'
            : 'Files from your earlier system, matched to organisations.'
        }
      />
      <div className="flex flex-col gap-6">
        <Stats
          label="Import summary"
          items={[
            { label: 'Rows', value: count(summary.rows) },
            {
              label: 'Stored',
              value: count(summary.counts.stored),
              detail: matched > 0 ? `of ${count(matched)} matched` : undefined,
            },
            { label: 'Waiting for their file', value: count(summary.counts.waiting) },
            { label: 'Refused', value: count(summary.counts.refused) },
            {
              label: 'Not matched',
              value: count(summary.counts.unmatched),
              detail: summary.counts.unmatched > 0 ? 'No record has their reference' : undefined,
            },
          ]}
        />
        <ManifestStep
          summary={summary}
          onSent={(next) => {
            setSummary(next);
            setVersion((value) => value + 1);
          }}
        />
        <FilesStep
          summary={summary}
          onSent={() => {
            void loadHistoricRows(summary.id).then((page) => {
              setSummary(page.import);
              setVersion((value) => value + 1);
            });
          }}
        />
        <RowsTable importId={summary.id} version={version} />
      </div>
    </>
  );
}

const loadSummary = (importId: string) => loadHistoricRows(importId).then((page) => page.import);

function HistoricImport() {
  const importId = useParam('importId');
  const { state, retry } = useLoad(loadSummary, importId);
  return (
    <WhenLoaded state={state} label="Loading the import" retry={retry}>
      {(summary) => <ImportView key={summary.id} initial={summary} />}
    </WhenLoaded>
  );
}

/** One historic file import: its manifest, its files and its rows. */
export default function HistoricImportPage() {
  return (
    <DocumentsGuard title="Historic files">
      <HistoricImport />
    </DocumentsGuard>
  );
}
