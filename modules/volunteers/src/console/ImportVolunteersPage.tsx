// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Brings in the people who volunteered before the organisation used
// Fairfold, from a file, each into the role they are in.

import { call } from '@pixel-scientists/domain/api';
import { distinctCells, readCsvRows, todayIn } from '@pixel-scientists/domain/platform';
import type { CsvRow } from '@pixel-scientists/domain/platform';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  refuse,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import {
  ChoiceField,
  chosen,
  columnId,
  counted,
  FileColumns,
  fileWords,
  LinkButton,
  named,
  TextField,
  titled,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  checkVolunteerImport,
  guessVolunteerColumns,
  MAX_IMPORT_VOLUNTEERS,
  volunteerImportFields,
  volunteerImportLabels,
} from '../contracts/index.ts';
import type { VolunteerImportField, VolunteersImported } from '../contracts/index.ts';
import { Checked } from './import/Checked.tsx';
import type { CheckedVolunteers } from './import/Checked.tsx';
import { readVolunteers } from './import/rows.ts';
import type { Columns } from './import/rows.ts';
import type { Choices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { PEOPLE_PATH, VOLUNTEERS_PATH } from './paths.ts';
import { WithRoles } from './WithRoles.tsx';

const TITLE = 'Bring in volunteers';
const MAX_BYTES = 5 * 1024 * 1024;
/** More different words than this and the column is most likely the wrong one. */
const MOST_ROLES = 30;
/** The role of the rows the file says none for. */
const UNSAID = '';

interface Chosen {
  readonly name: string;
  readonly rows: readonly CsvRow[];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function ChooseFile({
  choices,
  hidden,
  onChecked,
}: {
  choices: Choices;
  /** Kept on the page while its rows are checked, so going back finds it as it was. */
  hidden: boolean;
  onChecked: (file: CheckedVolunteers) => void;
}) {
  const today = todayIn(useTenantTimeZone());
  const roles = choices.roles.filter(({ status }) => status !== 'closed');
  const stages = choices.settings.stages.filter(({ kind }) => kind !== 'ended');
  const [file, setFile] = useState<Chosen | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [headings, setHeadings] = useState(true);
  const [columns, setColumns] = useState<Columns>({});
  /** The role each of the file's words means, where a person has said, in lower case. */
  const [meanings, setMeanings] = useState<Readonly<Record<string, string>>>({});
  const [stageId, setStageId] = useState(
    (stages.find(({ kind }) => kind === 'active') ?? stages[0])?.id ?? '',
  );
  const [since, setSince] = useState('');

  const at = columns.role;
  const words =
    file === null || at === undefined
      ? []
      : distinctCells(
          file.rows.slice(headings ? 1 : 0).map(({ cells }) => cells),
          at,
          MOST_ROLES + 1,
        );
  /** The role a word means: the one a person chose, or the one of that title. */
  const roleOf = (word: string) => {
    const said = meanings[word.toLowerCase()];
    return roles.find(({ id, title }) =>
      said === undefined ? word !== UNSAID && same(title, word) : id === said,
    );
  };
  const roleId = (index: number) => `role-${String(index)}`;
  const mean = (word: string) => (id: string) => {
    setMeanings({ ...meanings, [word.toLowerCase()]: id });
  };

  const form = useSubmit(
    [
      'file',
      ...volunteerImportFields.map(columnId),
      ...words.map((_, index) => roleId(index)),
      'role',
      'stageId',
      'since',
    ],
    async () => {
      if (file === null) {
        return refuse(
          'file',
          tooBig ? 'Choose a file of up to 5 MB.' : 'Choose the file to bring in.',
        );
      }
      // Nothing in it: saying which column is which would be no help.
      if (file.rows.length === 0) return refuse('file', 'This file is empty. Choose another.');
      const has = (field: VolunteerImportField) => columns[field] !== undefined;
      if (!has('name') && !has('lastName') && !has('email')) {
        refuse(columnId('name'), 'Choose the column that says who they are.');
      }
      if (words.length > MOST_ROLES) {
        refuse(
          columnId('role'),
          'This column has too many different words to be the role. Choose another.',
        );
      }
      words.forEach((word, index) => {
        if (roleOf(word) === undefined) refuse(roleId(index), 'Choose the role it means.');
      });
      if (at === undefined && roleOf(UNSAID) === undefined) {
        refuse('role', 'Choose the role they are all in.');
      }
      if (since === '' && !has('sinceOn')) {
        refuse('since', 'Enter the day they started, as the file does not say.');
      }
      if (since > today) refuse('since', 'Enter a day that is not in the future.');
      const stage = stages.find(({ id }) => id === chosen('stageId', stageId, 'Choose a stage.'));
      const { read, unread } = readVolunteers(file.rows, columns, {
        headings,
        today,
        since,
        roleOf,
      });
      if (read.length === 0) {
        refuse(
          'file',
          unread[0] === undefined
            ? 'This file has nobody in it.'
            : `No row could be read. On line ${String(unread[0].line)}: ${unread[0].why}`,
        );
      }
      if (read.length > MAX_IMPORT_VOLUNTEERS) {
        refuse(
          'file',
          `This file has ${counted(read.length, 'row', 'rows')}. Split it into files of ${String(MAX_IMPORT_VOLUNTEERS)} or fewer.`,
        );
      }
      const found = await call(checkVolunteerImport, {
        body: { rows: read.map(({ name, email }) => ({ name, email })) },
      });
      if (stage !== undefined) onChecked({ fileName: file.name, stage, read, unread, found });
    },
  );

  async function choose(picked: File | undefined) {
    const big = picked !== undefined && picked.size > MAX_BYTES;
    setTooBig(big);
    setMeanings({});
    if (picked === undefined || big) {
      setFile(null);
      setColumns({});
      return;
    }
    const rows = readCsvRows(await fileWords(picked));
    setFile({ name: picked.name.slice(-200), rows });
    setColumns(guessVolunteerColumns(rows[0]?.cells ?? []));
  }

  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      hidden={hidden}
      className={hidden ? undefined : 'flex max-w-3xl flex-col gap-stack'}
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The file">
        <div className="flex flex-col gap-5">
          <FormField
            id="file"
            label="CSV file"
            hint={`A spreadsheet saved as CSV, up to 5 MB and ${counted(MAX_IMPORT_VOLUNTEERS, 'row', 'rows')}. Someone in two roles has a row for each. It is read on your computer and is not kept.`}
            error={form.errorFor('file')}
          >
            <Input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                void choose(event.target.files?.[0]);
              }}
            />
          </FormField>
          {file !== null && (
            <FileColumns
              form={form}
              rows={file.rows.map(({ cells }) => cells)}
              fields={volunteerImportFields}
              labels={volunteerImportLabels}
              required={[]}
              columns={columns}
              onColumns={setColumns}
              headings={headings}
              onHeadings={setHeadings}
            />
          )}
        </div>
      </Panel>
      {file !== null && (
        <Panel title="What they do">
          <div className="flex flex-col gap-5">
            {words.length > 0 && words.length <= MOST_ROLES && (
              <div className="grid gap-4 sm:grid-cols-2">
                {words.map((word, index) => (
                  <ChoiceField
                    key={word}
                    form={form}
                    id={roleId(index)}
                    label={`“${word}” means`}
                    value={roleOf(word)?.id ?? ''}
                    onChange={mean(word)}
                    options={titled(roles)}
                  />
                ))}
              </div>
            )}
            <ChoiceField
              form={form}
              id="role"
              label={
                at === undefined
                  ? 'Role everyone is in'
                  : 'Role where the file does not say (optional)'
              }
              value={roleOf(UNSAID)?.id ?? ''}
              onChange={mean(UNSAID)}
              options={titled(roles)}
              {...(at === undefined ? {} : { none: 'Leave those rows out' })}
            />
            <ChoiceField
              form={form}
              id="stageId"
              label="Stage"
              hint="Where everyone in the file stands now. Someone who already volunteers can go straight in."
              value={stageId}
              onChange={setStageId}
              options={named(stages)}
            />
            <TextField
              form={form}
              id="since"
              type="date"
              label={
                columns.sinceOn === undefined
                  ? 'Volunteering since'
                  : 'Volunteering since, where the file does not say (optional)'
              }
              max={today}
              value={since}
              onChange={setSince}
            />
          </div>
        </Panel>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Check the file
        </Button>
        <LinkButton to={PEOPLE_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Import({ choices }: { choices: Choices }) {
  const [file, setFile] = useState<CheckedVolunteers | null>(null);
  const [done, setDone] = useState<(VolunteersImported & { readonly fileName: string })[]>([]);
  const last = done.at(-1);
  return (
    <>
      <div role="status" className="empty:hidden">
        {file === null && last !== undefined && (
          <Notice
            tone="success"
            title={`${counted(last.people, 'volunteer', 'volunteers')} added from ${last.fileName}`}
          >
            {last.skipped > 0 &&
              `${counted(last.skipped, 'row was', 'rows were')} for someone in the role already or who has left, and changed nothing. `}
            <LinkButton to={PEOPLE_PATH}>See everyone who volunteers</LinkButton>
          </Notice>
        )}
      </div>
      <ChooseFile
        key={done.length}
        choices={choices}
        hidden={file !== null}
        onChecked={(checked) => {
          setFile(checked);
          window.scrollTo(0, 0);
        }}
      />
      {file !== null && (
        <Checked
          file={file}
          onBack={() => {
            setFile(null);
          }}
          onDone={(added) => {
            setFile(null);
            setDone([...done, { ...added, fileName: file.fileName }]);
            window.scrollTo(0, 0);
          }}
        />
      )}
    </>
  );
}

export default function ImportVolunteersPage() {
  return (
    <Gate permission="volunteers.records.manage" title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Add the people who volunteer for you already, each to the role they are in. You see who each one is before anybody is added."
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'People', to: PEOPLE_PATH },
          { label: TITLE },
        ]}
      />
      <WithRoles>{(choices) => <Import choices={choices} />}</WithRoles>
    </Gate>
  );
}
