// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  EmptyState,
  LoadingState,
  Link,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  Select,
  Stats,
  Tag,
  asProblem,
  FormField,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { duplicateRowChoices, importRowMessages, rowStatuses } from '../../contracts/index.ts';
import type { DuplicateRowChoice, ImportJob, ImportRowStatus } from '../../contracts/index.ts';
import { useParam } from '../Gate.tsx';
import { PartyLink } from '../labels.tsx';
import { Needs } from '../Needs.tsx';
import { Outcome } from '../Outcome.tsx';
import { usePaged } from '../paged.ts';
import { PagedTable } from '../PagedTable.tsx';
import { CRM_PATH, START_IMPORT_PATH } from '../paths.ts';
import { useStepUp } from '../useStepUp.tsx';
import { formatMoment } from '../words.ts';
import { confirm, loadJob, loadRows } from './api.ts';
import {
  failureWords,
  fieldWords,
  noteWords,
  outcomeWords,
  rowsWords,
  stateWords,
  statusTones,
  statusWords,
  workWords,
} from './words.ts';

type Row = Awaited<ReturnType<typeof loadRows>>['items'][number];
type Result = NonNullable<ImportJob['result']>;

const POLL_MS = 3000;
const UNEXPECTED = 'Something went wrong. Try again.';
const working = new Set<ImportJob['state']>(['queued', 'checking', 'importing']);

type Job =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | { status: 'ready'; job: ImportJob };

/** The import's state from the server, read again every few seconds while it is working. */
function useJob(importId: string): { job: Job; reload: () => void } {
  const [job, setJob] = useState<Job>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      loadJob(importId).then(
        (value) => {
          if (!current) return;
          setJob({ status: 'ready', job: value });
          if (working.has(value.state)) timer = setTimeout(read, POLL_MS);
        },
        (error: unknown) => {
          if (current)
            setJob({ status: 'failed', message: asProblem(error)?.detail ?? UNEXPECTED });
        },
      );
    };
    read();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [importId, attempt]);

  return {
    job,
    reload: () => {
      setJob({ status: 'loading' });
      setAttempt((count) => count + 1);
    },
  };
}

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function errorLines(row: Row, own: ImportJob['own']): string[] {
  return row.errors.map(
    ({ field, code }) =>
      `Row ${String(row.row)}, ${fieldWords(field, own)}: ${importRowMessages[code]}`,
  );
}

/** The name a row gives its record, and no other cell. */
const rowName = ({ values }: Row): string =>
  values.name ?? [values.given_name, values.family_name].filter(Boolean).join(' ');

/** A value no import wrote last, so the file may be putting back an old one (#1184). */
const byHand = (at: string) => `changed by hand on ${formatMoment(at)}`;

/** Each change as the value it replaces and the new one. */
function Changes({ row, own }: { row: Row; own: ImportJob['own'] }) {
  if (row.changes.length === 0) return null;
  return (
    <dl className="flex flex-col gap-1">
      {row.changes.map(({ field, before, after, changedHereAt }) => (
        <div key={field} className="flex flex-wrap gap-x-2">
          <dt className="font-medium text-ink">{capitalised(fieldWords(field, own))}</dt>
          <dd className="break-words">
            {before === '' ? (
              <>
                {after}{' '}
                <span className="text-muted">
                  (blank now{changedHereAt !== undefined && `, ${byHand(changedHereAt)}`})
                </span>
              </>
            ) : (
              <>
                {after}{' '}
                <span className="text-muted">
                  (now {before}
                  {changedHereAt !== undefined && `, ${byHand(changedHereAt)}`})
                </span>
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** What confirming would do with each row, and why. */
function RowDetails({ row, job }: { row: Row; job: ImportJob }) {
  const { own, target } = job;
  return (
    <div className="flex min-w-56 flex-col gap-1 whitespace-normal">
      {errorLines(row, own).map((line) => (
        <span key={line}>{line}</span>
      ))}
      {row.partyId !== null && (
        <span>
          <PartyLink kind={target} id={row.partyId} />
        </span>
      )}
      {row.partyId === null && row.status !== 'error' && <span>{rowName(row)}</span>}
      {row.duplicates.map((duplicate) => (
        <span key={duplicate.partyId}>
          Looks like <PartyLink kind={target} id={duplicate.partyId} />
        </span>
      ))}
      {row.status === 'duplicate' && row.changes.length > 0 && (
        <span className="text-muted">Updating it would change:</span>
      )}
      <Changes row={row} own={own} />
      {row.outcome === 'changed' && row.changes.length === 0 && (
        <span className="text-muted">
          {row.changedFields.map((field) => capitalised(fieldWords(field, own))).join(', ')}
        </span>
      )}
      {row.notes.map((note) => (
        <span key={note} className="text-muted">
          {noteWords[note]}
        </span>
      ))}
    </div>
  );
}

const choiceWords = {
  skip: 'Skip it',
  create: 'Add it as a new record',
  use: 'Update the record it looks like',
} as const satisfies Record<DuplicateRowChoice, string>;

function rowColumns(job: ImportJob, choice?: (row: Row) => ReactNode): readonly Column<Row>[] {
  const columns: Column<Row>[] = [
    { key: 'row', header: 'Row', rowHeader: true, align: 'end', cell: (row) => String(row.row) },
    {
      key: 'status',
      header: job.state === 'completed' ? 'What happened' : 'What would happen',
      cell: (row) => (
        <Tag tone={statusTones[row.status]}>
          {row.outcome === null ? statusWords[row.status] : outcomeWords[row.outcome]}
        </Tag>
      ),
    },
    { key: 'details', header: 'Details', cell: (row) => <RowDetails row={row} job={job} /> },
  ];
  if (choice !== undefined) columns.push({ key: 'choice', header: 'Your choice', cell: choice });
  return columns;
}

/** The import's rows, all of them or those of one kind. */
function Rows({ job, choice }: { job: ImportJob; choice?: (row: Row) => ReactNode }) {
  const [status, setStatus] = useState<ImportRowStatus | null>(null);
  const key = useMemo(() => ({ importId: job.id, status }), [job.id, status]);
  const paged = usePaged(loadRows, key);
  const { rows } = job;
  const counts: Record<ImportRowStatus, number> = {
    add: rows.adds,
    change: rows.changes,
    same: rows.same,
    duplicate: rows.duplicates,
    error: rows.withErrors,
  };
  return (
    <div className="flex flex-col gap-3">
      <FormField id="rows-shown" label="Rows to show" className="max-w-xs">
        <Select
          value={status ?? ''}
          onChange={(event) => {
            const { value } = event.currentTarget;
            setStatus(value === '' ? null : (value as ImportRowStatus));
          }}
        >
          <option value="">{`Every row (${formatNumber(rows.total)})`}</option>
          {rowStatuses
            .filter((each) => counts[each] > 0)
            .map((each) => (
              <option key={each} value={each}>
                {`${statusWords[each]} (${String(counts[each])})`}
              </option>
            ))}
        </Select>
      </FormField>
      <PagedTable
        paged={paged}
        label="Loading rows"
        caption="Rows of the file"
        columns={rowColumns(job, choice)}
        rowKey={(row) => String(row.row)}
        empty={
          <EmptyState title="No rows to show">
            <p>The file has no rows. Upload a file with records below the header row.</p>
          </EmptyState>
        }
      />
    </div>
  );
}

function Preview({ job, onDone }: { job: ImportJob; onDone: () => void }) {
  const step = useStepUp();
  const [duplicates, setDuplicates] = useState<DuplicateRowChoice>('skip');
  const [chosen, setChosen] = useState<ReadonlyMap<number, DuplicateRowChoice>>(new Map());
  /** Rows that would change a record, which staff leave out. */
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const key = useRef({ body: '', key: '' });
  const { rows } = job;

  /** How many likely duplicates get a choice, one by one or with the rest. */
  const taking = (choice: DuplicateRowChoice) =>
    [...chosen.values()].filter((each) => each === choice).length +
    (duplicates === choice ? rows.duplicates - chosen.size : 0);
  const adding = rows.adds + taking('create');
  const updating = rows.changes - left.size + taking('use');
  const nothing = adding + updating === 0;

  async function send() {
    if (sending.current || nothing) return;
    sending.current = true;
    setPending(true);
    setProblem(null);
    const body = {
      duplicates,
      rows: [
        ...[...chosen].map(([row, choice]) => ({ row, choice })),
        ...[...left].map((row) => ({ row, choice: 'skip' as const })),
      ],
    };
    // A changed choice is a new request; the same one sent again is not.
    const text = JSON.stringify(body);
    if (key.current.body !== text) key.current = { body: text, key: crypto.randomUUID() };
    try {
      const result = await step.run(() => confirm(job.id, body, key.current.key));
      if (result !== null) onDone();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? UNEXPECTED);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  const choice = (row: Row) =>
    row.status === 'change' ? (
      <Select
        aria-label={`What to do with row ${String(row.row)}`}
        value={left.has(row.row) ? 'skip' : 'use'}
        onChange={(event) => {
          const leaving = event.currentTarget.value === 'skip';
          setLeft((now) => {
            const next = new Set(now);
            if (leaving) next.add(row.row);
            else next.delete(row.row);
            return next;
          });
        }}
      >
        <option value="use">Update the record</option>
        <option value="skip">Leave it out</option>
      </Select>
    ) : row.status !== 'duplicate' ? null : (
      <Select
        aria-label={`What to do with row ${String(row.row)}`}
        value={chosen.get(row.row) ?? ''}
        onChange={(event) => {
          const { value } = event.currentTarget;
          setChosen((now) => {
            const next = new Map(now);
            if (value === '') next.delete(row.row);
            else next.set(row.row, value as DuplicateRowChoice);
            return next;
          });
        }}
      >
        <option value="">As for the rest</option>
        {duplicateRowChoices.map((each) => (
          <option key={each} value={each}>
            {choiceWords[each]}
          </option>
        ))}
      </Select>
    );

  return (
    <div className="flex flex-col gap-stack">
      <RowStats job={job} />
      {rows.duplicates > 0 && (
        <Panel title="Rows that look like a record already here">
          <RadioGroup
            legend={`What should we do with ${rowsWords(rows.duplicates)}?`}
            hint="You can choose differently for a row in the table below."
            name="duplicates"
            value={duplicates}
            onValueChange={(value) => {
              setDuplicates(value as DuplicateRowChoice);
            }}
            options={[
              { value: 'skip', label: 'Skip them' },
              {
                value: 'use',
                label: 'Update the records they look like',
                hint:
                  job.source === null
                    ? undefined
                    : `Each one also keeps its reference in ${job.source}, so the next file finds it.`,
              },
              { value: 'create', label: 'Add them as new records' },
            ]}
          />
        </Panel>
      )}
      <Rows job={job} {...(rows.duplicates + rows.changes > 0 ? { choice } : {})} />
      <Panel title="Save the changes">
        <div className="flex flex-col gap-3">
          {rows.withErrors > 0 && (
            <p>{`${capitalised(rowsWords(rows.withErrors))} will be left out. Correct ${rows.withErrors === 1 ? 'it' : 'them'} in the file and import it again: a record already here is not added twice.`}</p>
          )}
          <p className="text-muted">
            An import does not verify numbers, change an email address, merge records or send
            anything.
          </p>
          {problem !== null && (
            <div role="alert">
              <Notice tone="danger" title="Nothing was saved">
                {problem}
              </Notice>
            </div>
          )}
          {nothing ? (
            <p>
              {left.size > 0
                ? 'You have left out every change, so there is nothing to save.'
                : 'Nothing in the file would change a record, so there is nothing to save.'}
            </p>
          ) : (
            <div>
              <Button
                variant="primary"
                onClick={() => void send()}
                aria-disabled={pending || undefined}
              >
                {workWords(job.target, { add: 'add', update: 'update' }, { adding, updating })}
              </Button>
            </div>
          )}
        </div>
      </Panel>
      {step.dialog}
    </div>
  );
}

/** What the trial run found, by number of rows. */
function RowStats({ job: { rows } }: { job: ImportJob }) {
  return (
    <Stats
      label="What the file would do"
      items={[
        { label: 'New records', value: String(rows.adds) },
        { label: 'Records to change', value: String(rows.changes) },
        { label: 'Already the same', value: String(rows.same) },
        { label: 'Likely duplicates', value: String(rows.duplicates) },
        { label: 'Refused', value: String(rows.withErrors) },
      ]}
    />
  );
}

function Finished({ job, result }: { job: ImportJob; result: Result }) {
  const updating = result.changed + result.linked;
  const title =
    workWords(
      job.target,
      { add: 'added', update: 'updated' },
      { adding: result.created, updating },
    ) || 'Nothing was changed';
  return (
    <div className="flex flex-col gap-stack">
      <Outcome title={title}>
        <p>
          <Link to={CRM_PATH}>Open records</Link> to see them.
          {result.movedOn > 0 &&
            ` ${capitalised(rowsWords(result.movedOn))} left alone, since someone changed the record after the check. Import the file again to bring them in.`}
          {result.leftOut > 0 &&
            ` ${capitalised(rowsWords(result.leftOut))} left out, as you chose.`}
        </p>
      </Outcome>
      <Stats
        label="What the import did"
        items={[
          { label: 'Added', value: String(result.created) },
          { label: 'Changed', value: String(result.changed) },
          { label: 'Given a reference only', value: String(result.linked) },
          { label: 'Already the same', value: String(result.same) },
          { label: 'Duplicates skipped', value: String(result.skippedDuplicates) },
          { label: 'Refused', value: String(result.skippedErrors) },
        ]}
      />
      <Rows job={job} />
    </div>
  );
}

function ImportView() {
  const importId = useParam('importId');
  const { job: state, reload } = useJob(importId);

  if (state.status === 'loading') return <LoadingState label="Loading the import" />;
  if (state.status === 'failed') {
    return (
      <EmptyState
        title="We could not load this import"
        action={<Button onClick={reload}>Try again</Button>}
      >
        <p>{state.message}</p>
      </EmptyState>
    );
  }
  const { job } = state;

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        breadcrumbs={[
          { label: 'Import records', to: START_IMPORT_PATH },
          { label: `Import ${targetNoun(job.target)}` },
        ]}
        title={`Import ${targetNoun(job.target)}`}
        description={
          job.state === 'completed'
            ? job.source === null
              ? 'What each row of your file did.'
              : `What each row from ${job.source} did.`
            : job.source === null
              ? 'See what each row of your file would do, then save the changes.'
              : `See what each row from ${job.source} would do, then save the changes.`
        }
      />
      <p role="status" className="text-body font-medium text-ink">
        {stateWords[job.state]}
      </p>
      {job.state === 'failed' && (
        <Notice tone="danger" title="The file could not be used">
          {job.failure === null ? 'Upload the file again.' : failureWords[job.failure]}
        </Notice>
      )}
      {job.state === 'ready' && <Preview job={job} onDone={reload} />}
      {job.state === 'completed' && job.result !== null && (
        <Finished job={job} result={job.result} />
      )}
    </div>
  );
}

const targetNoun = (target: ImportJob['target']) =>
  target === 'organisation' ? 'organisations' : 'people';

/** One import, from the server's state: checking, preview, confirm and result. */
export default function ImportPage() {
  return (
    <Needs permission="crm.imports.run">
      <ImportView />
    </Needs>
  );
}
