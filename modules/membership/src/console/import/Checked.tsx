// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The members in a file once the service has looked for each one, for a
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

import { formatDay, importMembers, newMemberPersonSchema } from '../../contracts/index.ts';
import type {
  Done,
  MemberImport,
  MemberImportChecked,
  NewMemberPerson,
  PartyKind,
} from '../../contracts/index.ts';

import type { ReadMember, UnreadMember } from './rows.ts';

export interface CheckedMembers {
  readonly kind: PartyKind;
  readonly fileName: string;
  readonly read: readonly ReadMember[];
  readonly unread: readonly UnreadMember[];
  readonly found: MemberImportChecked;
}

/** What a person does with one row. */
type Choice = 'found' | 'new' | 'skip';

interface Row extends ReadMember {
  readonly index: number;
  readonly found: MemberImportChecked['rows'][number];
  /** The person this row could add to the shared record, where it says enough. */
  readonly person: NewMemberPerson | null;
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

function stopping({ held, numberTaken }: Row['found'], { repeated }: ReadMember): string | null {
  if (held === 'member') return 'A member already';
  if (held === 'applying') return 'Applied already, so answer their application';
  if (held !== null) return 'A member once, so add them back by hand';
  if (repeated) return 'Twice in this file';
  return numberTaken ? 'Another member has this number' : null;
}

const rowsFrom = ({ kind, read, found }: CheckedMembers, mayAdd: boolean): Row[] =>
  read.flatMap((member, index) => {
    const match = found.rows[index];
    if (match === undefined) return [];
    const { firstName, lastName, email } = member;
    const person = newMemberPersonSchema.safeParse({ firstName, lastName, email });
    return [
      {
        ...member,
        index,
        found: match,
        // Nobody is added with the address of somebody who is there already.
        person:
          kind === 'person' && mayAdd && person.success && match.by !== 'email'
            ? person.data
            : null,
        stop: stopping(match, member),
      },
    ];
  });

function firstChoice({ found, person, stop }: Row): Choice {
  if (stop !== null) return 'skip';
  if (found.party !== null) return 'found';
  // Somebody whose name others have may be one of them, so a person says who.
  return person === null || (found.by === 'several' && person.email === '') ? 'skip' : 'new';
}

/** What it takes to add somebody the shared record does not have. */
function missing(kind: PartyKind, mayAdd: boolean): string {
  if (kind === 'organisation') return 'Add it there first';
  return mayAdd ? 'Needs a full name, and an email address that can be read if there is one' : '';
}

export function Checked({
  file,
  mayAdd,
  onBack,
  onDone,
}: {
  file: CheckedMembers;
  /** Whether this member of staff may add people to the shared record. */
  mayAdd: boolean;
  onBack: () => void;
  onDone: (done: Done) => void;
}) {
  const { kind } = file;
  const [rows] = useState(() => rowsFrom(file, mayAdd));
  const [choices, setChoices] = useState<readonly Choice[]>(() => rows.map(firstChoice));
  const [show, setShow] = useState<Show>('all');
  const choiceOf = (row: Row): Choice => choices[row.index] ?? 'skip';
  const kept = rows.filter((row) => choiceOf(row) !== 'skip');
  const guesses = kept.filter((row) => choiceOf(row) === 'found' && row.found.by === 'name').length;
  const people = kept.filter((row) => choiceOf(row) === 'new').length;
  const strangers =
    kind === 'person' && !mayAdd
      ? rows.filter((row) => row.stop === null && row.found.party === null).length
      : 0;
  const shown = rows.filter((row) => {
    if (show === 'all') return true;
    return show === 'check' ? row.found.by === 'name' : choiceOf(row) === show;
  });

  const keyFor = useRequestKey();
  const form = useSubmit(
    ['rows'],
    naming(topField, async () => {
      const body: MemberImport = {
        kind,
        rows: kept.map((row) => ({
          partyId: choiceOf(row) === 'found' ? (row.found.party?.id ?? null) : null,
          newPerson: choiceOf(row) === 'new' ? row.person : null,
          gradeId: row.grade.id,
          number: row.number,
          joinedOn: row.joinedOn,
          startsOn: row.startsOn,
          endsOn: row.endsOn,
        })),
      };
      onDone(await call(importMembers, { body }, keyFor(body)));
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
          {row.number !== null && (
            <span className="block text-sm break-all text-muted">{row.number}</span>
          )}
        </span>
      ),
    },
    {
      key: 'term',
      header: 'Grade and term',
      cell: (row) => (
        <span className="block min-w-44 wrap-anywhere whitespace-normal">
          {row.grade.name}
          <span className="block text-sm text-muted">
            {row.endsOn === null
              ? `For life, from ${formatDay(row.startsOn)}`
              : `${formatDay(row.startsOn)} to ${formatDay(row.endsOn)}`}
          </span>
          <span className="block text-sm text-muted">Joined {formatDay(row.joinedOn)}</span>
        </span>
      ),
    },
    {
      key: 'choice',
      header: 'Add as',
      cell: (row) =>
        row.stop !== null || (row.found.party === null && row.person === null) ? (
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
              {row.found.party !== null && <option value="found">{row.found.party.name}</option>}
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
            <Tag tone="warning">
              {kind === 'person'
                ? 'More than one person has this name'
                : 'More than one organisation has this name'}
            </Tag>
          )}
          {row.found.by === 'email' && 'Same email address'}
          {row.stop === null && row.found.by === 'none' && row.person !== null && (
            <span className="text-muted">
              {row.person.email === ''
                ? 'Not in CRM yet. Has no email address, so is not emailed'
                : 'Not in CRM yet'}
            </span>
          )}
          {row.stop === null && row.found.party === null && row.person === null && (
            <>
              <Tag tone="warning">Not in CRM</Tag>
              {missing(kind, mayAdd)}
            </>
          )}
        </span>
      ),
    },
  ];

  const members = counted(kept.length, 'member', 'members');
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
        <Notice tone="info" title={kept.length === 0 ? 'Nobody to add' : `${members} to add`}>
          {[
            people > 0 ? `${counted(people, 'person', 'people')} will be added to CRM.` : '',
            guesses > 0
              ? `${counted(guesses, 'row', 'rows')} matched by name alone, so check ${guesses === 1 ? 'it' : 'them'}.`
              : '',
            rows.length > kept.length
              ? `${counted(rows.length - kept.length, 'row', 'rows')} will be left out.`
              : '',
            strangers > 0
              ? `${counted(strangers, 'person is', 'people are')} not in CRM, and you cannot add people there. Ask someone who can to add them or to bring in the file.`
              : '',
            kept.length > 0
              ? 'Nobody is added until you say so, and adding them sends no email. Anyone near the end of their term is asked to renew on the day your settings say.'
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
            caption="Rows of the file, and who each member is"
            columns={columns}
            rows={shown}
            rowKey={(row) => String(row.line)}
          />
        </Panel>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {kept.length > 0 && (
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Add {members}
          </Button>
        )}
        <Button onClick={onBack}>Choose the file again</Button>
      </div>
    </form>
  );
}
