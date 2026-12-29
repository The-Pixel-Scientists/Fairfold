// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Brings in the members an organisation had before it used Fairfold, from a
// file, each with the term they are part way through.

import { call } from '@pixel-scientists/domain/api';
import { distinctCells, readCsvRows } from '@pixel-scientists/domain/platform';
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
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  ChoiceField,
  columnId,
  counted,
  FileColumns,
  fileWords,
  LinkButton,
  named,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  checkMemberImport,
  guessMemberColumns,
  MAX_IMPORT_MEMBERS,
  memberImportFields,
  memberImportLabels,
} from '../contracts/index.ts';
import type { Done, MemberChoices, MemberImportField, PartyKind } from '../contracts/index.ts';
import { Checked } from './import/Checked.tsx';
import type { CheckedMembers } from './import/Checked.tsx';
import { readMembers } from './import/rows.ts';
import type { Columns } from './import/rows.ts';
import { loadChoices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { MEMBERS_PATH, MEMBERSHIP_PATH } from './paths.ts';

const TITLE = 'Bring in members';
const MAX_BYTES = 5 * 1024 * 1024;
/** More different words than this and the column is most likely the wrong one. */
const MOST_GRADES = 30;
/** The grade of the rows the file says none for. */
const UNSAID = '';

interface Chosen {
  readonly name: string;
  readonly rows: readonly CsvRow[];
}

/** An organisation is found by its name; only a person has an email address and two names here. */
const fieldsFor = (kind: PartyKind): readonly MemberImportField[] =>
  kind === 'person'
    ? memberImportFields
    : memberImportFields.filter(
        (field) => field !== 'firstName' && field !== 'lastName' && field !== 'email',
      );

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function ChooseFile({
  choices,
  hidden,
  onChecked,
}: {
  choices: MemberChoices;
  /** Kept on the page while its rows are checked, so going back finds it as it was. */
  hidden: boolean;
  onChecked: (file: CheckedMembers) => void;
}) {
  const [kind, setKind] = useState<PartyKind>('person');
  const [file, setFile] = useState<Chosen | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [headings, setHeadings] = useState(true);
  const [columns, setColumns] = useState<Columns>({});
  /** The grade each of the file's words means, where a person has said, in lower case. */
  const [meanings, setMeanings] = useState<Readonly<Record<string, string>>>({});

  const fields = fieldsFor(kind);
  const grades = choices.grades.filter(({ who }) => who === 'either' || who === kind);
  const at = columns.grade;
  const words =
    file === null || at === undefined
      ? []
      : distinctCells(
          file.rows.slice(headings ? 1 : 0).map(({ cells }) => cells),
          at,
          MOST_GRADES + 1,
        );
  /** The grade a word means: the one a person chose, or the one of that name. */
  const gradeOf = (word: string) => {
    const said = meanings[word.toLowerCase()];
    return grades.find(({ id, name }) =>
      said === undefined ? word !== UNSAID && same(name, word) : id === said,
    );
  };
  const gradeId = (index: number) => `grade-${String(index)}`;
  const mean = (word: string) => (id: string) => {
    setMeanings({ ...meanings, [word.toLowerCase()]: id });
  };

  const form = useSubmit(
    ['kind', 'file', ...fields.map(columnId), ...words.map((_, index) => gradeId(index)), 'grade'],
    async () => {
      if (file === null) {
        return refuse(
          'file',
          tooBig ? 'Choose a file of up to 5 MB.' : 'Choose the file to bring in.',
        );
      }
      // Nothing in it: saying which column is which would be no help.
      if (file.rows.length === 0) return refuse('file', 'This file is empty. Choose another.');
      const has = (field: MemberImportField) => columns[field] !== undefined;
      if (!has('name') && !(kind === 'person' && (has('lastName') || has('email')))) {
        refuse(columnId('name'), 'Choose the column that says who they are.');
      }
      if (!has('joinedOn') && !has('startsOn')) {
        refuse(columnId('joinedOn'), 'Choose the column that says when they joined.');
      }
      if (words.length > MOST_GRADES) {
        refuse(
          columnId('grade'),
          'This column has too many different words to be the grade. Choose another.',
        );
      }
      words.forEach((word, index) => {
        if (gradeOf(word) === undefined) refuse(gradeId(index), 'Choose the grade it means.');
      });
      if (at === undefined && gradeOf(UNSAID) === undefined) {
        refuse('grade', 'Choose the grade they are all in.');
      }
      const { read, unread } = readMembers(
        file.rows,
        // A column chosen for people is not read once the file is of organisations.
        Object.fromEntries(fields.map((field) => [field, columns[field]])),
        { headings, today: choices.today, gradeOf },
      );
      if (read.length === 0) {
        refuse(
          'file',
          unread[0] === undefined
            ? 'This file has no members in it.'
            : `No row could be read. On line ${String(unread[0].line)}: ${unread[0].why}`,
        );
      }
      if (read.length > MAX_IMPORT_MEMBERS) {
        refuse(
          'file',
          `This file has ${counted(read.length, 'member', 'members')}. Split it into files of ${String(MAX_IMPORT_MEMBERS)} or fewer.`,
        );
      }
      const found = await call(checkMemberImport, {
        body: { kind, rows: read.map(({ name, email, number }) => ({ name, email, number })) },
      });
      onChecked({ kind, fileName: file.name, read, unread, found });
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
    setColumns(guessMemberColumns(rows[0]?.cells ?? []));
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
          <ChoiceField
            form={form}
            id="kind"
            label="Who is in it"
            none={null}
            value={kind}
            onChange={(value) => {
              setKind(value === 'organisation' ? 'organisation' : 'person');
              setMeanings({});
            }}
            options={[
              { value: 'person', label: 'People' },
              { value: 'organisation', label: 'Organisations' },
            ]}
            hint={
              kind === 'person'
                ? 'Each is found in CRM by email address, or by name.'
                : 'Each is found in CRM by name, so bring the organisations in there first.'
            }
          />
          <FormField
            id="file"
            label="CSV file"
            hint={`A spreadsheet saved as CSV, up to 5 MB and ${counted(MAX_IMPORT_MEMBERS, 'member', 'members')}. It is read on your computer and is not kept.`}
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
              fields={fields}
              labels={memberImportLabels}
              required={['joinedOn']}
              columns={columns}
              onColumns={setColumns}
              headings={headings}
              onHeadings={setHeadings}
            />
          )}
        </div>
      </Panel>
      {file !== null && (
        <Panel title="Which grade each is in">
          <div className="flex flex-col gap-5">
            {words.length > 0 && words.length <= MOST_GRADES && (
              <div className="grid gap-4 sm:grid-cols-2">
                {words.map((word, index) => (
                  <ChoiceField
                    key={word}
                    form={form}
                    id={gradeId(index)}
                    label={`“${word}” means`}
                    value={gradeOf(word)?.id ?? ''}
                    onChange={mean(word)}
                    options={named(grades)}
                  />
                ))}
              </div>
            )}
            <ChoiceField
              form={form}
              id="grade"
              label={
                at === undefined
                  ? 'Grade everyone is in'
                  : 'Grade where the file does not say (optional)'
              }
              value={gradeOf(UNSAID)?.id ?? ''}
              onChange={mean(UNSAID)}
              options={named(grades)}
              {...(at === undefined ? {} : { none: 'Leave those rows out' })}
            />
            <p className="max-w-prose text-body text-muted">
              Where the file does not say when a term started, we work it out from its last day and
              how long the grade lasts.
            </p>
          </div>
        </Panel>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Check the file
        </Button>
        <LinkButton to={MEMBERS_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Import({ choices }: { choices: MemberChoices }) {
  const [file, setFile] = useState<CheckedMembers | null>(null);
  const [done, setDone] = useState<(Done & Pick<CheckedMembers, 'kind' | 'fileName'>)[]>([]);
  const last = done.at(-1);
  return (
    <>
      <div role="status" className="empty:hidden">
        {file === null && last !== undefined && (
          <Notice
            tone="success"
            title={`${counted(last.done, 'member', 'members')} added from ${last.fileName}`}
          >
            {last.skipped > 0 &&
              `${counted(last.skipped, 'row was', 'rows were')} for someone here already, and left as they were. `}
            {last.kind === 'organisation' &&
              'Nobody looks after these memberships yet. The overview lists them, for you to choose who does.'}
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
          mayAdd={choices.mayAddPeople}
          onBack={() => {
            setFile(null);
          }}
          onDone={(added) => {
            setFile(null);
            setDone([...done, { ...added, kind: file.kind, fileName: file.fileName }]);
            window.scrollTo(0, 0);
          }}
        />
      )}
    </>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) => <Import choices={choices} />}
    </WhenLoaded>
  );
}

export default function ImportMembersPage() {
  return (
    <Gate permission="membership.records.manage" title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Add the members you have already, each with the term they are in. You see who each one is before anybody is added."
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Members', to: MEMBERS_PATH },
          { label: TITLE },
        ]}
      />
      <Body />
    </Gate>
  );
}
