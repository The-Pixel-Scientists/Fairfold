// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The payments on a statement once the service has looked for who each is
// from, for a person to go through before any is recorded.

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
  ChoiceField,
  count,
  counted,
  money,
  named,
  naming,
  refuseFields,
  RowsInPages,
  topField,
  UnreadRows,
  useRequestKey,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { formatDay, MAX_STATEMENT_PAYMENTS, recordStatement } from '../../contracts/index.ts';
import type { MemberChoices, StatementChecked, StatementMatch } from '../../contracts/index.ts';
import { chargeWords, nameOf } from '../words.ts';
import type { ReadPayment, UnreadPayment } from './rows.ts';

export interface CheckedStatement {
  readonly fileName: string;
  readonly read: readonly ReadPayment[];
  readonly unread: readonly UnreadPayment[];
  /** How many rows were money going out. */
  readonly out: number;
  readonly found: StatementChecked;
}

/** What was recorded, for the page to say. */
export interface Recorded {
  readonly fileName: string;
  readonly payments: number;
  readonly total: string;
}

interface Row extends ReadPayment {
  readonly index: number;
  readonly found: StatementChecked['rows'][number];
}

/** No member: the row is left out. */
const NOBODY = '';
const REFERENCE = 100;

const shows = ['found', 'kept', 'check', 'none', 'all'] as const;

type Show = (typeof shows)[number];

const showLabels: Readonly<Record<Show, string>> = {
  found: 'Payments that look like a member’s',
  kept: 'Payments to record',
  check: 'Ones to check',
  none: 'Nobody found',
  all: 'Every payment',
};

const label = ({ member }: Pick<StatementMatch, 'member'>) =>
  member.number === null ? nameOf(member.party) : `${nameOf(member.party)}, ${member.number}`;

export function Matched({
  file,
  choices,
  onBack,
  onDone,
}: {
  file: CheckedStatement;
  choices: MemberChoices;
  onBack: () => void;
  onDone: (done: Recorded) => void;
}) {
  const [rows] = useState<readonly Row[]>(() =>
    file.read.flatMap((payment, index) => {
      const found = file.found.rows[index];
      return found === undefined ? [] : [{ ...payment, index, found }];
    }),
  );
  /** The member each payment is recorded for. */
  const [members, setMembers] = useState<readonly string[]>(() =>
    rows.map(({ found }) => found.suggested ?? NOBODY),
  );
  const [methodId, setMethodId] = useState('');
  const [show, setShow] = useState<Show>('found');
  const inMoney = (minor: number) => money(minor, choices.currency);

  const matchOf = (row: Row) =>
    row.found.matches.find(({ member }) => member.id === members[row.index]);
  const kept = rows.filter((row) => matchOf(row) !== undefined);
  const looksLikeOne = ({ found }: Row) => found.matches.length > 0 || found.recorded !== null;
  const needsLook = (row: Row) =>
    row.found.recorded === null &&
    row.found.matches.length > 0 &&
    (matchOf(row) === undefined || matchOf(row)?.by === 'name');
  const showing: Readonly<Record<Show, (row: Row) => boolean>> = {
    found: looksLikeOne,
    kept: (row) => matchOf(row) !== undefined,
    check: needsLook,
    none: (row) => !looksLikeOne(row),
    all: () => true,
  };
  const shown = rows.filter(showing[show]);
  const total = kept.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  const guesses = kept.filter((row) => matchOf(row)?.by === 'name').length;
  const recorded = rows.filter(({ found }) => found.recorded !== null).length;

  /** What each member owed when the statement was checked, before any of these payments. */
  const owed = new Map<string, number>();
  for (const { found } of rows) {
    for (const { member, owedMinor } of found.matches) {
      owed.set(member.id, Math.max(owed.get(member.id) ?? 0, owedMinor));
    }
  }

  /** A payment that takes what was chosen for one member past what they owe. */
  function tooMuch(): Row | undefined {
    const left = new Map(owed);
    return kept.find((row) => {
      const id = members[row.index] ?? NOBODY;
      const rest = (left.get(id) ?? 0) - row.amountMinor;
      left.set(id, rest);
      return rest < 0;
    });
  }

  const keyFor = useRequestKey();
  const form = useSubmit(
    ['rows', 'methodId'],
    naming(topField, async () => {
      const over = tooMuch();
      const whose = over === undefined ? undefined : matchOf(over);
      if (over !== undefined && whose !== undefined) {
        refuseFields([
          {
            field: 'rows',
            message: `Line ${String(over.line)} brings what is recorded for ${label(whose)} to more than they owe. Leave a payment out.`,
          },
        ]);
      }
      const now = kept.slice(0, MAX_STATEMENT_PAYMENTS);
      const body = {
        methodId: methodId === '' ? null : methodId,
        rows: now.map((row) => ({
          memberId: members[row.index] ?? NOBODY,
          paidOn: row.paidOn,
          amountMinor: row.amountMinor,
          reference: row.words.slice(0, REFERENCE).trim(),
          owedMinor: owed.get(members[row.index] ?? NOBODY) ?? 0,
        })),
      };
      await call(recordStatement, { body }, keyFor(body));
      onDone({
        fileName: file.fileName,
        payments: now.length,
        total: inMoney(now.reduce((sum, { amountMinor }) => sum + amountMinor, 0)),
      });
    }),
  );

  const columns: readonly Column<Row>[] = [
    { key: 'line', header: 'Line', rowHeader: true, cell: (row) => String(row.line) },
    {
      key: 'statement',
      header: 'On the statement',
      cell: (row) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          <span className="block break-words">
            {row.words === '' ? 'No description' : row.words}
          </span>
          <span className="block text-sm text-muted">{formatDay(row.paidOn)}</span>
        </span>
      ),
    },
    { key: 'amount', header: 'Money in', align: 'end', cell: (row) => inMoney(row.amountMinor) },
    {
      key: 'member',
      header: 'Record it for',
      cell: (row) => {
        const possible = row.found.matches.filter(({ pays }) => pays.length > 0);
        return possible.length === 0 ? (
          <span className="text-muted">Left out</span>
        ) : (
          <span className="block min-w-56">
            <Select
              aria-label={`Line ${String(row.line)}, record it for`}
              value={members[row.index] ?? NOBODY}
              onChange={(event) => {
                const next = event.currentTarget.value;
                setMembers((now) => now.map((each, index) => (index === row.index ? next : each)));
              }}
            >
              {possible.map((match) => (
                <option key={match.member.id} value={match.member.id}>
                  {label(match)}
                </option>
              ))}
              <option value={NOBODY}>Leave this payment out</option>
            </Select>
          </span>
        );
      },
    },
    {
      key: 'notes',
      header: 'What it pays',
      cell: (row) => {
        const match = matchOf(row);
        const [only] = row.found.matches;
        return (
          <span className="flex min-w-48 flex-col items-start gap-1 text-sm wrap-anywhere whitespace-normal">
            {row.found.recorded !== null && (
              <Tag tone="warning">Recorded already for {nameOf(row.found.recorded.party)}</Tag>
            )}
            {match === undefined && needsLook(row) && row.found.matches.length > 1 && (
              <Tag tone="warning">More than one member it could be</Tag>
            )}
            {row.found.recorded === null && only?.pays.length === 0 && (
              <>
                <Tag tone="warning">More than they owe</Tag>
                {label(only)} owes {inMoney(only.owedMinor)}
              </>
            )}
            {match?.by === 'name' && <Tag tone="warning">Same name only, so check</Tag>}
            {match?.pays.map((charge) => (
              <span key={charge.chargeId}>
                {chargeWords(charge)}
                {charge.leftMinor > 0 &&
                  `: ${inMoney(charge.amountMinor)} of it, leaving ${inMoney(charge.leftMinor)}`}
              </span>
            ))}
            {!looksLikeOne(row) && <span className="text-muted">Nobody found who owes money</span>}
          </span>
        );
      },
    },
  ];

  const payments = counted(kept.length, 'payment', 'payments');
  const more = kept.length > MAX_STATEMENT_PAYMENTS;
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Notice
        tone="info"
        title={
          kept.length === 0
            ? 'Nothing to record yet'
            : `${payments} to record, ${inMoney(total)} together`
        }
      >
        {[
          guesses > 0
            ? `${guesses === 1 ? '1 is' : `${count(guesses)} are`} matched by name alone, so check ${guesses === 1 ? 'it' : 'them'}.`
            : '',
          recorded > 0
            ? `${counted(recorded, 'payment looks', 'payments look')} recorded already.`
            : '',
          file.out > 0
            ? `${counted(file.out, 'row was', 'rows were')} not money coming in, and stayed on your computer.`
            : '',
          'Nothing is recorded until you say so.',
        ]
          .filter(Boolean)
          .join(' ')}
      </Notice>
      <UnreadRows rows={file.unread} byHand="record them by hand" />
      <div id="rows" tabIndex={-1}>
        <Panel title="Check each payment">
          <div className="flex flex-wrap items-end gap-3">
            <FormField id="show" label="Show" className="w-80 max-w-full">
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
              {counted(shown.length, 'payment', 'payments')}
            </p>
          </div>
          <RowsInPages
            key={show}
            caption="Payments on the statement, and who each is recorded for"
            columns={columns}
            rows={shown}
            rowKey={(row) => String(row.line)}
          />
        </Panel>
      </div>
      {kept.length > 0 && (
        <div className="max-w-sm">
          <ChoiceField
            form={form}
            id="methodId"
            label="How they were paid (optional)"
            none="Not said"
            value={methodId}
            onChange={setMethodId}
            options={named(choices.paymentMethods)}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {kept.length > 0 && (
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Record {more ? `the first ${String(MAX_STATEMENT_PAYMENTS)} payments` : payments}
          </Button>
        )}
        <Button onClick={onBack}>Choose the file again</Button>
      </div>
    </form>
  );
}
