// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers in a file once the service has looked for each one, for a
// person to go through before anybody is added.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  FormField,
  Notice,
  Panel,
  Select,
  Tag,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  counted,
  naming,
  RowsInPages,
  topField,
  UnreadRows,
  useRequestKey,
} from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';

import {
  formatDay,
  importVolunteers,
  newVolunteerPersonSchema,
  peopleIn,
} from '../../contracts/index.ts';
import type {
  NewVolunteerPerson,
  VolunteerImport,
  VolunteerImportChecked,
  VolunteersImported,
} from '../../contracts/index.ts';
import type { ReadVolunteer, UnreadVolunteer } from './rows.ts';

export interface CheckedVolunteers {
  readonly fileName: string;
  /** Where everyone in the file stands now. */
  readonly stage: { readonly id: string; readonly name: string };
  readonly read: readonly ReadVolunteer[];
  readonly unread: readonly UnreadVolunteer[];
  readonly found: VolunteerImportChecked;
}

/** What a person does with one row. */
type Choice = 'found' | 'new' | 'skip';

interface Row extends ReadVolunteer {
  readonly index: number;
  readonly found: VolunteerImportChecked['rows'][number];
  /** The person this row could add to the shared record, where it says enough. */
  readonly person: NewVolunteerPerson | null;
  /** Why this row cannot be added as it is. */
  readonly stop: string | null;
}

const shows = ['all', 'check', 'new', 'skip'] as const;

type Show = (typeof shows)[number];

const showLabels: Readonly<Record<Show, string>> = {
  all: 'Every row',
  check: 'Matched by name alone',
  new: 'People to add to CRM',
  skip: 'Left out',
};

function stopping(
  { left, roles, person }: Row['found'],
  { role, repeated, namesake }: ReadVolunteer,
): string | null {
  if (left) return 'Has left, so record that they are back by hand';
  const held = roles.find(({ id }) => id === role.id);
  if (held?.kind === 'applying') return 'Asked for this role already, so answer their application';
  if (held !== undefined) return 'In this role already';
  if (repeated) return 'Twice in this file';
  return person === null && namesake !== null
    ? `Same name as row ${String(namesake)}, so add this role by hand`
    : null;
}

const rowsFrom = ({ read, found }: CheckedVolunteers): Row[] =>
  read.flatMap((volunteer, index) => {
    const match = found.rows[index];
    if (match === undefined) return [];
    const { firstName, lastName, email } = volunteer;
    const person = newVolunteerPersonSchema.safeParse({ firstName, lastName, email });
    return [
      {
        ...volunteer,
        index,
        found: match,
        // Nobody is added with the address of somebody who is there already.
        person: found.mayAddPeople && person.success && match.by !== 'email' ? person.data : null,
        stop: stopping(match, volunteer),
      },
    ];
  });

function firstChoice({ found, person, stop }: Row): Choice {
  if (stop !== null) return 'skip';
  if (found.person !== null) return 'found';
  // Somebody whose name others have may be one of them, so a person says who.
  return person === null || (found.by === 'several' && person.email === '') ? 'skip' : 'new';
}

export function Checked({
  file,
  onBack,
  onDone,
}: {
  file: CheckedVolunteers;
  onBack: () => void;
  onDone: (done: VolunteersImported) => void;
}) {
  const { mayAddPeople: mayAdd } = file.found;
  const [rows] = useState(() => rowsFrom(file));
  const [choices, setChoices] = useState<readonly Choice[]>(() => rows.map(firstChoice));
  const [show, setShow] = useState<Show>('all');
  const choiceOf = (row: Row): Choice => choices[row.index] ?? 'skip';
  const kept = rows.filter((row) => choiceOf(row) !== 'skip');
  const guesses = kept.filter((row) => choiceOf(row) === 'found' && row.found.by === 'name').length;
  const strangers = mayAdd
    ? 0
    : rows.filter((row) => row.stop === null && row.found.person === null).length;
  const shown = rows.filter((row) => {
    if (show === 'all') return true;
    return show === 'check' ? row.found.by === 'name' : choiceOf(row) === show;
  });
  const body: VolunteerImport = {
    stageId: file.stage.id,
    rows: kept.map((row) => ({
      personId: choiceOf(row) === 'found' ? (row.found.person?.id ?? null) : null,
      newPerson: choiceOf(row) === 'new' ? row.person : null,
      roleId: row.role.id,
      sinceOn: row.sinceOn,
    })),
  };
  const newcomers = peopleIn(body.rows.filter(({ newPerson }) => newPerson !== null));

  const keyFor = useRequestKey();
  const form = useSubmit(
    ['rows', 'stageId'],
    naming(topField, async () => {
      onDone(await call(importVolunteers, { body }, keyFor(body)));
    }),
  );

  const columns: readonly Column<Row>[] = [
    { key: 'line', header: 'Row', rowHeader: true, cell: (row) => String(row.line) },
    {
      key: 'who',
      header: 'In the file',
      cell: (row) => (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">
          {row.name === '' ? <span className="text-muted">No name</span> : row.name}
          {row.email !== '' && (
            <span className="block text-sm break-all text-muted">{row.email}</span>
          )}
        </span>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      cell: (row) => (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">
          {row.role.title}
          <span className="block text-sm text-muted">Since {formatDay(row.sinceOn)}</span>
        </span>
      ),
    },
    {
      key: 'choice',
      header: 'Add as',
      cell: (row) =>
        row.stop !== null || (row.found.person === null && row.person === null) ? (
          <span className="text-muted">Left out</span>
        ) : (
          <span className="block min-w-56">
            <Select
              aria-label={`Row ${String(row.line)}, add as`}
              value={choiceOf(row)}
              onChange={(event) => {
                const choice = event.currentTarget.value as Choice;
                setChoices((now) =>
                  now.map((each, index) => (index === row.index ? choice : each)),
                );
              }}
            >
              {row.found.person !== null && <option value="found">{row.found.person.name}</option>}
              {row.person !== null && (
                <option value="new">
                  Add {row.person.firstName} {row.person.lastName} to CRM
                </option>
              )}
              <option value="skip">Leave this row out</option>
            </Select>
          </span>
        ),
    },
    {
      key: 'notes',
      header: 'What we found',
      cell: (row) => (
        <span className="flex min-w-44 flex-col items-start gap-1 text-sm wrap-anywhere whitespace-normal">
          {row.stop !== null && <Tag tone="warning">{row.stop}</Tag>}
          {row.found.by === 'name' && <Tag tone="warning">Same name only, so check</Tag>}
          {row.found.by === 'several' && (
            <Tag tone="warning">More than one person has this name</Tag>
          )}
          {row.found.by === 'email' && 'Same email address'}
          {row.stop === null && row.found.by === 'none' && row.person !== null && (
            <span className="text-muted">
              {row.person.email === ''
                ? 'Not in CRM yet. Has no email address, so is not emailed'
                : 'Not in CRM yet'}
            </span>
          )}
          {row.stop === null && row.found.person === null && row.person === null && (
            <>
              <Tag tone="warning">Not in CRM</Tag>
              {mayAdd && 'Needs a full name, and an email address that can be read if there is one'}
            </>
          )}
        </span>
      ),
    },
  ];

  const volunteers = counted(peopleIn(body.rows), 'volunteer', 'volunteers');
  // The button that checked the file has gone with its form, so the keyboard
  // goes to what the file holds, which is then read.
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    summary.current?.focus();
  }, []);
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <div ref={summary} tabIndex={-1}>
        <Notice tone="info" title={kept.length === 0 ? 'Nobody to add' : `${volunteers} to add`}>
          {[
            kept.length > 0 ? `Each goes in at the stage “${file.stage.name}”.` : '',
            newcomers > 0 ? `${counted(newcomers, 'person', 'people')} will be added to CRM.` : '',
            guesses > 0
              ? `${counted(guesses, 'row', 'rows')} matched by name alone, so check ${guesses === 1 ? 'it' : 'them'}.`
              : '',
            rows.length > kept.length
              ? `${counted(rows.length - kept.length, 'row', 'rows')} will be left out.`
              : '',
            strangers > 0
              ? `${counted(strangers, 'row is for someone', 'rows are for people')} not in CRM, and you cannot add people there. Ask someone who can to add them or to bring in the file.`
              : '',
            kept.length > 0
              ? 'Nobody is added until you say so, and adding them sends no email. Anything a role asks for shows as missing until you record it.'
              : '',
          ]
            .filter(Boolean)
            .join(' ')}
        </Notice>
      </div>
      <UnreadRows rows={file.unread} byHand="add them by hand" called="Row" />
      <div id="rows" tabIndex={-1}>
        <Panel title="Check each row">
          <div className="flex flex-wrap items-end gap-3">
            <FormField id="show" label="Show" className="w-60 max-w-full">
              <Select
                value={show}
                onChange={(event) => {
                  setShow(event.currentTarget.value as Show);
                }}
              >
                {shows.map((each) => (
                  <option key={each} value={each}>
                    {showLabels[each]}
                  </option>
                ))}
              </Select>
            </FormField>
            <p role="status" className="pb-2 text-body text-muted">
              {counted(shown.length, 'row', 'rows')}
            </p>
          </div>
          <RowsInPages
            key={show}
            caption="Rows of the file, and who each volunteer is"
            columns={columns}
            rows={shown}
            rowKey={(row) => String(row.line)}
          />
        </Panel>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {kept.length > 0 && (
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Add {volunteers}
          </Button>
        )}
        <Button onClick={onBack}>Choose the file again</Button>
      </div>
    </form>
  );
}
