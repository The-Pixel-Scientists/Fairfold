// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The lines of the bank's file with the payments each looks like it paid,
// for a person to go through before any is matched, and the payments the
// file does not show.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  Checkbox,
  DataTable,
  ErrorSummary,
  FormField,
  Link,
  Notice,
  Panel,
  Select,
  Tag,
  useSubmit,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  counted,
  naming,
  refuseFields,
  RowsInPages,
  topField,
  UnreadRows,
  useRequestKey,
} from '@pixel-scientists/ui/tool';
import { useMemo, useRef, useState } from 'react';

import { MAX_BANK_LINES, MAX_BANK_MATCHES } from '../../contracts/index.ts';
import type { Bank, BankLine, BankMatches, BankPayment } from '../../contracts/index.ts';
import { matchBankLines, undoBankLine } from '../loaders.ts';
import { runPath } from '../paths.ts';
import { formatDate, pounds } from '../words.ts';
import {
  choicesIn,
  chosenTwice,
  differenceOf,
  isFarApart,
  LEFT_OUT,
  askedWords,
  likeliest,
  offeredFor,
  suggested,
} from './choices.ts';
import type { Choice, Choices } from './choices.ts';
import { daysApart, notInFile } from './match.ts';
import type { FoundLine } from './match.ts';
import type { ReadLine, UnreadLine } from './rows.ts';

export interface FoundFile {
  readonly fileName: string;
  readonly currency: Currency;
  readonly bank: Bank;
  /** The first and last days in the file. */
  readonly days: { readonly first: string; readonly last: string };
  readonly lines: readonly FoundLine[];
  readonly unread: readonly UnreadLine[];
  /** How many rows were not money going out. */
  readonly left: number;
}

/** What was matched, for the page to say. */
export interface MatchedLines {
  readonly lines: number;
  readonly payments: number;
  readonly total: string;
  /** What was asked for, where the bank took something else. */
  readonly difference: string | null;
  /** Whether there were more than one request takes. */
  readonly more: boolean;
}

interface Row extends FoundLine {
  readonly index: number;
}

const shows = ['found', 'kept', 'check', 'none', 'all'] as const;

type Show = (typeof shows)[number];

const showLabels: Readonly<Record<Show, string>> = {
  found: 'Lines that look like a payment',
  kept: 'Lines to match',
  check: 'Ones to check',
  none: 'Nothing found',
  all: 'All money going out',
};

function PaidFor({
  row,
  choices,
  value,
  onChange,
}: {
  row: Row;
  choices: Choices;
  value: string;
  onChange: (value: string) => void;
}) {
  const { likely, others, more } = useMemo(
    () => offeredFor(row.read, choices, value),
    [row, choices, value],
  );
  const listed = (of: readonly Choice[]) =>
    of.map((choice) => (
      <option key={choice.value} value={choice.value}>
        {choice.label}
      </option>
    ));
  const chosen = choices.byValue.get(value);
  return (
    <span className="block w-80">
      <Select
        aria-label={`Line ${String(row.read.line)}, paid for`}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        <option value={LEFT_OUT}>Leave this line out</option>
        {likely.length > 0 && <optgroup label="Likely">{listed(likely)}</optgroup>}
        {(others.length > 0 || more > 0) && (
          <optgroup label="Other payments, nearest in date first">
            {listed(others)}
            {more > 0 && (
              <option value="more" disabled>
                and {counted(more, 'more', 'more')}. Use a file with fewer days to see them.
              </option>
            )}
          </optgroup>
        )}
      </Select>
      {/* The closed box is too narrow to tell one payment from another like it. */}
      {chosen !== undefined && (
        <span className="mt-1 block text-sm whitespace-normal text-muted">{chosen.label}</span>
      )}
    </span>
  );
}

/** How far a line is from the day its payment was recorded as paid. */
function apart(line: ReadLine, { payments }: Choice): string {
  const paidOn = payments[0]?.paidOn ?? line.leftOn;
  const days = counted(daysApart(line.leftOn, paidOn), 'day', 'days');
  return `${days} ${line.leftOn < paidOn ? 'before' : 'after'} we recorded it as paid`;
}

/** Who a line matched before paid, or how many payments it was for. */
const payeesOf = (payments: BankLine['payments']): string =>
  payments.length === 1 && payments[0] !== undefined
    ? payments[0].payeeName
    : counted(payments.length, 'payment', 'payments');

/** What was found for a line that is matched to nothing, in words. */
function FindingNotes({ row, bank }: { row: Row; bank: Bank }) {
  const dayOf = useTenantDay();
  const { finding } = row;
  if (finding.kind === 'before') {
    return (
      <>
        <Tag tone="success">Matched already</Tag>
        {payeesOf(finding.line.payments)}
      </>
    );
  }
  if (finding.kind === 'alike') {
    // Without any that have been undone since the file was read.
    const alike = finding.lines.filter(({ id }) => bank.lines.some((line) => line.id === id));
    if (alike.length === 0) return <span className="text-muted">No payment found</span>;
    return (
      <>
        <Tag tone="warning">May be matched already</Tag>
        {alike.map(({ id, payments, matchedAt }) => (
          <span key={id}>
            A line of this day and amount was matched to {payeesOf(payments)} on{' '}
            {formatDate(dayOf(matchedAt))}.
          </span>
        ))}
      </>
    );
  }
  if (finding.kind === 'double') {
    const { payment, otherLine } = finding;
    const before = bank.lines.find(({ id }) => id === payment.lineId);
    return (
      <>
        <Tag tone="danger">May have been paid twice</Tag>
        <span>
          {payment.payeeName}, {payment.reference}, is{' '}
          {otherLine !== null
            ? `on line ${String(otherLine)} too.`
            : before === undefined
              ? 'matched to another bank line.'
              : `matched to ${pounds(before.amountMinor, before.currency)} that left on ${formatDate(before.leftOn)}.`}
        </span>
      </>
    );
  }
  if (finding.kind === 'released') {
    const [first] = finding.payments;
    return (
      <>
        <Tag tone="warning">Not recorded as paid</Tag>
        <span>
          {finding.payments.length === 1
            ? `For ${first?.payeeName ?? ''}, ${first?.reference ?? ''}.`
            : `For ${counted(finding.payments.length, 'payment', 'payments')} in one run.`}{' '}
          {first !== undefined && <Link to={runPath(first.runId)}>Record the run as paid</Link>}{' '}
          first.
        </span>
      </>
    );
  }
  if (finding.kind === 'found' && finding.by === 'amount') {
    const [only] = finding.payments;
    return (
      <>
        <Tag tone="warning">Same amount only</Tag>
        <span>
          It may be for {only?.payeeName ?? ''}, {only?.reference ?? ''}. If so, choose that
          payment.
        </span>
      </>
    );
  }
  if (finding.kind === 'close') {
    const { payment } = finding;
    const over = row.read.amountMinor - payment.amountMinor;
    if (over === 0) {
      return (
        <>
          <Tag tone="warning">Same payee and amount, not the day</Tag>
          <span>
            It may be for {payment.payeeName}, {payment.reference}, recorded as paid on{' '}
            {formatDate(payment.paidOn ?? '')}. If so, choose that payment.
          </span>
        </>
      );
    }
    return (
      <>
        <Tag tone="warning">Names the payee, not the amount</Tag>
        <span>
          It names {payment.payeeName}, and is {pounds(Math.abs(over), payment.currency)}{' '}
          {over > 0 ? 'more' : 'less'} than we asked for in {payment.reference}. If it is for that,
          choose the payment.
        </span>
      </>
    );
  }
  return finding.kind === 'none' ? (
    <span className="text-muted">No payment found</span>
  ) : (
    <span className="text-muted">Left out</span>
  );
}

/** The most line numbers one message names. */
const NAMED = 10;

/** Line numbers in words, such as "2, 3 and 7". */
const linesNamed = (lines: readonly number[]) =>
  new Intl.ListFormat(LANGUAGE).format([
    ...lines.slice(0, NAMED).map(String),
    ...(lines.length > NAMED ? [`${String(lines.length - NAMED)} more`] : []),
  ]);

export function Matched({
  file,
  onUndone,
  onBack,
  onDone,
}: {
  file: FoundFile;
  /** After a match made before is undone. */
  onUndone: () => void;
  onBack: () => void;
  onDone: (done: MatchedLines) => void;
}) {
  const { currency } = file;
  const [bank, setBank] = useState(file.bank);
  const [rows, setRows] = useState<readonly Row[]>(() =>
    file.lines.map((line, index) => ({ ...line, index })),
  );
  const choices = useMemo(() => choicesIn(bank), [bank]);
  /** What each line is matched to. */
  const [values, setValues] = useState<readonly string[]>(() => rows.map(suggested));
  /** The lines whose difference somebody has looked at, by their place in the file. */
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [show, setShow] = useState<Show>('found');
  const inMoney = (minor: number) => pounds(minor, currency);

  const choiceOf = (row: Row) => choices.byValue.get(values[row.index] ?? LEFT_OUT);
  const kept = rows.flatMap((row) => {
    const choice = choiceOf(row);
    return choice === undefined ? [] : [{ row, line: row.read, choice }];
  });
  const differs = (line: ReadLine, choice: Choice) => differenceOf(line, choice, currency) !== 0;
  const isGuess = ({ finding }: Row) => finding.kind === 'found' && finding.by === 'amount';
  const byAmount = (row: Row) => isGuess(row) && values[row.index] === likeliest(row);
  const needsLook = (row: Row) => {
    if (['alike', 'close', 'double', 'released'].includes(row.finding.kind) || isGuess(row))
      return true;
    const choice = choiceOf(row);
    return choice !== undefined && (differs(row.read, choice) || isFarApart(row.read, choice));
  };
  const showing: Readonly<Record<Show, (row: Row) => boolean>> = {
    found: (row) => row.finding.kind !== 'none' || choiceOf(row) !== undefined,
    kept: (row) => choiceOf(row) !== undefined,
    check: needsLook,
    none: (row) => row.finding.kind === 'none' && choiceOf(row) === undefined,
    all: () => true,
  };
  // A line keeps its place while someone changes it, so what is listed is fixed when they pick it.
  const [listed, setListed] = useState<ReadonlySet<number>>(
    () => new Set(rows.filter(showing.found).map(({ index }) => index)),
  );
  const shown = rows.filter(({ index }) => listed.has(index));
  const countOf = (which: (row: Row) => boolean) => rows.filter(which).length;
  const before = countOf(({ finding }) => finding.kind === 'before');
  const twice = countOf(({ finding }) => finding.kind === 'double');
  const alike = countOf((row) => row.finding.kind === 'alike' && choiceOf(row) === undefined);
  const guesses = countOf((row) => isGuess(row) && choiceOf(row) === undefined);
  const early = countOf(({ finding }) => finding.kind === 'released');
  const close = countOf((row) => row.finding.kind === 'close' && choiceOf(row) === undefined);
  /** Whether what a line is matched to needs somebody to say that they have looked. */
  const needsTick = (line: ReadLine, choice: Choice) =>
    differs(line, choice) || isFarApart(line, choice);
  const strays = useMemo(
    () => notInFile(rows, bank.lines, file.days, currency),
    [rows, bank.lines, file.days, currency],
  );

  const matchedNow = new Set(
    kept.flatMap(({ choice }) => choice.payments.map(({ requestId }) => requestId)),
  );
  /** Paid in the days the file covers, by our record, and not on it. */
  const missing = bank.payments.filter(
    ({ requestId, paidOn, lineId, currency: paidIn }) =>
      paidOn !== null &&
      lineId === null &&
      paidIn === currency &&
      paidOn >= file.days.first &&
      paidOn <= file.days.last &&
      !matchedNow.has(requestId),
  );

  /** The lines one request takes: the first of them, in the order of the file. */
  function firstOf() {
    const now: typeof kept = [];
    let payments = 0;
    for (const each of kept) {
      payments += each.choice.payments.length;
      if (now.length === MAX_BANK_LINES || payments > MAX_BANK_MATCHES) break;
      now.push(each);
    }
    return now;
  }
  const now = firstOf();
  const more = now.length < kept.length;

  const keyFor = useRequestKey();
  const form = useSubmit(
    ['rows'],
    naming(
      (field) => (topField(field) === 'lines' ? 'rows' : topField(field)),
      async () => {
        const again = chosenTwice(kept);
        if (again !== null) {
          refuseFields([
            {
              field: 'rows',
              message: `Lines ${String(again.first.line)} and ${String(again.second.line)} are both matched to ${again.payment.payeeName}, ${again.payment.reference}. Leave one out, or choose another payment.`,
            },
          ]);
        }
        const unlooked = kept.filter(
          ({ row, line, choice }) => needsTick(line, choice) && !checked.has(row.index),
        );
        const [first] = unlooked;
        if (first !== undefined) {
          refuseFields([
            {
              field: 'rows',
              message:
                unlooked.length === 1
                  ? `The ${differs(first.line, first.choice) ? 'amount' : 'day'} on line ${String(first.line.line)} is not what it is matched to. Tick that you have checked it, choose another payment or leave it out.`
                  : `The amount or day on lines ${linesNamed(unlooked.map(({ line }) => line.line))} is not what they are matched to. Tick that you have checked each one, choose another payment or leave it out.`,
            },
          ]);
        }
        const body: BankMatches = {
          currency,
          lines: now.map(({ line, choice }) => ({
            leftOn: line.leftOn,
            amountMinor: line.amountMinor,
            requestIds: choice.payments.map(({ requestId }) => requestId),
            differs: differs(line, choice),
            farApart: isFarApart(line, choice),
          })),
        };
        const { lines, payments } = await matchBankLines(body, keyFor(body));
        onDone({
          lines,
          payments,
          total: inMoney(now.reduce((sum, { line }) => sum + line.amountMinor, 0)),
          difference: askedWords(
            now.reduce((sum, { line }) => sum + line.amountMinor, 0),
            now.flatMap(({ choice }) => choice.payments),
            currency,
          ),
          more,
        });
      },
    ),
  );

  function choose(row: Row, value: string) {
    setValues((held) => held.map((each, index) => (index === row.index ? value : each)));
    setChecked((held) => new Set([...held].filter((index) => index !== row.index)));
  }

  const [undone, setUndone] = useState<{ readonly text: string; readonly failed: boolean }>({
    text: '',
    failed: false,
  });
  const undoing = useRef(false);
  /** Undoes a match made before, whose line then takes any payment. */
  async function undo(row: Row, line: BankLine) {
    if (undoing.current) return;
    undoing.current = true;
    try {
      await undoBankLine(line.id);
      onUndone();
      setBank((held) => ({
        ...held,
        lines: held.lines.filter(({ id }) => id !== line.id),
        payments: held.payments.map((payment) =>
          payment.lineId === line.id ? { ...payment, lineId: null } : payment,
        ),
      }));
      setRows((held) =>
        held.map((each) =>
          each.index === row.index ? { ...each, finding: { kind: 'none' } } : each,
        ),
      );
      setUndone({
        text: `The match on line ${String(row.read.line)} is undone. It can be matched again.`,
        failed: false,
      });
    } catch (error) {
      setUndone({
        text: asProblem(error)?.detail ?? 'Something went wrong. Try again.',
        failed: true,
      });
    }
    undoing.current = false;
  }

  const columns: readonly Column<Row>[] = [
    { key: 'line', header: 'Line', rowHeader: true, cell: ({ read }) => String(read.line) },
    {
      key: 'bank',
      header: 'At the bank',
      cell: ({ read }) => (
        <span className="block min-w-48 whitespace-normal">
          <span className="block break-words">
            {read.words === '' ? 'No description' : read.words}
          </span>
          <span className="block text-sm text-muted">{formatDate(read.leftOn)}</span>
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Money out',
      align: 'end',
      cell: ({ read }) => inMoney(read.amountMinor),
    },
    {
      key: 'payment',
      header: 'Paid for',
      cell: (row) =>
        row.finding.kind === 'before' ? (
          <Button
            aria-label={`Undo the match on line ${String(row.read.line)}`}
            onClick={() => {
              if (row.finding.kind === 'before') void undo(row, row.finding.line);
            }}
          >
            Undo the match
          </Button>
        ) : (
          <PaidFor
            row={row}
            choices={choices}
            value={values[row.index] ?? LEFT_OUT}
            onChange={(value) => {
              choose(row, value);
            }}
          />
        ),
    },
    {
      key: 'notes',
      header: 'What we found',
      cell: (row) => {
        const choice = choiceOf(row);
        const difference = choice === undefined ? 0 : differenceOf(row.read, choice, currency);
        const [first] = choice?.payments ?? [];
        return (
          <span className="flex min-w-56 flex-col items-start gap-1 text-sm whitespace-normal">
            {(choice === undefined || row.finding.kind === 'double') && (
              <FindingNotes row={row} bank={bank} />
            )}
            {byAmount(row) && <Tag tone="warning">Same amount only, so check</Tag>}
            {choice !== undefined &&
              row.finding.kind === 'found' &&
              values[row.index] === likeliest(row) &&
              (row.finding.by === 'reference'
                ? 'It shows our reference.'
                : row.finding.by === 'run'
                  ? 'It is the total of the run.'
                  : row.finding.by === 'name' && 'Same payee and amount.')}
            {choice !== undefined && needsTick(row.read, choice) && (
              <>
                {difference !== 0 && (
                  <Tag tone="warning">
                    {difference === null
                      ? 'Paid in another currency'
                      : `${inMoney(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'} than we asked for`}
                  </Tag>
                )}
                {isFarApart(row.read, choice) && (
                  <Tag tone="warning">{apart(row.read, choice)}</Tag>
                )}
                <Checkbox
                  label={
                    difference === 0 ? 'I have checked the days' : 'I have checked the difference'
                  }
                  checked={checked.has(row.index)}
                  onCheckedChange={(ticked) => {
                    const next = new Set(checked);
                    if (ticked) next.add(row.index);
                    else next.delete(row.index);
                    setChecked(next);
                  }}
                />
              </>
            )}
            {first !== undefined && first.paidOn !== null && first.paidOn !== row.read.leftOn && (
              <span>Recorded as paid on {formatDate(first.paidOn)}.</span>
            )}
            {choice?.payments.length === 1 && first !== undefined && first.cameBackOn !== null && (
              <span>The bank sent it back on {formatDate(first.cameBackOn)}.</span>
            )}
          </span>
        );
      },
    },
  ];

  const missingColumns: readonly Column<BankPayment>[] = [
    {
      key: 'paid',
      header: 'Recorded as paid',
      rowHeader: true,
      cell: ({ paidOn, runId }) => (
        <Link to={runPath(runId)}>{paidOn === null ? '' : formatDate(paidOn)}</Link>
      ),
    },
    { key: 'payee', header: 'Payee', cell: ({ payeeName }) => payeeName },
    { key: 'reference', header: 'Reference', cell: ({ reference }) => reference },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (payment) => pounds(payment.amountMinor, payment.currency),
    },
  ];

  const strayColumns: readonly Column<BankLine>[] = [
    { key: 'left', header: 'Left the bank', rowHeader: true, cell: (l) => formatDate(l.leftOn) },
    { key: 'paid', header: 'Paid for', cell: (l) => payeesOf(l.payments) },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (l) => pounds(l.amountMinor, l.currency),
    },
    { key: 'by', header: 'Matched by', cell: (l) => l.matchedBy ?? 'A former member' },
  ];

  const toMatch = counted(kept.length, 'line', 'lines');
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Notice
        tone={twice > 0 ? 'warning' : 'info'}
        title={
          kept.length === 0
            ? 'Nothing to match yet'
            : `${toMatch} to match, ${inMoney(kept.reduce((sum, { line }) => sum + line.amountMinor, 0))} together`
        }
      >
        {[
          twice > 0 ? `${counted(twice, 'line', 'lines')} may be a payment made twice.` : '',
          early > 0
            ? `${counted(early, 'line is', 'lines are')} for a run that is not recorded as paid.`
            : '',
          alike > 0
            ? `${counted(alike, 'line has', 'lines have')} the day and amount of one matched before, so check before you match ${alike === 1 ? 'it' : 'them'}.`
            : '',
          guesses > 0
            ? `${counted(guesses, 'line has', 'lines have')} only the amount in common with a payment, so choose those yourself.`
            : '',
          close > 0
            ? `${counted(close, 'line names', 'lines name')} a payee, with an amount or a day that is not quite ours, so choose ${close === 1 ? 'that' : 'those'} yourself.`
            : '',
          before > 0 ? `${counted(before, 'line was', 'lines were')} matched before.` : '',
          file.left > 0 ? `${counted(file.left, 'row was', 'rows were')} not money going out.` : '',
          'Nothing is matched until you say so.',
        ]
          .filter(Boolean)
          .join(' ')}
      </Notice>
      {bank.truncated && (
        <Notice tone="warning" title="Too many payments to look at together">
          Some of the oldest are left out. Use a file with fewer days so that each can be found.
        </Notice>
      )}
      <UnreadRows rows={file.unread} byHand="look for them by hand" />
      <div id="rows" tabIndex={-1}>
        <Panel title="Check each line">
          <div className="flex flex-wrap items-end gap-3">
            <FormField id="show" label="Show" className="w-80 max-w-full">
              <Select
                value={show}
                onChange={(event) => {
                  const next = event.currentTarget.value as Show;
                  setShow(next);
                  setListed(new Set(rows.filter(showing[next]).map(({ index }) => index)));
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
              {counted(shown.length, 'line', 'lines')}
            </p>
          </div>
          <p
            role={undone.failed ? 'alert' : 'status'}
            className={`text-body empty:hidden ${undone.failed ? 'font-medium text-danger' : 'text-ink'}`}
          >
            {undone.text}
          </p>
          <RowsInPages
            key={show}
            caption="Money that left the bank, and the payment each line is for"
            columns={columns}
            rows={shown}
            rowKey={({ read }) => String(read.line)}
          />
        </Panel>
      </div>
      <Panel title="Payments not in this file">
        <p className="text-body text-muted">
          {missing.length === 0
            ? `Every payment recorded as paid from ${formatDate(file.days.first)} to ${formatDate(file.days.last)} is in the file or matched already.`
            : `${counted(missing.length, 'payment', 'payments')} recorded as paid from ${formatDate(file.days.first)} to ${formatDate(file.days.last)} ${missing.length === 1 ? 'is' : 'are'} not matched to a line. The bank may have taken a payment later than the day recorded, or from another account.`}
        </p>
        {missing.length > 0 && (
          <DataTable
            caption="Payments recorded as paid that are not matched to a line"
            captionHidden
            columns={missingColumns}
            rows={missing.slice(0, MISSING_SHOWN)}
            rowKey={({ requestId }) => requestId}
          />
        )}
        {missing.length > MISSING_SHOWN && (
          <p className="text-body text-muted">
            and {counted(missing.length - MISSING_SHOWN, 'more', 'more')}
          </p>
        )}
      </Panel>
      {strays.length > 0 && (
        <Panel title="Matched before, and not in this file">
          <p className="text-body text-muted">
            {counted(strays.length, 'match is', 'matches are')} of days this file covers, and the
            file has no line left for {strays.length === 1 ? 'it' : 'at least one of them'}. It may
            be from another account’s file. If it is not, one line was matched twice: undo the wrong
            one from the list of matches on the page before this one, where you can also find older
            ones.
          </p>
          <DataTable
            caption="Matches with no line in this file"
            captionHidden
            columns={strayColumns}
            rows={strays.slice(0, MISSING_SHOWN)}
            rowKey={({ id }) => id}
          />
        </Panel>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {kept.length > 0 && (
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Match {more ? `the first ${counted(now.length, 'line', 'lines')}` : toMatch}
          </Button>
        )}
        <Button onClick={onBack}>Choose the file again</Button>
      </div>
    </form>
  );
}

/** The payments listed that the file does not show. */
const MISSING_SHOWN = 100;
