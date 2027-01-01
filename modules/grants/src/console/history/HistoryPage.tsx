// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants history (#215): every import of applications, decisions and
// payments from the funder's earlier system, with how far each has got, and
// a way to start another. Starting reads the file here in the browser and
// matches its columns to Fairfold's fields (from a saved matching, or an
// earlier import's mapping, where the headings fit); the import's own page then checks every
// row and loads the rows that are ready.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  CheckboxGroup,
  DataTable,
  DateOrderField,
  EmptyState,
  fittingMatching,
  FormField,
  ImportSetupProblem,
  Input,
  Link,
  MatchingField,
  Meter,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  SaveMatchingField,
  Select,
  Stats,
  useImportSetup,
  useSaveMatching,
  useLocation,
  useLoad,
  useNavigate,
  ValueMeanings,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { fileWords } from '@pixel-scientists/ui/tool';
import { useMemo, useState } from 'react';
import type { InputHTMLAttributes } from 'react';

import {
  distinctValues,
  guessMapping,
  historyKindLabels,
  historyOutcomeLabels,
  historyOutcomes,
  mappingFrom,
  matchingOf,
  MAX_LISTED_HISTORY_IMPORTS,
  readHistoryFile,
  startHistoryImport,
  withOutcomes,
} from '../../contracts/index.ts';
import type {
  ApplicationMapping,
  HistoryImport,
  HistoryKind,
  HistoryMapping,
  HistoryOutcome,
  PaymentMapping,
  HistoryProgramme,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { HistoryGuard } from './Guard.tsx';
import {
  count,
  historyImportPath,
  keepFile,
  loadHistoryImports,
  type ChosenFile,
} from './words.ts';

/** A file picker. */
function FilePicker(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <Input {...props} type="file" />;
}

const NONE = '';

/** A heading picker: one of the file's headings, or none for an optional field. */
function ColumnSelect({
  id,
  label,
  hint,
  headings,
  value,
  optional,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  headings: readonly string[];
  value: string | null;
  optional?: boolean;
  onChange: (value: string | null) => void;
}) {
  return (
    <FormField id={id} label={optional === true ? `${label} (optional)` : label} hint={hint}>
      <Select
        value={value ?? NONE}
        onChange={(event) => {
          const next = event.currentTarget.value;
          onChange(next === NONE ? null : next);
        }}
      >
        <option value={NONE}>{optional === true ? 'Not in this file' : 'Choose a column'}</option>
        {headings.map((heading) => (
          <option key={heading} value={heading}>
            {heading}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

function ApplicationColumns({
  file,
  mapping,
  rounds,
  onChange,
}: {
  file: ChosenFile;
  mapping: ApplicationMapping;
  rounds: readonly { id: string; title: string }[];
  onChange: (next: ApplicationMapping) => void;
}) {
  const { columns } = mapping;
  const set = (change: Partial<ApplicationMapping['columns']>) => {
    onChange({ ...mapping, columns: { ...columns, ...change } });
  };
  const named = new Set(
    [
      columns.reference,
      columns.round,
      columns.organisation,
      columns.organisationName,
      columns.contactEmail,
      columns.submittedOn,
      columns.outcome,
      columns.awarded,
      columns.decidedOn,
    ].filter((heading) => heading !== null && heading !== ''),
  );
  const outcomeValues = columns.outcome === null ? [] : distinctValues(file, columns.outcome);
  const outcomeOf = (value: string): HistoryOutcome | '' =>
    mapping.outcomes.find((item) => item.value === value)?.outcome ?? '';
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 md:grid-cols-2">
        <ColumnSelect
          id="map-reference"
          label="Reference in your earlier system"
          hint="Kept on the application, so payments and files can find it."
          headings={file.headings}
          value={columns.reference === '' ? null : columns.reference}
          onChange={(value) => {
            set({ reference: value ?? '' });
          }}
        />
        <ColumnSelect
          id="map-submitted"
          label="Date submitted"
          headings={file.headings}
          value={columns.submittedOn === '' ? null : columns.submittedOn}
          onChange={(value) => {
            set({ submittedOn: value ?? '' });
          }}
        />
        <ColumnSelect
          id="map-round"
          label="Round"
          optional
          hint="Matched to a round of the programme by its title."
          headings={file.headings}
          value={columns.round}
          onChange={(value) => {
            set({ round: value });
          }}
        />
        {columns.round === null && (
          <FormField id="map-round-fixed" label="Load every row into">
            <Select
              value={mapping.roundId ?? NONE}
              onChange={(event) => {
                const value = event.currentTarget.value;
                onChange({ ...mapping, roundId: value === NONE ? null : value });
              }}
            >
              <option value={NONE}>Choose a round</option>
              {rounds.map((round) => (
                <option key={round.id} value={round.id}>
                  {round.title}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <ColumnSelect
          id="map-organisation"
          label="Organisation identifier"
          optional
          hint="A Fairfold id or an identifier such as GB-CHC-1234567."
          headings={file.headings}
          value={columns.organisation}
          onChange={(value) => {
            set({ organisation: value });
          }}
        />
        <ColumnSelect
          id="map-organisation-name"
          label="Organisation name"
          optional
          hint="Matched exactly when the identifier finds nothing."
          headings={file.headings}
          value={columns.organisationName}
          onChange={(value) => {
            set({ organisationName: value });
          }}
        />
        <ColumnSelect
          id="map-email"
          label="Contact email address"
          optional
          hint="Without it, the organisation's first contact in the CRM is taken."
          headings={file.headings}
          value={columns.contactEmail}
          onChange={(value) => {
            set({ contactEmail: value });
          }}
        />
        <ColumnSelect
          id="map-outcome"
          label="Outcome"
          optional
          hint="Without it, every application loads with no decision."
          headings={file.headings}
          value={columns.outcome}
          onChange={(value) => {
            const next = withOutcomes(
              { ...mapping, columns: { ...columns, outcome: value } },
              file,
            );
            if (next.kind === 'applications') onChange(next);
          }}
        />
        <ColumnSelect
          id="map-awarded"
          label="Amount awarded"
          optional
          headings={file.headings}
          value={columns.awarded}
          onChange={(value) => {
            set({ awarded: value });
          }}
        />
        <ColumnSelect
          id="map-decided"
          label="Date decided"
          optional
          hint="Without it, the date submitted."
          headings={file.headings}
          value={columns.decidedOn}
          onChange={(value) => {
            set({ decidedOn: value });
          }}
        />
      </div>
      <ValueMeanings
        id="outcome"
        legend="What does the file mean by each outcome?"
        values={outcomeValues}
        options={historyOutcomes.map((outcome) => ({
          value: outcome,
          label: historyOutcomeLabels[outcome],
        }))}
        meaning={outcomeOf}
        onChange={(value, means) => {
          const outcome = historyOutcomes.find((each) => each === means);
          const rest = mapping.outcomes.filter((item) => item.value !== value);
          onChange({
            ...mapping,
            outcomes: outcome === undefined ? rest : [...rest, { value, outcome }],
          });
        }}
      />
      <CheckboxGroup
        legend="Columns to keep as answers"
        hint="Each becomes a question on a read-only form for these applications."
        name="map-answers"
        values={columns.answers}
        onValuesChange={(values) => {
          set({ answers: values });
        }}
        options={file.headings
          .filter((heading) => !named.has(heading))
          .map((heading) => ({ value: heading, label: heading }))}
      />
    </div>
  );
}

function PaymentColumns({
  file,
  mapping,
  onChange,
}: {
  file: ChosenFile;
  mapping: PaymentMapping;
  onChange: (next: PaymentMapping) => void;
}) {
  const set = (change: Partial<PaymentMapping['columns']>) => {
    onChange({ ...mapping, columns: { ...mapping.columns, ...change } });
  };
  const required = (value: string) => (value === '' ? null : value);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <ColumnSelect
        id="map-reference"
        label="Payment reference"
        headings={file.headings}
        value={required(mapping.columns.reference)}
        onChange={(value) => {
          set({ reference: value ?? '' });
        }}
      />
      <ColumnSelect
        id="map-application"
        label="Application reference"
        hint="The reference loaded with the application, or its Fairfold id."
        headings={file.headings}
        value={required(mapping.columns.application)}
        onChange={(value) => {
          set({ application: value ?? '' });
        }}
      />
      <ColumnSelect
        id="map-paid"
        label="Date paid"
        headings={file.headings}
        value={required(mapping.columns.paidOn)}
        onChange={(value) => {
          set({ paidOn: value ?? '' });
        }}
      />
      <ColumnSelect
        id="map-amount"
        label="Amount paid"
        headings={file.headings}
        value={required(mapping.columns.amount)}
        onChange={(value) => {
          set({ amount: value ?? '' });
        }}
      />
      <ColumnSelect
        id="map-currency"
        label="Currency"
        optional
        hint="Without it, the currency of the application's round."
        headings={file.headings}
        value={mapping.columns.currency}
        onChange={(value) => {
          set({ currency: value });
        }}
      />
    </div>
  );
}

/**
 * The mapping without a round it cannot use: one of another programme, as an
 * earlier import may have left, or any round where a column names them.
 */
function roundInProgramme(
  mapping: HistoryMapping | null,
  rounds: readonly { readonly id: string }[],
): HistoryMapping | null {
  if (mapping?.kind !== 'applications' || mapping.roundId === null) return mapping;
  const usable = mapping.columns.round === null && rounds.some(({ id }) => id === mapping.roundId);
  return usable ? mapping : { ...mapping, roundId: null };
}

/** What is missing before the import can start, in words. */
function missing(mapping: HistoryMapping, programmeId: string): string | null {
  if (mapping.kind === 'payments') {
    const { reference, application, paidOn, amount } = mapping.columns;
    return [reference, application, paidOn, amount].includes('')
      ? 'Choose the columns for the payment reference, application reference, date paid and amount.'
      : null;
  }
  if (programmeId === '') return 'Choose the programme the applications were made to.';
  if (mapping.columns.reference === '' || mapping.columns.submittedOn === '') {
    return 'Choose the columns for the reference and the date submitted.';
  }
  if (mapping.columns.round === null && mapping.roundId === null) {
    return 'Choose a round column, or the round every row loads into.';
  }
  return null;
}

/** The kind of file another page asked to start with, as `?kind=payments`. */
function useAskedKind(): HistoryKind | null {
  const asked = new URLSearchParams(useLocation().search).get('kind');
  return asked === 'applications' || asked === 'payments' ? asked : null;
}

function StartImport({
  earlier,
  programmes,
  onCancel,
}: {
  earlier: readonly HistoryImport[];
  programmes: readonly HistoryProgramme[];
  onCancel: () => void;
}) {
  const navigate = useNavigate();
  const [kind, setKind] = useState<HistoryKind>(useAskedKind() ?? 'applications');
  const [title, setTitle] = useState('');
  const [programmeId, setProgrammeId] = useState('');
  const [file, setFile] = useState<ChosenFile | null>(null);
  /** The mapping once it is changed by hand. */
  const [edited, setEdited] = useState<HistoryMapping | null>(null);
  /** The matching to start from: null for none, undefined for the one that fits. */
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [saveAs, setSaveAs] = useState<string | null>(null);
  const { allowed, problem: setupProblem, retry, setup } = useImportSetup(kind);
  const saveMatching = useSaveMatching(setup.matchings);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const sameKind = earlier.filter((item) => item.kind === kind);
  const rounds = programmes.find((programme) => programme.id === programmeId)?.rounds ?? [];

  const last = sameKind[0]?.mapping;
  const matching =
    file === null || picked === null
      ? null
      : picked === undefined
        ? fittingMatching(setup.matchings, file.headings)
        : (setup.matchings.find(({ id }) => id === picked) ?? null);
  const start = useMemo((): HistoryMapping | null => {
    if (file === null) return null;
    const saved = matching === null ? null : mappingFrom(matching, file);
    // A matching of another kind is one still to be replaced as the kind changes.
    return saved?.kind === kind
      ? saved
      : withOutcomes(guessMapping(kind, file.headings, last), file);
  }, [file, kind, last, matching]);
  const mapping = roundInProgramme(edited ?? start, rounds);

  function choose(next: ChosenFile | null) {
    setFile(next);
    setEdited(null);
    setPicked(undefined);
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (title.trim() === '') {
          setProblem('Name the import, such as Applications 2015 to 2020.');
          return;
        }
        if (file === null || mapping === null) {
          setProblem('Choose the CSV file to load.');
          return;
        }
        const gap = missing(mapping, programmeId);
        if (gap !== null) {
          setProblem(gap);
          return;
        }
        if (saveAs?.trim() === '') {
          setProblem('Enter a name for the matching, or do not save it.');
          return;
        }
        setBusy(true);
        setProblem('');
        const kept =
          saveAs === null
            ? Promise.resolve(null)
            : saveMatching({
                ...matchingOf(mapping),
                name: saveAs,
                sourceId: matching?.source?.id ?? null,
              });
        kept
          .then(() =>
            call(startHistoryImport, {
              body: {
                title,
                programmeId: mapping.kind === 'applications' ? programmeId : null,
                mapping,
                rowCount: file.rows.length,
              },
            }),
          )
          .then((started) => {
            keepFile(started.id, file);
            navigate(historyImportPath(started.id));
          })
          .catch((error: unknown) => {
            setProblem(asProblem(error)?.detail ?? 'The import could not be started. Try again.');
            setBusy(false);
          });
      }}
    >
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <RadioGroup
        legend="What the file holds"
        name="history-kind"
        value={kind}
        onValueChange={(value) => {
          setKind(value as HistoryKind);
          setEdited(null);
          setPicked(undefined);
          setSaveAs(null);
        }}
        options={[
          {
            value: 'applications',
            label: historyKindLabels.applications,
            hint: 'One row for each application, with its outcome and any award. Load these first.',
          },
          {
            value: 'payments',
            label: historyKindLabels.payments,
            hint: 'One row for each payment, naming the application it paid.',
          },
        ]}
      />
      <ImportSetupProblem problem={setupProblem} retry={retry} />
      <div className="grid gap-4 md:grid-cols-2">
        <FormField id="history-title" label="Name of the import">
          <Input
            value={title}
            maxLength={200}
            onChange={(event) => {
              setTitle(event.currentTarget.value);
            }}
          />
        </FormField>
        {kind === 'applications' && (
          <FormField id="history-programme" label="Programme">
            <Select
              value={programmeId}
              onChange={(event) => {
                setProgrammeId(event.currentTarget.value);
                if (edited?.kind === 'applications') setEdited({ ...edited, roundId: null });
              }}
            >
              <option value="">Choose a programme</option>
              {programmes.map((programme) => (
                <option key={programme.id} value={programme.id}>
                  {programme.title}
                </option>
              ))}
            </Select>
          </FormField>
        )}
      </div>
      <FormField
        id="history-file"
        label="CSV file"
        hint="The first row names the columns. Any number of rows: the file stays on this computer and goes up a page at a time."
      >
        <FilePicker
          accept=".csv,text/csv"
          onChange={(event) => {
            const picked = event.currentTarget.files?.[0];
            if (picked === undefined) {
              choose(null);
              return;
            }
            void fileWords(picked).then((text) => {
              const read = readHistoryFile(text);
              if ('refusal' in read) {
                setProblem(read.refusal);
                choose(null);
                return;
              }
              setProblem('');
              choose({ ...read, name: picked.name });
            });
          }}
        />
      </FormField>
      {file !== null && mapping !== null && (
        <Panel title={`Columns of ${file.name}`} headingLevel="h3">
          <div className="flex flex-col gap-5">
            <p className="text-body text-muted">
              {count(file.rows.length)} {file.rows.length === 1 ? 'row' : 'rows'} and{' '}
              {count(file.headings.length)} {file.headings.length === 1 ? 'column' : 'columns'}.
              {matching === null &&
                sameKind[0] !== undefined &&
                ` Columns are matched as in ${sameKind[0].title} where the headings are the same.`}
            </p>
            <MatchingField
              matchings={setup.matchings}
              value={matching?.id ?? null}
              onChange={(next) => {
                setPicked(next?.id ?? null);
                setEdited(null);
              }}
            />
            {mapping.kind === 'applications' ? (
              <ApplicationColumns
                file={file}
                mapping={mapping}
                rounds={rounds}
                onChange={setEdited}
              />
            ) : (
              <PaymentColumns file={file} mapping={mapping} onChange={setEdited} />
            )}
            <DateOrderField
              value={mapping.dates}
              onChange={(dates) => {
                setEdited({ ...mapping, dates });
              }}
            />
            {allowed && (
              <SaveMatchingField value={saveAs} onChange={setSaveAs} suggested={matching?.name} />
            )}
          </div>
        </Panel>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={busy}>
          Start and check the file
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ImportsTable({ imports }: { imports: readonly HistoryImport[] }) {
  const tenantDay = useTenantDay();
  const columns: readonly Column<HistoryImport>[] = [
    {
      key: 'title',
      header: 'Import',
      rowHeader: true,
      cell: (item) => (
        <span className="block min-w-40 whitespace-normal">
          <Link to={historyImportPath(item.id)}>{item.title}</Link>
          <span className="block text-sm text-muted">
            {historyKindLabels[item.kind]}
            {item.programme !== null && ` for ${item.programme.title}`}, started{' '}
            {formatDate(tenantDay(item.createdAt))}
            {item.createdBy.name !== null && ` by ${item.createdBy.name}`}
          </span>
        </span>
      ),
    },
    { key: 'rows', header: 'Rows', align: 'end', cell: (item) => count(item.rows) },
    {
      key: 'loaded',
      header: 'Loaded',
      cell: (item) => (
        <div className="min-w-40">
          <Meter
            label={`Rows loaded from ${item.title}`}
            value={item.counts.loaded + item.counts.known}
            max={Math.max(item.rows, 1)}
            valueText={
              item.counts.known === 0
                ? `${count(item.counts.loaded)} of ${count(item.rows)}`
                : `${count(item.counts.loaded)} of ${count(item.rows)}, ${count(item.counts.known)} already here`
            }
            tone={item.counts.loaded + item.counts.known === item.rows ? 'success' : 'accent'}
          />
        </div>
      ),
    },
    {
      key: 'problems',
      header: 'Problems',
      align: 'end',
      cell: (item) => count(item.counts.problem),
    },
  ];
  return (
    <DataTable
      caption="History imports"
      captionHidden
      columns={columns}
      rows={imports}
      rowKey={(item) => item.id}
    />
  );
}

const loadEverything = () => loadHistoryImports();

function History() {
  const { state, retry } = useLoad(loadEverything, 'history');
  const asked = useAskedKind();
  const [starting, setStarting] = useState(asked !== null);
  // The page keeps its title while it loads or when it cannot, so it is never untitled.
  if (state.status !== 'ready') {
    return (
      <>
        <PageHeader title="Grants history" />
        <WhenLoaded state={state} label="Loading grants history" retry={retry}>
          {() => null}
        </WhenLoaded>
      </>
    );
  }
  return (
    <WhenLoaded state={state} label="Loading grants history" retry={retry}>
      {({ imports, programmes, truncated }) => {
        const sum = (pick: (item: HistoryImport) => number, kind?: HistoryKind) =>
          imports
            .filter((item) => kind === undefined || item.kind === kind)
            .reduce((total, item) => total + pick(item), 0);
        return (
          <>
            <PageHeader
              title="Grants history"
              description="Applications, decisions and payments from your earlier system, loaded as records you can report on."
              actions={
                starting ? undefined : (
                  <Button
                    variant="primary"
                    onClick={() => {
                      setStarting(true);
                    }}
                  >
                    Load a file
                  </Button>
                )
              }
            />
            <div className="flex flex-col gap-6">
              {truncated === true && (
                <Notice tone="warning" title="The list of imports is cut short">
                  Only the {count(MAX_LISTED_HISTORY_IMPORTS)} newest imports are listed, and the
                  figures here count only those.
                </Notice>
              )}
              <Stats
                label="History loaded"
                items={[
                  {
                    label: 'Applications loaded',
                    value: count(sum((item) => item.counts.loaded, 'applications')),
                  },
                  {
                    label: 'Payments loaded',
                    value: count(sum((item) => item.counts.loaded, 'payments')),
                  },
                  {
                    label: 'Already in Fairfold',
                    value: count(sum((item) => item.counts.known)),
                  },
                  {
                    label: 'Rows with a problem',
                    value: count(sum((item) => item.counts.problem)),
                    detail:
                      sum((item) => item.counts.problem) > 0
                        ? 'Fix them in the file and check it again'
                        : undefined,
                  },
                  { label: 'Imports', value: count(imports.length) },
                ]}
              />
              {starting && (
                <Panel title="Load a file" headingLevel="h2">
                  <StartImport
                    earlier={imports}
                    programmes={programmes}
                    onCancel={() => {
                      setStarting(false);
                    }}
                  />
                </Panel>
              )}
              <Panel title="Imports" headingLevel="h2">
                {imports.length === 0 ? (
                  <EmptyState title="No history loaded yet" headingLevel="h3">
                    <p>
                      Export each kind of record from your earlier system as a CSV file:
                      applications with their outcomes first, then payments. Organisations and their
                      contacts come in through the CRM's own import before either.
                    </p>
                  </EmptyState>
                ) : (
                  <ImportsTable imports={imports} />
                )}
              </Panel>
              <Notice tone="info" title="What loads, and what does not">
                Each application loads as submitted on a read-only form made from the columns you
                keep, with its decision released on the day the file gives. Nothing is emailed to
                anyone, and nobody can edit what was loaded. Files from the earlier system load on
                the Documents page.
              </Notice>
            </div>
          </>
        );
      }}
    </WhenLoaded>
  );
}

/** Every import of grants history, and a way to start another. */
export default function HistoryPage() {
  return (
    <HistoryGuard title="Grants history">
      <History />
    </HistoryGuard>
  );
}
