// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The rows of a file once the service has looked for each donor, for a
// person to go through before anything is recorded.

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
import { RowsInPages, UnreadRows } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';

import { newDonorSchema } from '../../contracts/index.ts';
import type { GiftImport, GiftImported, ImportChecked } from '../../contracts/index.ts';
import { importGifts } from '../loaders.ts';
import { count, formatDate, money } from '../words.ts';
import { noteNaming } from './rows.ts';
import type { ReadRow, UnreadRow } from './rows.ts';

export interface CheckedFile {
  readonly shared: Omit<GiftImport, 'rows'>;
  readonly read: readonly ReadRow[];
  readonly unread: readonly UnreadRow[];
  readonly found: ImportChecked;
}

/** What a person does with one row. */
type Choice = 'found' | 'new' | 'unnamed' | 'skip';

interface Row extends ReadRow {
  readonly index: number;
  readonly found: ImportChecked['rows'][number];
  /** The person this row could add to the shared record, where it says enough. */
  readonly person: GiftImport['rows'][number]['newDonor'];
}

const shows = ['all', 'check', 'new', 'unnamed', 'skip'] as const;

type Show = (typeof shows)[number];

const showLabels: Readonly<Record<Show, string>> = {
  all: 'Every row',
  check: 'Matched by name alone',
  new: 'People to add',
  unnamed: 'Nobody named',
  skip: 'Left out',
};

const rowsFrom = ({ read, found }: CheckedFile, mayAdd: boolean): Row[] =>
  read.flatMap((row, index) => {
    const match = found.rows[index];
    if (match === undefined) return [];
    const { firstName, lastName, email } = row;
    const person = newDonorSchema.safeParse({ firstName, lastName, email });
    // Nobody is added with the address of somebody who is there already.
    const canAdd = mayAdd && match.by !== 'email';
    return [{ ...row, index, found: match, person: canAdd && person.success ? person.data : null }];
  });

const firstChoice = ({ found, person, repeated }: Row): Choice => {
  if (found.duplicate || repeated) return 'skip';
  if (found.donor !== null) return 'found';
  // A bank writes a name its own way, so nobody is added by name alone unless a person says so.
  return person === null || person.email === '' ? 'unnamed' : 'new';
};

/** Two rows with one key add one person. */
const personKey = ({ firstName, lastName, email }: NonNullable<Row['person']>) =>
  (email === '' ? `${firstName} ${lastName}` : email).toLowerCase();

const byName = (row: Row) => row.found.by === 'name';

export function Checked({
  file,
  mayAdd,
  onBack,
  onDone,
}: {
  file: CheckedFile;
  /** Whether this member may add people to the shared record. */
  mayAdd: boolean;
  onBack: () => void;
  onDone: (done: GiftImported) => void;
}) {
  const [rows] = useState(() => rowsFrom(file, mayAdd));
  const [choices, setChoices] = useState<readonly Choice[]>(() => rows.map(firstChoice));
  const [show, setShow] = useState<Show>('all');
  const key = useRef(crypto.randomUUID());
  const { shared } = file;
  const choiceOf = (row: Row): Choice => choices[row.index] ?? 'skip';
  const kept = rows.filter((row) => choiceOf(row) !== 'skip');
  const keptMinor = kept.reduce((sum, row) => sum + row.amountMinor, 0);
  const guesses = kept.filter((row) => choiceOf(row) === 'found' && byName(row)).length;
  const people = new Set(
    kept.flatMap((row) =>
      choiceOf(row) === 'new' && row.person !== null ? [personKey(row.person)] : [],
    ),
  ).size;
  const shown = rows.filter((row) =>
    show === 'all' ? true : show === 'check' ? byName(row) : choiceOf(row) === show,
  );

  const form = useSubmit(['rows'], async () => {
    const body: GiftImport = {
      ...shared,
      rows: kept.map((row) => {
        const choice = choiceOf(row);
        const { receivedOn, amountMinor, reference, found, person } = row;
        return {
          receivedOn,
          amountMinor,
          reference,
          note: choice === 'unnamed' ? noteNaming(row) : row.note,
          donorId: choice === 'found' ? (found.donor?.id ?? null) : null,
          newDonor: choice === 'new' ? person : null,
          promiseId: choice === 'found' ? found.promiseId : null,
        };
      }),
    };
    onDone(await importGifts(body, key.current));
  });

  const columns: readonly Column<Row>[] = [
    {
      key: 'line',
      header: 'Row',
      rowHeader: true,
      cell: (row) => String(row.line),
    },
    { key: 'on', header: 'Came in', cell: (row) => formatDate(row.receivedOn) },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (row) => money(row.amountMinor, shared.currency),
    },
    {
      key: 'who',
      header: 'In the file',
      cell: (row) => (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">
          {row.name === '' ? <span className="text-muted">No name</span> : row.name}
          {row.email !== '' && (
            <span className="block text-sm break-all text-muted">{row.email}</span>
          )}
          {row.reference !== null && (
            <span className="block text-sm break-all text-muted">{row.reference}</span>
          )}
        </span>
      ),
    },
    {
      key: 'choice',
      header: 'Record it as from',
      cell: (row) => (
        <span className="block min-w-56">
          <Select
            aria-label={`Row ${String(row.line)}, record it as from`}
            value={choiceOf(row)}
            onChange={(event) => {
              const choice = event.currentTarget.value as Choice;
              // What is sent has changed, so it is a different request.
              key.current = crypto.randomUUID();
              setChoices((now) => now.map((each, index) => (index === row.index ? choice : each)));
            }}
          >
            {row.found.donor !== null && <option value="found">{row.found.donor.name}</option>}
            {row.person !== null && (
              <option value="new">
                Add {row.person.firstName} {row.person.lastName}
              </option>
            )}
            <option value="unnamed">Nobody named</option>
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
          {row.found.duplicate && <Tag tone="warning">Looks recorded already</Tag>}
          {row.repeated && <Tag tone="warning">Twice in this file</Tag>}
          {row.found.by === 'name' && <Tag tone="warning">Same name only, so check</Tag>}
          {row.found.by === 'email' && 'Same email address'}
          {row.found.by === 'reference' && 'Same reference as an earlier gift'}
          {row.found.by === 'several' && (
            <Tag tone="warning">More than one person has this name</Tag>
          )}
          {row.found.by === 'none' && row.person?.email === '' && (
            <span className="text-muted">Not known, with no email address in the file</span>
          )}
          {row.found.by === 'none' && row.person === null && row.name !== '' && (
            <span className="text-muted">
              {mayAdd ? 'Not known, with too little to add them' : 'Not known'}
            </span>
          )}
          {row.found.promiseId !== null && choiceOf(row) === 'found' && (
            <span>Counts towards what they promised</span>
          )}
        </span>
      ),
    },
  ];

  // The form that was checked has gone, and its button with it, so the
  // keyboard goes to what the file holds, which is then read.
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    summary.current?.focus();
  }, []);
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <div ref={summary} tabIndex={-1}>
        <Notice
          tone="info"
          title={`${count(kept.length, 'gift')} to record, ${money(keptMinor, shared.currency)} in all`}
        >
          {[
            people > 0 ? `${count(people, 'person', 'people')} will be added to CRM.` : '',
            guesses > 0
              ? `${count(guesses, 'row')} matched by name alone, so check ${guesses === 1 ? 'it' : 'them'}.`
              : '',
            rows.length > kept.length
              ? `${count(rows.length - kept.length, 'row')} will be left out.`
              : '',
            'Nothing is recorded until you say so.',
          ]
            .filter(Boolean)
            .join(' ')}
        </Notice>
      </div>
      <UnreadRows rows={file.unread} byHand="record them by hand" called="Row" />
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
            {count(shown.length, 'row')}
          </p>
        </div>
        <RowsInPages
          key={show}
          caption="Rows of the file, and who each gift is from"
          columns={columns}
          rows={shown}
          rowKey={(row) => String(row.line)}
        />
      </Panel>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Record {count(kept.length, 'gift')}
        </Button>
        <Button onClick={onBack}>Choose the file again</Button>
      </div>
    </form>
  );
}
