// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Starting an import: the member chooses what the file holds and the CSV
// file, says which column holds which field, then uploads it. The file is
// scanned and stored, the import starts, and the import's own page shows the
// check of every row. Nothing is created until the member confirms there.

import { ProblemError, upload } from '@pixel-scientists/domain/api';
import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  Link,
  PageHeader,
  Panel,
  RadioGroup,
  Select,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useRef, useState } from 'react';

import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  importFields,
  requiredImportFields,
  startImport,
  uploadImportFile,
} from '../../contracts/index.ts';
import type { ImportField, ImportJob } from '../../contracts/index.ts';
import { Needs } from '../Needs.tsx';
import { CRM_PATH, importPath } from '../paths.ts';
import { useStepUp } from '../useStepUp.tsx';
import { firstRecord, guessMapping } from './columns.ts';
import { importFieldWords } from './words.ts';
import { SectionNav } from '../SectionNav.tsx';

type Target = ImportJob['target'];

interface Chosen {
  readonly file: File;
  readonly headings: readonly string[];
}

const megabytes = IMPORT_MAX_BYTES / (1024 * 1024);
const FILE_HINT = `A CSV file of up to ${String(megabytes)} MB, with up to ${String(IMPORT_MAX_ROWS)} rows and ${String(IMPORT_MAX_COLUMNS)} columns. Save it as CSV from your spreadsheet.`;

const mappingId = (field: ImportField) => `mapping-${field}`;

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Column 2: Email" when the first row names the columns, "Column 2" when it does not. */
const columnLabel = (index: number, headings: readonly string[], headerRow: boolean) => {
  const heading = headings[index] ?? '';
  return headerRow && heading !== ''
    ? `Column ${String(index + 1)}: ${heading}`
    : `Column ${String(index + 1)}`;
};

const fail = (message: string, field: string): never => {
  throw new ProblemError(400, message, { errors: [{ field, message }] });
};

function StartImport() {
  const navigate = useNavigate();
  const step = useStepUp();
  const [target, setTarget] = useState<Target>('organisation');
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [headerRow, setHeaderRow] = useState(true);
  const [mapping, setMapping] = useState<Partial<Record<ImportField, number>>>({});
  const keys = useRef({ upload: crypto.randomUUID(), start: crypto.randomUUID() });

  const fields = importFields[target];
  const required = requiredImportFields[target] as readonly string[];

  async function choose(file: File | undefined) {
    if (file === undefined) {
      setChosen(null);
      setMapping({});
      return;
    }
    // The first 64 KB holds the first row of any file the import takes.
    const headings = firstRecord(await file.slice(0, 64 * 1024).text());
    setChosen({ file, headings });
    setMapping(guessMapping(target, headings));
    keys.current = { upload: crypto.randomUUID(), start: crypto.randomUUID() };
  }

  function changeTarget(next: Target) {
    setTarget(next);
    setMapping(chosen === null ? {} : guessMapping(next, chosen.headings));
  }

  const form = useSubmit(['file', ...fields.map(mappingId)], async () => {
    if (chosen === null) return fail('Choose the CSV file to import.', 'file');
    for (const field of required) {
      if (mapping[field as ImportField] === undefined) {
        fail(
          `Choose the column that holds the ${importFieldWords[field as ImportField]}.`,
          mappingId(field as ImportField),
        );
      }
    }
    const columns = fields.flatMap((field): [ImportField, number][] => {
      const column = mapping[field];
      return column === undefined ? [] : [[field, column]];
    });
    const used = new Map<number, ImportField>();
    for (const [field, column] of columns) {
      const other = used.get(column);
      if (other !== undefined) {
        fail(
          `Column ${String(column)} is chosen for the ${importFieldWords[other]} and the ${importFieldWords[field]}. Choose a different column for one of them.`,
          mappingId(field),
        );
      }
      used.set(column, field);
    }

    const started = await step.run(async () => {
      const file = await upload(uploadImportFile, {}, chosen.file, {
        idempotencyKey: keys.current.upload,
      });
      return call(
        startImport,
        {
          body: {
            fileId: file.id,
            target,
            headerRow,
            mapping: columns.map(([field, column]) => ({ column, field })),
          },
        },
        { idempotencyKey: keys.current.start },
      );
    });
    if (started !== null) navigate(importPath(started.id));
  });

  const columnCount = Math.max(chosen?.headings.length ?? 0, 1);

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Import records"
        description="Add organisations or people from a spreadsheet. You check every row before anything is created."
      >
        <SectionNav />
      </PageHeader>
      <Panel title="Choose the file">
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <RadioGroup
            legend="What does the file hold?"
            name="target"
            value={target}
            onValueChange={(value) => {
              changeTarget(value as Target);
            }}
            options={[
              { value: 'organisation', label: 'Organisations' },
              { value: 'person', label: 'People' },
            ]}
          />
          <FormField label="CSV file" hint={FILE_HINT} id="file" error={form.errorFor('file')}>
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
          {chosen !== null && (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-body font-medium text-ink">
                Which column holds each field?
              </legend>
              <p className="text-body text-muted">
                We have guessed from the first row. Check each one. Fields you leave as not in the
                file stay blank.
              </p>
              {fields.map((field) => (
                <FormField
                  key={field}
                  id={mappingId(field)}
                  label={capitalised(importFieldWords[field])}
                  optional={!required.includes(field)}
                  error={form.errorFor(mappingId(field))}
                  className="max-w-md"
                >
                  <Select
                    value={mapping[field] === undefined ? '' : String(mapping[field])}
                    onChange={(event) => {
                      const value = event.target.value;
                      setMapping((now) => ({
                        ...now,
                        [field]: value === '' ? undefined : Number(value),
                      }));
                    }}
                  >
                    <option value="">Not in the file</option>
                    {Array.from({ length: columnCount }, (_, index) => (
                      <option key={index} value={String(index + 1)}>
                        {columnLabel(index, chosen.headings, headerRow)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              Upload and check the file
            </Button>
            <Link to={CRM_PATH}>Cancel</Link>
          </div>
        </form>
      </Panel>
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
