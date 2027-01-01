// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures from the funder's warehouse (ADR 0130): each source is a table its
// analysts keep beside what a feed sends. A card says which table it is, what
// it brings back and how its last read went, with what was left out and why.
// Setting up, changing and archiving ask the person to confirm it is them
// first, as for a feed.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  figureRecords,
  figureTones,
  figureTypes,
  formatNumber,
  LANGUAGE,
  messageForIssue,
  type FigureRecord,
  type FigureTone,
  type FigureType,
} from '@pixel-scientists/domain/platform';
import {
  archiveWarehouseSource,
  changeSourceSchema,
  changeWarehouseSource,
  createSourceSchema,
  createWarehouseSource,
  listWarehouseSourceReads,
  listWarehouseSources,
  MAX_FIGURE_CHOICES,
  MAX_FIGURES,
  readWarehouseSource,
  sourceProblemMessages,
  type SourceRead,
  type SourceSchedule,
  type WarehouseFeed,
  type WarehouseSource,
} from '@pixel-scientists/domain/warehouse';
import {
  asProblem,
  Button,
  type Column,
  DataTable,
  Dialog,
  Disclosure,
  ErrorSummary,
  FormField,
  formText,
  Input,
  Notice,
  Panel,
  RadioGroup,
  Select,
  Tag,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { formatWhen } from '../audit-log/words.ts';
import { useStepUp } from '../team/useStepUp.tsx';
import { loadFeeds, type Opened } from './FeedsSection.tsx';

const GUIDE_URL =
  'https://github.com/The-Pixel-Scientists/Fairfold/blob/main/docs/self-hosting/warehouse-snapshot.md#figures-that-come-back';

const loadSources = () => callApi(listWarehouseSources, {});
const loadReads = (sourceId: string) => callApi(listWarehouseSourceReads, { params: { sourceId } });

const scheduleWords: Readonly<Record<SourceSchedule, string>> = {
  hourly: 'Every hour',
  daily: 'Once a day',
  paused: 'Paused',
};

const list = (words: readonly string[]) => new Intl.ListFormat(LANGUAGE).format(words);

const count = (number: number, one: string, many: string) =>
  `${formatNumber(number)} ${number === 1 ? one : many}`;

/** What a source's records are called. */
const recordCount = (record: FigureRecord, number: number) =>
  record === 'organisation'
    ? count(number, 'organisation', 'organisations')
    : count(number, 'application or grant', 'applications and grants');

/** How a read went, in words. */
export function readWords(source: WarehouseSource, read: SourceRead): string {
  if (read.status === 'waiting') return 'Waiting to read';
  if (read.status === 'failed' || read.found === null) {
    return sourceProblemMessages[read.problem ?? 'internal'];
  }
  const { records, changed } = read.found;
  const has = records === 1 ? 'has' : 'have';
  return `${recordCount(source.record, records)} ${has} figures, ${
    changed === 0 ? 'none different from before' : `${formatNumber(changed)} different from before`
  }`;
}

/** What a read could not use, a line for each reason, most useful first. */
export function leftOutWords(source: WarehouseSource, read: SourceRead): string[] {
  if (read.found === null) return [];
  const { unknown, person, repeated, dates, values } = read.found.leftOut;
  const said = (number: number, words: string) => (number === 0 ? [] : [words]);
  return [
    ...said(
      unknown,
      source.record === 'organisation'
        ? `${count(unknown, 'row was', 'rows were')} left out: no organisation here has that id.`
        : `${count(unknown, 'row was', 'rows were')} left out: no submitted application here has that id.`,
    ),
    ...said(
      repeated,
      `${recordCount(source.record, repeated)} had more than one row, so none was used. Give the table one row for each.`,
    ),
    ...said(
      person,
      `${count(person, 'row was', 'rows were')} left out: a person made that application, and figures are never kept about people.`,
    ),
    ...Object.entries(values).map(([key, number]) => {
      const figure = source.figures.find((item) => item.key === key);
      const name = figure?.label ?? 'a figure since removed';
      return figure?.type === 'select'
        ? `${count(number, 'value', 'values')} of ${name} left empty: not one of its choices.`
        : `${count(number, 'value', 'values')} of ${name} left empty: not the kind of value it holds.`;
    }),
    ...said(
      dates,
      `${count(dates, 'row', 'rows')} had a date that could not be read, so the day of the read is shown instead.`,
    ),
  ];
}

const reasonWords: Readonly<Record<SourceRead['reason'], string>> = {
  schedule: 'Schedule',
  manual: 'Read by hand',
  changed: 'Set up or changed',
};

const readTone = (read: SourceRead) =>
  read.status === 'failed' ? 'danger' : read.status === 'waiting' ? 'info' : 'success';
const readLabel = (read: SourceRead) =>
  read.status === 'failed' ? 'Failed' : read.status === 'waiting' ? 'Waiting' : 'Read';

function LeftOut({ source, read }: { source: WarehouseSource; read: SourceRead }) {
  const words = leftOutWords(source, read);
  if (words.length === 0) return null;
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
      {words.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

const readColumns = (source: WarehouseSource): readonly Column<SourceRead>[] => [
  {
    key: 'when',
    header: 'Asked for',
    rowHeader: true,
    cell: (read) => formatWhen(read.requestedAt),
  },
  { key: 'why', header: 'Why', cell: (read) => reasonWords[read.reason] },
  {
    key: 'result',
    header: 'Result',
    cell: (read) => (
      <span className="flex max-w-prose min-w-64 flex-col items-start gap-1 whitespace-normal">
        <Tag tone={readTone(read)}>{readLabel(read)}</Tag>
        <span>{readWords(source, read)}</span>
        <LeftOut source={source} read={read} />
      </span>
    ),
  },
];

function ReadHistory({ source }: { source: WarehouseSource }) {
  const { state, retry } = useLoad(loadReads, source.id);
  return (
    <WhenLoaded state={state} label="Loading reads" retry={retry}>
      {({ reads }) =>
        reads.length === 0 ? (
          <p className="text-body text-muted">No reads yet.</p>
        ) : (
          <DataTable
            caption="Reads, newest first"
            columns={readColumns(source)}
            rows={reads}
            rowKey={(read) => read.id}
          />
        )
      }
    </WhenLoaded>
  );
}

interface Choice {
  readonly id: number;
  readonly label: string;
  readonly tone: FigureTone | null;
}

interface FigureDraft {
  readonly id: number;
  readonly column: string;
  readonly label: string;
  readonly help: string;
  readonly type: FigureType;
  readonly options: readonly Choice[];
}

/** Counts up through the page's life, so a row keeps its place in React when another is removed. */
let made = 0;
const nextId = () => (made += 1);

const blankChoice = (): Choice => ({ id: nextId(), label: '', tone: null });
const blankFigure = (): FigureDraft => ({
  id: nextId(),
  column: '',
  label: '',
  help: '',
  type: 'number',
  options: [],
});

const toneWords: Readonly<Record<FigureTone, string>> = {
  green: 'Green',
  amber: 'Amber',
  red: 'Red',
};

const typeKeys = Object.keys(figureTypes) as FigureType[];

const at = (figure: number, part: string) => `figures.${String(figure)}.${part}`;
const choiceAt = (figure: number, choice: number) => at(figure, `options.${String(choice)}.label`);

/** Every box on the form, first first, so a problem can be shown beside its own. */
const fieldNames = (figures: readonly FigureDraft[]) => [
  'name',
  'feedId',
  'table',
  'idColumn',
  'dateColumn',
  ...figures.flatMap((figure, index) => [
    at(index, 'column'),
    at(index, 'label'),
    at(index, 'type'),
    at(index, 'help'),
    at(index, 'options'),
    ...figure.options.map((_, choice) => choiceAt(index, choice)),
  ]),
  'figures',
  'schedule',
];

type Issue = Parameters<typeof messageForIssue>[0] & { readonly path: readonly PropertyKey[] };
interface Checker<T> {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: { issues: readonly Issue[] } };
}

/** Checks the form as the server will, so a slip is caught before anything is sent. */
function checked<T>(schema: Checker<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const errors = parsed.error.issues.map((issue) => ({
    field: `body.${issue.path.map(String).join('.')}`,
    message: messageForIssue(issue),
  }));
  throw new ProblemError(400, errors[0]?.message ?? 'Check the form.', { errors });
}

function Choices({
  index,
  name,
  options,
  errorFor,
  onChange,
}: {
  index: number;
  name: string;
  options: readonly Choice[];
  errorFor: (field: string) => string | undefined;
  onChange: (options: readonly Choice[]) => void;
}) {
  const error = errorFor(at(index, 'options'));
  const edit = (id: number, patch: Partial<Choice>) => {
    onChange(options.map((option) => (option.id === id ? { ...option, ...patch } : option)));
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" id={at(index, 'options')} tabIndex={-1}>
      <legend className="mb-1 text-body font-medium text-ink">Choices</legend>
      <p className="text-sm text-muted">
        As the column writes them. Capital letters do not matter. A colour is always shown with the
        words.
      </p>
      {error !== undefined && <p className="text-body text-danger">{error}</p>}
      <ol className="flex flex-col gap-3">
        {options.map((option, choice) => (
          <li key={option.id} className="flex flex-wrap items-end gap-2">
            <FormField
              id={choiceAt(index, choice)}
              label={`Choice ${String(choice + 1)}`}
              error={errorFor(choiceAt(index, choice))}
              className="min-w-40 flex-1"
            >
              <Input
                value={option.label}
                maxLength={60}
                autoComplete="off"
                onChange={(event) => {
                  edit(option.id, { label: event.currentTarget.value });
                }}
              />
            </FormField>
            <FormField
              id={at(index, `options.${String(choice)}.tone`)}
              label={`Colour of choice ${String(choice + 1)}`}
              className="w-44"
            >
              <Select
                value={option.tone ?? ''}
                onChange={(event) => {
                  const tone = figureTones.find((key) => key === event.currentTarget.value);
                  edit(option.id, { tone: tone ?? null });
                }}
              >
                <option value="">No colour</option>
                {figureTones.map((tone) => (
                  <option key={tone} value={tone}>
                    {toneWords[tone]}
                  </option>
                ))}
              </Select>
            </FormField>
            <Button
              onClick={() => {
                onChange(options.filter(({ id }) => id !== option.id));
              }}
            >
              Remove
              <span className="sr-only">
                {' '}
                choice {String(choice + 1)} of {name}
              </span>
            </Button>
          </li>
        ))}
      </ol>
      {options.length < MAX_FIGURE_CHOICES && (
        <div>
          <Button
            onClick={() => {
              onChange([...options, blankChoice()]);
            }}
          >
            Add a choice<span className="sr-only"> to {name}</span>
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function FigureBoxes({
  index,
  figure,
  alone,
  errorFor,
  onChange,
  onRemove,
}: {
  index: number;
  figure: FigureDraft;
  /** Whether it is the only figure, which cannot be removed. */
  alone: boolean;
  errorFor: (field: string) => string | undefined;
  onChange: (figure: FigureDraft) => void;
  onRemove: () => void;
}) {
  const name = figure.label.trim() || `Figure ${String(index + 1)}`;
  return (
    <fieldset className="flex min-w-0 flex-col gap-4 rounded-lg border border-divider p-gutter">
      <legend className="px-1 text-body font-semibold text-ink">{name}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={at(index, 'column')} label="Column" error={errorFor(at(index, 'column'))}>
          <Input
            value={figure.column}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              onChange({ ...figure, column: event.currentTarget.value });
            }}
          />
        </FormField>
        <FormField
          id={at(index, 'label')}
          label="Name on the page"
          error={errorFor(at(index, 'label'))}
        >
          <Input
            value={figure.label}
            maxLength={60}
            autoComplete="off"
            onChange={(event) => {
              onChange({ ...figure, label: event.currentTarget.value });
            }}
          />
        </FormField>
        <FormField
          id={at(index, 'type')}
          label="Kind of value"
          hint={
            figure.type === 'money'
              ? 'In whole units of your base currency, such as 1200.50.'
              : undefined
          }
          error={errorFor(at(index, 'type'))}
        >
          <Select
            value={figure.type}
            onChange={(event) => {
              const type = typeKeys.find((key) => key === event.currentTarget.value) ?? 'number';
              onChange({
                ...figure,
                type,
                options:
                  type !== 'select'
                    ? []
                    : figure.options.length > 0
                      ? figure.options
                      : [blankChoice(), blankChoice()],
              });
            }}
          >
            {typeKeys.map((type) => (
              <option key={type} value={type}>
                {figureTypes[type]}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          id={at(index, 'help')}
          label="What it means (optional)"
          hint="Shown beside it on every record."
          error={errorFor(at(index, 'help'))}
        >
          <Input
            value={figure.help}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => {
              onChange({ ...figure, help: event.currentTarget.value });
            }}
          />
        </FormField>
      </div>
      {figure.type === 'select' && (
        <Choices
          index={index}
          name={name}
          options={figure.options}
          errorFor={errorFor}
          onChange={(options) => {
            onChange({ ...figure, options });
          }}
        />
      )}
      {!alone && (
        <div>
          <Button onClick={onRemove}>
            Remove figure<span className="sr-only"> {name}</span>
          </Button>
        </div>
      )}
    </fieldset>
  );
}

const idColumns: Readonly<Record<FigureRecord, string>> = {
  organisation: 'organisation_id',
  grant: 'application_id',
};

function SourceForm({
  source,
  feeds,
  save,
  onCancel,
}: {
  source: WarehouseSource | null;
  /** The feeds a new source can be read through. */
  feeds: readonly WarehouseFeed[];
  save: (body: unknown, opened: Opened) => Promise<void>;
  onCancel: () => void;
}) {
  const opened = useOpened(source);
  const [record, setRecord] = useState<FigureRecord>(source?.record ?? 'organisation');
  const [idColumn, setIdColumn] = useState(source?.idColumn ?? idColumns.organisation);
  const [figures, setFigures] = useState<readonly FigureDraft[]>(() =>
    source === null
      ? [blankFigure()]
      : source.figures.map(({ column, label, help, type, options }) => ({
          id: nextId(),
          column,
          label,
          help,
          type,
          options: options.map((option) => ({
            id: nextId(),
            label: option.label,
            tone: option.tone,
          })),
        })),
  );

  const form = useSubmit(fieldNames(figures), async (data) => {
    const value = (name: string) => formText(data, name);
    const dateColumn = value('dateColumn').trim();
    const body = {
      name: value('name'),
      table: value('table'),
      idColumn,
      dateColumn: dateColumn === '' ? null : dateColumn,
      figures: figures.map(({ column, label, help, type, options }) => ({
        column,
        label,
        help,
        type,
        options: options.map((option) => ({ label: option.label, tone: option.tone })),
      })),
      schedule: value('schedule'),
    };
    await save(
      source === null
        ? checked(createSourceSchema, { ...body, feedId: value('feedId'), record })
        : checked(changeSourceSchema, body),
      opened,
    );
  });

  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      aria-label={source === null ? 'Bring figures back' : `Change ${source.name}`}
      className="flex max-w-3xl flex-col gap-4 rounded-lg border border-divider bg-surface p-gutter"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        label="Name"
        id="name"
        hint="Shown beside its figures as where they came from, such as Risk model."
        error={form.errorFor('name')}
      >
        <Input name="name" maxLength={60} autoComplete="off" defaultValue={source?.name ?? ''} />
      </FormField>
      {source === null && (
        <>
          <FormField
            label="Read it through"
            id="feedId"
            hint="The table sits beside the ones this feed sends, in the same dataset or schema."
            error={form.errorFor('feedId')}
          >
            <Select name="feedId" defaultValue={feeds[0]?.id ?? ''}>
              {feeds.map((feed) => (
                <option key={feed.id} value={feed.id}>
                  {feed.name}
                </option>
              ))}
            </Select>
          </FormField>
          <RadioGroup
            legend="What is each row about?"
            name="record"
            value={record}
            onValueChange={(value) => {
              const next = value === 'grant' ? 'grant' : 'organisation';
              if (idColumn === idColumns[record]) setIdColumn(idColumns[next]);
              setRecord(next);
            }}
            options={[
              {
                value: 'organisation',
                label: figureRecords.organisation,
                hint: 'Shown on the organisation, and on each of its applications and grants.',
              },
              {
                value: 'grant',
                label: figureRecords.grant,
                hint: 'Shown on that application, before and after it is awarded.',
              },
            ]}
          />
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Table or view"
          id="table"
          hint="One row for each record."
          error={form.errorFor('table')}
        >
          <Input
            name="table"
            autoComplete="off"
            spellCheck={false}
            defaultValue={source?.table ?? ''}
          />
        </FormField>
        <FormField
          label="Id column"
          id="idColumn"
          hint={`Fairfold’s own id, as ${idColumns[record]} in what the feed sends.`}
          error={form.errorFor('idColumn')}
        >
          <Input
            value={idColumn}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setIdColumn(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          label="Date column (optional)"
          id="dateColumn"
          hint="The day the figures are for. Left out, the day they were read is shown."
          error={form.errorFor('dateColumn')}
        >
          <Input
            name="dateColumn"
            autoComplete="off"
            spellCheck={false}
            defaultValue={source?.dateColumn ?? ''}
          />
        </FormField>
        <FormField label="How often" id="schedule" error={form.errorFor('schedule')}>
          <Select name="schedule" defaultValue={source?.schedule ?? 'daily'}>
            <option value="hourly">{scheduleWords.hourly}</option>
            <option value="daily">{scheduleWords.daily}</option>
            <option value="paused">{scheduleWords.paused}</option>
          </Select>
        </FormField>
      </div>
      <div id="figures" tabIndex={-1} className="flex flex-col gap-4">
        {form.errorFor('figures') !== undefined && (
          <p className="text-body text-danger">{form.errorFor('figures')}</p>
        )}
        {figures.map((figure, index) => (
          <FigureBoxes
            key={figure.id}
            index={index}
            figure={figure}
            alone={figures.length === 1}
            errorFor={form.errorFor}
            onChange={(next) => {
              setFigures((current) => current.map((item) => (item.id === next.id ? next : item)));
            }}
            onRemove={() => {
              setFigures((current) => current.filter(({ id }) => id !== figure.id));
            }}
          />
        ))}
        {figures.length < MAX_FIGURES && (
          <div>
            <Button
              onClick={() => {
                setFigures((current) => [...current, blankFigure()]);
              }}
            >
              Add another figure
            </Button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save and read now
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** A new source's form, once the feeds it can be read through are known. */
function NewSource(props: {
  save: (body: unknown, opened: Opened) => Promise<void>;
  onCancel: () => void;
}) {
  const { state, retry } = useLoad(loadFeeds);
  return (
    <WhenLoaded state={state} label="Loading your feeds" retry={retry}>
      {({ feeds }) => {
        const live = feeds.filter((feed) => !feed.archived);
        return live.length === 0 ? (
          <Notice tone="info" title="Set up a feed first">
            Figures are read through a feed, with the key or password it already has. Set one up
            above, then come back here.
          </Notice>
        ) : (
          <SourceForm source={null} feeds={live} {...props} />
        );
      }}
    </WhenLoaded>
  );
}

function SourceCard({
  source,
  onChange,
  onRead,
  onArchive,
}: {
  source: WarehouseSource;
  onChange: () => void;
  onRead: () => void;
  onArchive: () => void;
}) {
  const last = source.lastRead;
  const [historyOpen, setHistoryOpen] = useState(false);
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-divider p-gutter">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-body font-semibold break-words text-ink">{source.name}</h3>
          <p className="text-sm break-words text-muted">
            {figureRecords[source.record]}, from {source.table}:{' '}
            {list(source.figures.map(({ label }) => label))}
          </p>
        </div>
        <Tag tone={source.archived ? 'neutral' : source.schedule === 'paused' ? 'warning' : 'info'}>
          {source.archived ? 'Archived' : scheduleWords[source.schedule]}
        </Tag>
      </div>
      <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted">Last read</dt>
          <dd className="text-ink">
            {last === null
              ? 'Not read yet'
              : `${formatWhen(last.requestedAt)}: ${readWords(source, last)}`}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Figures last came back</dt>
          <dd className="text-ink">
            {source.lastWorked === null ? 'Never' : formatWhen(source.lastWorked)}
          </dd>
        </div>
      </dl>
      {last?.status === 'failed' && !source.archived && (
        <Notice tone="danger" title="The last read failed">
          {readWords(source, last)}
        </Notice>
      )}
      {last !== null && !source.archived && <LeftOut source={source} read={last} />}
      {!source.archived && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            aria-disabled={last?.status === 'waiting' || undefined}
            onClick={onRead}
          >
            Read now<span className="sr-only"> from {source.name}</span>
          </Button>
          <Button onClick={onChange}>
            Change<span className="sr-only"> {source.name}</span>
          </Button>
          <Button variant="dangerOutline" onClick={onArchive}>
            Archive<span className="sr-only"> {source.name}</span>
          </Button>
        </div>
      )}
      <Disclosure
        label={
          <>
            Read history<span className="sr-only"> for {source.name}</span>
          </>
        }
        onToggle={(open) => {
          if (open) setHistoryOpen(true);
        }}
      >
        {historyOpen && <ReadHistory key={last?.id ?? 'none'} source={source} />}
      </Disclosure>
    </li>
  );
}

function Sources({ initial }: { initial: readonly WarehouseSource[] }) {
  const stepUp = useStepUp();
  const [sources, setSources] = useState(initial);
  const [editing, setEditing] = useState<WarehouseSource | 'new' | null>(null);
  const [archiving, setArchiving] = useState<WarehouseSource | null>(null);
  const [said, setSaid] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const put = (source: WarehouseSource) => {
    setSources((current) =>
      current.some((item) => item.id === source.id)
        ? current.map((item) => (item.id === source.id ? source : item))
        : [...current, source],
    );
  };
  const failed = (error: unknown) => {
    setSaid({
      tone: 'danger',
      text: asProblem(error)?.detail ?? 'Something went wrong. Try again.',
    });
  };

  async function save(body: unknown, opened: Opened) {
    const target = editing;
    const saved = await stepUp.run(() =>
      target === 'new' || target === null
        ? callApi(createWarehouseSource, { body: body as never })
        : opened((options) =>
            callApi(
              changeWarehouseSource,
              { params: { sourceId: target.id }, body: body as never },
              options,
            ),
          ),
    );
    if (saved === null) return;
    put(saved);
    setEditing(null);
    setSaid({
      tone: 'success',
      text: `${saved.name} saved. It will be read in the next minute or two, and its read history shows how that went.`,
    });
  }

  async function read(source: WarehouseSource) {
    try {
      const asked = await callApi(readWarehouseSource, { params: { sourceId: source.id } });
      put({ ...source, lastRead: asked });
      setSaid({
        tone: 'success',
        text: `${source.name} will be read in the next minute or two. Its read history shows how it went.`,
      });
    } catch (error) {
      failed(error);
    }
  }

  async function archive(source: WarehouseSource) {
    try {
      const archived = await stepUp.run(() =>
        callApi(archiveWarehouseSource, { params: { sourceId: source.id } }),
      );
      if (archived === null) return;
      put(archived);
      setSaid({
        tone: 'success',
        text: `${source.name} archived. Its figures are gone from every record.`,
      });
    } catch (error) {
      failed(error);
    }
  }

  return (
    <Panel
      title="Figures from your warehouse"
      actions={
        editing === null && (
          <Button
            onClick={() => {
              setSaid(null);
              setEditing('new');
            }}
          >
            Bring figures back
          </Button>
        )
      }
    >
      <p className="max-w-prose text-body text-ink">
        Work something out in your own warehouse, such as a risk score or a deprivation decile, and
        show it here on the organisation or grant it is about. Lists, segments and reports can use
        it too. A figure says where it came from, and never changes what your team recorded, a
        decision or a payment.{' '}
        <a href={GUIDE_URL} target="_blank" rel="noreferrer">
          How to lay out the table<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </p>
      <p role="status" className="text-body text-ink empty:hidden">
        {said?.tone === 'success' ? said.text : ''}
      </p>
      {said?.tone === 'danger' && (
        <div role="alert">
          <Notice tone="danger" title="That did not work">
            {said.text}
          </Notice>
        </div>
      )}
      {editing === 'new' && (
        <NewSource
          save={save}
          onCancel={() => {
            setEditing(null);
          }}
        />
      )}
      {editing !== null && editing !== 'new' && (
        <SourceForm
          key={editing.id}
          source={editing}
          feeds={[]}
          save={save}
          onCancel={() => {
            setEditing(null);
          }}
        />
      )}
      {sources.every(({ archived }) => archived) && editing === null && (
        <p className="text-body text-muted">Nothing comes back from your warehouse yet.</p>
      )}
      {sources.length > 0 && (
        <ul className="flex flex-col gap-3">
          {sources.map((source) => (
            <SourceCard
              key={source.id}
              source={source}
              onChange={() => {
                setSaid(null);
                setEditing(source);
              }}
              onRead={() => {
                if (source.lastRead?.status !== 'waiting') void read(source);
              }}
              onArchive={() => {
                setArchiving(source);
              }}
            />
          ))}
        </ul>
      )}
      <Dialog
        open={archiving !== null}
        onOpenChange={(open) => {
          if (!open) setArchiving(null);
        }}
        title={`Archive ${archiving?.name ?? 'this source'}?`}
        description="It is read no more, and its figures come off every record, list and report. Your warehouse keeps the table, and the read history stays here."
        actions={
          <>
            <Button
              variant="danger"
              onClick={() => {
                const source = archiving;
                setArchiving(null);
                if (source !== null) void archive(source);
              }}
            >
              Archive source
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setArchiving(null);
              }}
            >
              Keep source
            </Button>
          </>
        }
      />
      {stepUp.dialog}
    </Panel>
  );
}

/** The figures that come back from the funder's warehouse, for those who may set feeds up. */
export function SourcesSection() {
  const { state, retry } = useLoad(loadSources);
  return (
    <WhenLoaded state={state} label="Loading figures from your warehouse" retry={retry}>
      {({ sources }) => <Sources initial={sources} />}
    </WhenLoaded>
  );
}
