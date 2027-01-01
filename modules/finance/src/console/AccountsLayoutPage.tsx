// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The layout of the file an accounts package imports (ADR 0088): which
// columns it has, in what order and under what headings. A made-up record
// is written out below as it stands, by the same code that writes the real
// file, so a member can hold it against the package's own template.

import {
  Button,
  Checkbox,
  ChoiceField,
  ConfirmButton,
  ErrorSummary,
  FormDialog,
  FormField,
  Link,
  PageHeader,
  Panel,
  RadioGroup,
  SaidNotice,
  Select,
  TextField,
  useCan,
  useLeaveGuard,
  useLoad,
  useStepUp,
  useSubmit,
  WhenLoaded,
  wholeOf,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  canBeCut,
  fileColumns,
  fileColumnSchema,
  fileDates,
  fileLayoutSchema,
  fileRows,
  fileSeparators,
  fileStarts,
  financeMessages,
  isOfCategory,
  MAX_FILE_COLUMNS,
  startingLayout,
} from '../contracts/index.ts';
import type {
  AccountsChoices,
  FileColumn,
  FileColumnKind,
  FileDates,
  FileLayout,
  FileSeparator,
  FileStart,
  Journal,
} from '../contracts/index.ts';
import { FileRows, NoFile } from './accounts-parts.tsx';
import { loadAccountsSettings, saveAccountsLayout } from './loaders.ts';
import { PaymentsScreen, refuse } from './owed-parts.tsx';
import {
  ACCOUNTS_CODES_PATH,
  ACCOUNTS_PATH,
  ACCOUNTS_SETTINGS_PATH,
  PAYMENTS_PATH,
} from './paths.ts';

const TITLE = 'Layout of the file';

const entries = <K extends string, V>(record: Readonly<Record<K, V>>) =>
  Object.entries(record) as [K, V][];

type Categories = AccountsChoices['categories'];

/** Two made-up records, coded to the organisation's own list where it has one. */
function madeUp(choices: AccountsChoices, currency: string): Journal[] {
  const [grants, payable] = choices.accounts;
  const [bank] = choices.banks;
  const options = choices.categories.flatMap(({ id, name, options: [first] }) =>
    first === undefined
      ? []
      : [{ categoryId: id, category: name, code: first.code ?? first.id, name: first.name }],
  );
  const line = (
    account: { id: string; name: string } | undefined,
    other: string,
    amountMinor: number,
    own: Journal['lines'][number]['options'] = [],
  ) => ({
    accountCode: account?.id ?? other,
    accountName: account?.name ?? 'Your account',
    amountMinor,
    options: own,
  });
  const shared = { payee: 'Riverside Trust', payeeReference: 'R0012', currency };
  return [
    {
      ...shared,
      number: 'FF-7Q2M4K9ABC',
      dated: '2027-03-01',
      dueOn: null,
      what: 'Payment',
      detail: 'Warm Rooms',
      bankReference: 'FFE202783647',
      lines: [line(grants, '4000', 1_250_00, options), line(bank, '1200', -1_250_00)],
    },
    {
      ...shared,
      number: 'FF-3H8N5P2XYZ',
      dated: '2027-03-31',
      dueOn: '2027-04-30',
      what: 'Money owed',
      detail: 'Warm Rooms',
      bankReference: '',
      lines: [line(payable ?? grants, '1100', 320_50), line(grants, '4000', -320_50, options)],
    },
  ];
}

/** What a column holds, in full: "Department: its code" for one about a category. */
function columnWords({ holds, categoryId, text }: FileColumn, categories: Categories): string {
  if (holds === 'text') return text === '' ? 'Left empty' : `"${text}" on every line`;
  if (!isOfCategory(holds)) return fileColumns[holds].label;
  const name = categories.find(({ id }) => id === categoryId)?.name ?? 'A category no longer there';
  return `${name}: ${
    holds === 'option_code'
      ? "the option's code"
      : holds === 'option_name'
        ? "the option's name"
        : "the category's name"
  }`;
}

const FIELDS = ['holds', 'categoryId', 'text', 'heading', 'most'] as const;

function ColumnDialog({
  column,
  categories,
  onClose,
  onDone,
}: {
  /** The one to change, or null for a new one. */
  column: FileColumn | null;
  categories: Categories;
  onClose: () => void;
  onDone: (column: FileColumn) => void;
}) {
  const [holds, setHolds] = useState<FileColumnKind>(column?.holds ?? 'number');
  const [heading, setHeading] = useState(column?.heading ?? '');
  const [text, setText] = useState(column?.text ?? '');
  const [categoryId, setCategoryId] = useState(column?.categoryId ?? categories[0]?.id ?? '');
  const [most, setMost] = useState(
    column === null || column.most === null ? '' : String(column.most),
  );
  const [first, setFirst] = useState(column?.first ?? false);
  const ofJournal = fileColumns[holds].of === 'journal';
  const form = useSubmit(FIELDS, () => {
    const checked = fileColumnSchema.safeParse({
      holds,
      heading,
      text: holds === 'text' ? text : '',
      categoryId: isOfCategory(holds) && categoryId !== '' ? categoryId : null,
      most: canBeCut(holds) ? wholeOf('most', most, financeMessages.fileMost) : null,
      first: ofJournal && first,
    });
    if (!checked.success) {
      const [issue] = checked.error.issues;
      return refuse(String(issue?.path[0] ?? 'holds'), issue?.message ?? 'Check the column.');
    }
    onDone(checked.data);
    return Promise.resolve();
  });
  // Without a category there is nothing for a column about one to hold.
  const offered = entries(fileColumns).filter(
    ([kind]) => categories.length > 0 || !isOfCategory(kind),
  );
  return (
    <FormDialog
      title={column === null ? 'Add a column' : 'Change the column'}
      submit={column === null ? 'Add it' : 'Done'}
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="holds"
        label="What it holds"
        hint={fileColumns[holds].about}
        value={holds}
        onChange={(value) => {
          setHolds(value as FileColumnKind);
        }}
        options={offered.map(([value, { label }]) => ({ value, label }))}
      />
      {isOfCategory(holds) && (
        <ChoiceField
          form={form}
          id="categoryId"
          label="Which category"
          value={categoryId}
          onChange={setCategoryId}
          options={categories.map(({ id, name }) => ({ value: id, label: name }))}
        />
      )}
      {holds === 'text' && (
        <TextField
          form={form}
          id="text"
          label="The words"
          optional
          hint="Leave it empty for a column your package wants and you have nothing to put in."
          value={text}
          onChange={setText}
        />
      )}
      <TextField
        form={form}
        id="heading"
        label="Heading"
        optional
        hint="Exactly as your package has it."
        value={heading}
        onChange={setHeading}
      />
      {canBeCut(holds) && (
        <TextField
          form={form}
          id="most"
          label="Most characters it can hold"
          optional
          numeric
          hint="Longer words are cut to fit. Leave it empty if your package has no limit."
          className="max-w-32"
          value={most}
          onChange={setMost}
        />
      )}
      {ofJournal && (
        <Checkbox
          id="first"
          label="Only on the first line of each journal"
          checked={first}
          onCheckedChange={setFirst}
        />
      )}
    </FormDialog>
  );
}

function StartAgain({
  categories,
  onChosen,
}: {
  categories: Categories;
  onChosen: (layout: FileLayout) => void;
}) {
  const [start, setStart] = useState<FileStart>('plain');
  return (
    <div className="flex flex-wrap items-end gap-3">
      <FormField
        id="start"
        label="Start from another package's layout"
        hint={fileStarts[start].about}
        className="w-full max-w-md"
      >
        <Select
          value={start}
          onChange={(event) => {
            setStart(event.currentTarget.value as FileStart);
          }}
        >
          {entries(fileStarts).map(([value, { label }]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </FormField>
      <ConfirmButton
        label="Use this layout"
        title={`Start again from the layout for ${start === 'plain' ? 'a plain journal' : fileStarts[start].label}?`}
        detail="It replaces the columns and formats on this page. Nothing is saved until you save the layout."
        submit="Use it"
        tone="primary"
        variant="secondary"
        action={() => Promise.resolve(startingLayout(start, categories))}
        onDone={onChosen}
      />
    </div>
  );
}

function Layout({
  saved,
  updatedAt,
  choices,
  currency,
}: {
  saved: FileLayout;
  /** When it was last changed. */
  updatedAt: string | null;
  choices: AccountsChoices;
  currency: string;
}) {
  const canManage = useCan('finance.accounts.manage');
  const stepUp = useStepUp();
  const [layout, setLayout] = useState(saved);
  const [dirty, setDirty] = useState(false);
  /** What saving did: a notice with a tick. */
  const [said, setSaid] = useState('');
  /** What the last change to the layout did, before it is saved: a quiet line, so it is not taken for saved. */
  const [note, setNote] = useState('');
  /** Which column is being changed, or how many there are for a new one. */
  const [open, setOpen] = useState<number | null>(null);
  useLeaveGuard(dirty);
  const { categories } = choices;
  const { columns } = layout;
  const change = (next: Partial<FileLayout>) => {
    setLayout((now) => ({ ...now, ...next }));
    setDirty(true);
    setSaid('');
    setNote('');
  };
  const move = (from: number, by: -1 | 1) => {
    const next = [...columns];
    next.splice(from + by, 0, ...next.splice(from, 1));
    change({ columns: next });
    setNote(`Moved to ${String(from + by + 1)} of ${String(columns.length)}.`);
  };
  const opened = useOpened({ updatedAt });
  const form = useSubmit(['columns', 'debitWord', 'creditWord'], async () => {
    const checked = fileLayoutSchema.safeParse(layout);
    if (!checked.success) {
      const [issue] = checked.error.issues;
      return refuse(String(issue?.path[0] ?? 'columns'), issue?.message ?? 'Check the layout.');
    }
    const answer = await stepUp.run(() =>
      opened((options) => saveAccountsLayout(checked.data, options)),
    );
    if (answer === null) return;
    setLayout(checked.data);
    setDirty(false);
    setNote('');
    setSaid(
      'Layout saved. Every file is laid out this way from now on, including those made already.',
    );
  });
  const sided = columns.some(({ holds }) => holds === 'side');
  const columnsProblem = form.errorFor('columns');
  const shown = (
    <Panel title="How a file looks">
      <p className="text-body text-muted">
        Two made-up records, laid out as above. Hold it against the template or sample file your
        package gives you, and try a small file before a large one.
      </p>
      <FileRows
        caption="A made-up file in this layout"
        headings={columns.map(({ heading }) => heading)}
        rows={fileRows(madeUp(choices, currency), layout)}
      />
    </Panel>
  );
  const columnName = (column: FileColumn, at: number) =>
    column.heading === '' ? `Column ${String(at + 1)}` : column.heading;
  // The dialogs hold forms of their own, so this one is only around its button.
  return (
    <div className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <SaidNotice>{said}</SaidNotice>
      <p role="status" className="text-body text-muted empty:hidden">
        {note}
      </p>
      <Panel
        title="Columns"
        actions={
          canManage &&
          columns.length < MAX_FILE_COLUMNS && (
            <Button
              onClick={() => {
                setOpen(columns.length);
              }}
            >
              Add a column
            </Button>
          )
        }
      >
        <p className="text-body text-muted">
          In the order your package wants them. Every record is a journal: two lines or more, whose
          debits and credits come to the same.
          {categories.length === 0 && (
            <>
              {' '}
              To have a column for a department or the like, add a category to{' '}
              <Link to={ACCOUNTS_CODES_PATH}>your account codes</Link> first.
            </>
          )}
        </p>
        {columnsProblem !== undefined && (
          <p className="text-body font-medium text-danger">{columnsProblem}</p>
        )}
        <ol
          id="columns"
          tabIndex={-1}
          className="flex flex-col divide-y divide-divider rounded-md border border-divider"
        >
          {columns.map((column, at) => {
            const name = columnName(column, at);
            return (
              <li key={at} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <span className="w-6 text-muted">{at + 1}</span>
                <span className="min-w-40 flex-1">
                  <span className="font-medium text-ink">
                    {column.heading === '' ? 'No heading' : column.heading}
                  </span>
                  <span className="block text-sm text-muted">
                    {columnWords(column, categories)}
                    {column.most !== null && `, up to ${String(column.most)} characters`}
                    {column.first && ', on the first line only'}
                  </span>
                </span>
                {canManage && (
                  <span className="flex flex-wrap gap-1">
                    {at > 0 && (
                      <Button
                        variant="quiet"
                        onClick={() => {
                          move(at, -1);
                        }}
                      >
                        Up<span className="sr-only"> {name}</span>
                      </Button>
                    )}
                    {at < columns.length - 1 && (
                      <Button
                        variant="quiet"
                        onClick={() => {
                          move(at, 1);
                        }}
                      >
                        Down<span className="sr-only"> {name}</span>
                      </Button>
                    )}
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen(at);
                      }}
                    >
                      Change<span className="sr-only"> {name}</span>
                    </Button>
                    {columns.length > 1 && (
                      <Button
                        variant="quiet"
                        onClick={() => {
                          change({ columns: columns.filter((_, each) => each !== at) });
                          setNote(`${name} removed. Save the layout to keep the change.`);
                        }}
                      >
                        Remove<span className="sr-only"> {name}</span>
                      </Button>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </Panel>
      {canManage && (
        <Panel title="Formats">
          <div className="flex max-w-2xl flex-col gap-5">
            <RadioGroup
              id="dates"
              legend="Dates"
              name="dates"
              value={layout.dates}
              onValueChange={(value) => {
                change({ dates: value as FileDates });
              }}
              options={[
                { value: 'uk', label: `Day first, like ${fileDates.uk}` },
                { value: 'iso', label: `Year first, like ${fileDates.iso}` },
                { value: 'us', label: `Month first, like ${fileDates.us}` },
              ]}
            />
            <RadioGroup
              id="separator"
              legend="Between the columns"
              name="separator"
              value={layout.separator}
              onValueChange={(value) => {
                change({ separator: value as FileSeparator });
              }}
              options={entries(fileSeparators).map(([value, label]) => ({ value, label }))}
            />
            {sided && (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  form={form}
                  id="debitWord"
                  label="The word for a debit"
                  value={layout.debitWord}
                  onChange={(debitWord) => {
                    change({ debitWord });
                  }}
                />
                <TextField
                  form={form}
                  id="creditWord"
                  label="The word for a credit"
                  value={layout.creditWord}
                  onChange={(creditWord) => {
                    change({ creditWord });
                  }}
                />
              </div>
            )}
            <Checkbox
              id="header"
              label="Start the file with a row of headings"
              checked={layout.header}
              onCheckedChange={(header) => {
                change({ header });
              }}
            />
            <StartAgain
              categories={categories}
              onChosen={(next) => {
                change(next);
                setNote('Laid out again. Check it below, then save it.');
              }}
            />
          </div>
        </Panel>
      )}
      {shown}
      {canManage && (
        <form noValidate onSubmit={form.onSubmit}>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save the layout
          </Button>
        </form>
      )}
      {open !== null && (
        <ColumnDialog
          column={columns[open] ?? null}
          categories={categories}
          onClose={() => {
            setOpen(null);
          }}
          onDone={(column) => {
            change({
              columns:
                open === columns.length
                  ? [...columns, column]
                  : columns.map((each, at) => (at === open ? column : each)),
            });
            setOpen(null);
          }}
        />
      )}
      {stepUp.dialog}
    </div>
  );
}

export default function AccountsLayoutPage() {
  const { state, retry } = useLoad(loadAccountsSettings);
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="The columns and formats your accounts package expects. Everyone in your organisation downloads files laid out this way."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Your accounts package', to: ACCOUNTS_PATH },
          { label: 'Accounts link settings', to: ACCOUNTS_SETTINGS_PATH },
          { label: TITLE },
        ]}
      />
      <WhenLoaded state={state} label="Loading the layout" retry={retry}>
        {({ overview, choices }) => {
          const layout = overview.link?.layout ?? null;
          return choices === null || layout === null ? (
            <NoFile />
          ) : (
            <Layout
              saved={layout}
              updatedAt={overview.link?.layoutUpdatedAt ?? null}
              choices={choices}
              currency={overview.link?.organisationCurrency ?? 'GBP'}
            />
          );
        }}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
