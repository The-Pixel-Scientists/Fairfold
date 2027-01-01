// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Starting an import (ADR 0025, ADR 0067): the member says what the file
// holds and the system it came from, matches its columns or takes a matching
// saved before, says what the file's own words mean, then uploads it. The
// file is scanned and stored, the import starts, and the import's own page
// shows what every row would do. Nothing is saved to a record until the
// member confirms there.

import { call, ProblemError, upload } from '@pixel-scientists/domain/api';
import type { DateOrder, ImportChoice } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  DateOrderField,
  ErrorSummary,
  FormField,
  fittingMatching,
  IMPORT_SOURCE_NAME_ID,
  ImportSetupProblem,
  ImportSourceField,
  Input,
  Link,
  MATCHING_NAME_ID,
  MatchingField,
  noSource,
  PageHeader,
  Panel,
  RadioGroup,
  SaveMatchingField,
  sourceIdOf,
  useImportSetup,
  useSaveMatching,
  useLocation,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import type { SourceChoice } from '@pixel-scientists/ui';
import { fileInUtf8 } from '@pixel-scientists/ui/tool';
import { useMemo, useRef, useState } from 'react';

import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  listedImportFields,
  ownImportField,
  REFERENCE_FIELD,
  requiredImportFields,
  startImport,
  uploadImportFile,
} from '../../contracts/index.ts';
import type { ImportColumnField, ImportField, ImportJob } from '../../contracts/index.ts';
import { Needs } from '../Needs.tsx';
import { CRM_PATH, importPath } from '../paths.ts';
import { useStepUp } from '../useStepUp.tsx';
import { ColumnFields, mappingId, ownLabels, WordFields } from './ColumnFields.tsx';
import {
  columnsToSave,
  fieldsOf,
  guessMapping,
  mappingFrom,
  meaningSoFar,
  readCsvFile,
  withMeaning,
  type CsvFile,
  type Mapping,
} from './columns.ts';
import { fieldWords, importFieldWords } from './words.ts';
import { SectionNav } from '../SectionNav.tsx';

type Target = ImportJob['target'];

interface Chosen extends CsvFile {
  readonly file: File;
}

/** What the member has changed from the guess or the saved matching. */
interface Changes {
  readonly mapping: Mapping;
  readonly choices: readonly ImportChoice[] | null;
  readonly dates: DateOrder | null;
  /** The matching to start from: null for the file's headings, undefined to pick the one that fits. */
  readonly matching: string | null | undefined;
}

const UNCHANGED: Changes = { mapping: {}, choices: null, dates: null, matching: undefined };

const megabytes = IMPORT_MAX_BYTES / (1024 * 1024);
const FILE_HINT = `A CSV file of up to ${String(megabytes)} MB, with up to ${String(IMPORT_MAX_ROWS)} rows and ${String(IMPORT_MAX_COLUMNS)} columns. Save it as CSV from your spreadsheet.`;

const fail = (message: string, field: string): never => {
  throw new ProblemError(400, message, { errors: [{ field, message }] });
};

/** One key for each different body, so a changed form is a new request and a repeat is not. */
function useKeys() {
  const kept = useRef(new Map<string, string>());
  return (body: string): string => {
    const key = kept.current.get(body) ?? crypto.randomUUID();
    kept.current.set(body, key);
    return key;
  };
}

function StartImport() {
  const navigate = useNavigate();
  const step = useStepUp();
  const keyFor = useKeys();
  const uploadKey = useRef(crypto.randomUUID());
  const { search } = useLocation();
  const [target, setTarget] = useState<Target>(() =>
    new URLSearchParams(search).get('kind') === 'people' ? 'person' : 'organisation',
  );
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [headerRow, setHeaderRow] = useState(true);
  const [changes, setChanges] = useState<Changes>(UNCHANGED);
  const [pickedSource, setPickedSource] = useState<SourceChoice | null>(null);
  const [saveAs, setSaveAs] = useState<string | null>(null);
  const { allowed, problem, retry, setup } = useImportSetup(
    target === 'organisation' ? 'organisations' : 'people',
  );
  const saveMatching = useSaveMatching(setup.matchings);

  const own = setup.fields;
  const labels = ownLabels(own);
  const matching =
    chosen === null || !headerRow || changes.matching === null
      ? null
      : changes.matching === undefined
        ? fittingMatching(setup.matchings, chosen.headings)
        : (setup.matchings.find(({ id }) => id === changes.matching) ?? null);
  const source =
    pickedSource ??
    (matching === null || matching.source === null
      ? noSource
      : { id: matching.source.id, adding: null });
  const fromSystem = source.id !== null || source.adding !== null;
  const choices = changes.choices ?? matching?.choices ?? [];
  const dates = changes.dates ?? matching?.dates ?? 'day_first';

  const mapping = useMemo((): Mapping => {
    if (chosen === null) return {};
    const start =
      matching === null
        ? guessMapping(target, headerRow ? chosen.headings : [], own)
        : mappingFrom(matching, chosen.headings, fieldsOf(target, own));
    return { ...start, ...changes.mapping };
  }, [chosen, matching, target, headerRow, own, changes.mapping]);

  const rows = useMemo(
    () => (chosen === null ? [] : headerRow ? chosen.records.slice(1) : chosen.records),
    [chosen, headerRow],
  );
  const given = listedImportFields.filter((field) => meaningSoFar(choices, field, '') !== '');
  const readsDates = own.some(
    ({ key, type }) => type === 'date' && mapping[ownImportField(key)] !== undefined,
  );

  async function choose(file: File | undefined) {
    setChanges(UNCHANGED);
    uploadKey.current = crypto.randomUUID();
    if (file === undefined) {
      setChosen(null);
      return;
    }
    // The service takes UTF-8 alone, so a file saved another way is sent as the words read here.
    const read = await fileInUtf8(file);
    setChosen({ file: read.file, ...readCsvFile(read.words) });
  }

  const fields = fieldsOf(target, own);
  const form = useSubmit(
    ['file', IMPORT_SOURCE_NAME_ID, ...fields.map(mappingId), MATCHING_NAME_ID],
    async () => {
      if (chosen === null) return fail('Choose the CSV file to import.', 'file');
      if (chosen.problem !== null) return fail(chosen.problem, 'file');
      if (source.adding?.trim() === '')
        fail('Enter the name of the system.', IMPORT_SOURCE_NAME_ID);
      const columns = fields.flatMap((field): [ImportColumnField, number][] => {
        const column = mapping[field];
        return column === undefined || (field === REFERENCE_FIELD && !fromSystem)
          ? []
          : [[field, column]];
      });
      const updates = columns.some(([field]) => field === REFERENCE_FIELD);
      const missing = (requiredImportFields[target] as readonly ImportField[]).filter(
        (field) =>
          !updates && mapping[field] === undefined && !given.some((each) => each === field),
      );
      if (missing.length > 0) {
        throw new ProblemError(400, 'Check the columns.', {
          errors: missing.map((field) => ({
            field: mappingId(field),
            message: `Choose the column that holds the ${importFieldWords[field]}.`,
          })),
        });
      }
      const used = new Map<number, ImportColumnField>();
      for (const [field, column] of columns) {
        const other = used.get(column);
        if (other !== undefined) {
          fail(
            `Column ${String(column)} is chosen for the ${fieldWords(other, labels)} and the ${fieldWords(field, labels)}. Choose a different column for one of them.`,
            mappingId(field),
          );
        }
        used.set(column, field);
      }
      // Only what this file's fields need, so a matching never carries another's words.
      const meant = choices.filter(({ field }) => fields.some((each) => each === field));
      const saved = saveAs === null || !headerRow ? null : columnsToSave(columns, chosen.headings);
      if (saveAs?.trim() === '') fail('Enter a name for the matching.', MATCHING_NAME_ID);
      if (typeof saved === 'number') {
        fail(
          `Column ${String(saved)} has no heading of its own, so the matching cannot be saved. Name the column in the file, or import it without saving the matching.`,
          MATCHING_NAME_ID,
        );
      }

      const sourceId = await sourceIdOf(source, setPickedSource);
      if (Array.isArray(saved) && saveAs !== null) {
        await saveMatching({
          name: saveAs,
          kind: target === 'organisation' ? 'organisations' : 'people',
          sourceId,
          columns: saved,
          choices: meant,
          dates,
        });
      }
      const started = await step.run(async () => {
        const file = await upload(uploadImportFile, {}, chosen.file, {
          idempotencyKey: uploadKey.current,
        });
        const body = {
          fileId: file.id,
          target,
          headerRow,
          mapping: columns.map(([field, column]) => ({ column, field })),
          sourceId,
          choices: meant,
          dates,
        };
        return call(startImport, { body }, { idempotencyKey: keyFor(JSON.stringify(body)) });
      });
      if (started !== null) navigate(importPath(started.id));
    },
  );

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Import records"
        description="Add and update organisations or people from a CSV file. You see what every row would do before anything is saved."
      >
        <SectionNav />
      </PageHeader>
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <Panel title="Choose the file">
          <div className="flex flex-col gap-4">
            <RadioGroup
              legend="What does the file hold?"
              name="target"
              value={target}
              onValueChange={(value) => {
                setTarget(value as Target);
                setChanges(UNCHANGED);
                setSaveAs(null);
              }}
              options={[
                { value: 'organisation', label: 'Organisations' },
                { value: 'person', label: 'People' },
              ]}
            />
            <FormField
              label="CSV file"
              hint={FILE_HINT}
              id="file"
              error={form.errorFor('file') ?? chosen?.problem ?? undefined}
            >
              <Input
                name="file"
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  void choose(event.target.files?.[0]);
                }}
              />
            </FormField>
            <Checkbox
              id="header-row"
              label="The first row names the columns, so it is not imported"
              checked={headerRow}
              onCheckedChange={setHeaderRow}
            />
            <ImportSetupProblem problem={problem} retry={retry} />
            {allowed && (
              <ImportSourceField
                sources={setup.sources}
                value={source}
                onChange={setPickedSource}
                error={form.errorFor(IMPORT_SOURCE_NAME_ID)}
              />
            )}
          </div>
        </Panel>
        {chosen !== null && (
          <Panel title="Match the columns">
            <div className="flex flex-col gap-5">
              {headerRow && (
                <MatchingField
                  matchings={setup.matchings}
                  value={matching?.id ?? null}
                  onChange={(next) => {
                    setChanges({ ...UNCHANGED, matching: next?.id ?? null });
                    if (next !== null && next.source !== null) {
                      setPickedSource({ id: next.source.id, adding: null });
                    }
                  }}
                />
              )}
              <ColumnFields
                target={target}
                file={chosen}
                headerRow={headerRow}
                own={own}
                mapping={mapping}
                fromSystem={fromSystem}
                given={given}
                errorFor={form.errorFor}
                onChange={(field, column) => {
                  setChanges((now) => ({ ...now, mapping: { ...now.mapping, [field]: column } }));
                }}
              />
              <WordFields
                target={target}
                rows={rows}
                own={own}
                mapping={mapping}
                choices={choices}
                onChange={(field, value, means) => {
                  setChanges((now) => ({
                    ...now,
                    choices: withMeaning(now.choices ?? choices, field, value, means),
                  }));
                }}
              />
              {readsDates && (
                <DateOrderField
                  value={dates}
                  onChange={(next) => {
                    setChanges((now) => ({ ...now, dates: next }));
                  }}
                />
              )}
              {allowed && headerRow && (
                <SaveMatchingField
                  value={saveAs}
                  onChange={setSaveAs}
                  suggested={matching?.name}
                  error={form.errorFor(MATCHING_NAME_ID)}
                />
              )}
            </div>
          </Panel>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Upload and check the file
          </Button>
          <Link to={CRM_PATH}>Cancel</Link>
        </div>
      </form>
      {step.dialog}
    </div>
  );
}

/** Starting an import of organisations or people from a CSV file. */
export default function StartImportPage() {
  return (
    <Needs permission="crm.imports.run">
      <StartImport />
    </Needs>
  );
}
