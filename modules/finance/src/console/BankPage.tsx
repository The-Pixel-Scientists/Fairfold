// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Matches the payments made to the lines of the bank's own export (ADR
// 0122), so somebody can see that each one left the account, once, at the
// amount that was asked for. The file is read on this page and is not sent.

import {
  AccessAdvice,
  asProblem,
  Button,
  DataTable,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  refuse,
  useCan,
  useLoad,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { currencyName, isCurrency, readCsvRows, todayIn } from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';
import {
  ChoiceField,
  columnId,
  count,
  counted,
  FileColumns,
  fileWords,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { MAX_BANK_PAYMENTS, type Bank, type BankLine } from '../contracts/index.ts';
import { findPayments } from './bank/match.ts';
import { Matched } from './bank/Matched.tsx';
import type { FoundFile, MatchedLines } from './bank/Matched.tsx';
import {
  bankFields,
  bankLabels,
  openRows,
  readBankFile,
  signOf,
  signs,
  type Opened,
  type Sign,
} from './bank/rows.ts';
import { loadBank, loadRecentBank, undoBankLine } from './loaders.ts';
import { PAYMENTS_PATH } from './paths.ts';
import { PaymentsSections } from './PaymentsSections.tsx';
import { formatDate, pounds } from './words.ts';

const TITLE = 'Match to your bank';
const MAX_BYTES = 5 * 1024 * 1024;
/** The payments read before the file's first day and after its last, in case the days differ. */
const AROUND_DAYS = 60;
/** The longest a file may cover: a year, and a little over. */
const MAX_FILE_DAYS = 370;

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAfter = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

function ChooseFile({
  recent,
  hidden,
  onFound,
}: {
  recent: Bank;
  /** Kept on the page while its lines are checked, so going back finds it as it was. */
  hidden: boolean;
  onFound: (file: FoundFile) => void;
}) {
  const today = todayIn(useTenantTimeZone());
  const [name, setName] = useState('');
  const [file, setFile] = useState<Opened | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [currency, setCurrency] = useState<Currency>(recent.currency);

  const form = useSubmit(['file', ...bankFields.map(columnId), 'sign', 'currency'], async () => {
    if (file === null) {
      return refuse('file', tooBig ? 'Choose a file of up to 5 MB.' : 'Choose the bank’s file.');
    }
    if (file.columns.leftOn === undefined) {
      refuse(columnId('leftOn'), 'Choose the column that says the day.');
    }
    if (file.columns.out === undefined) {
      refuse(columnId('out'), 'Choose the column that holds money going out.');
    }
    if (file.columns.words === undefined) {
      refuse(columnId('words'), 'Choose the column that says who was paid or what for.');
    }
    const read = readBankFile(file, { today, currency });
    if (read.read.length === 0 || read.days === null) {
      return refuse(
        'file',
        read.unread[0] === undefined
          ? 'No money went out in this file. Check which column holds it, and how it shows money going out.'
          : `No line could be read. On line ${String(read.unread[0].line)}: ${read.unread[0].why}`,
      );
    }
    const { first, last } = read.days;
    if (daysAfter(first, MAX_FILE_DAYS) < last) {
      refuse('file', 'This file covers more than a year. Download a shorter one from your bank.');
    }
    const bank = await loadBank({
      from: daysAfter(first, -AROUND_DAYS),
      to: daysAfter(last, AROUND_DAYS),
    });
    onFound({
      fileName: name,
      currency,
      bank,
      days: read.days,
      lines: findPayments(read.read, bank, currency),
      unread: read.unread,
      left: read.left,
    });
  });

  async function choose(picked: File | undefined) {
    const big = picked !== undefined && picked.size > MAX_BYTES;
    setTooBig(big);
    if (picked === undefined || big) {
      setFile(null);
      return;
    }
    // A bank's file is often saved the way older Windows programs save text.
    const rows = readCsvRows(await fileWords(picked));
    setName(picked.name.slice(-200));
    setFile(openRows(rows));
  }

  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      hidden={hidden}
      className={hidden ? undefined : 'flex max-w-3xl flex-col gap-stack'}
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The bank’s file">
        <div className="flex flex-col gap-5">
          <FormField
            id="file"
            label="CSV file"
            hint="Download it from your online banking, for up to a year and 5 MB. It is read on your computer and not sent to us. Only the day and the amount of each line you match are kept."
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
            <>
              <FileColumns
                form={form}
                rows={file.rows.map(({ cells }) => cells)}
                fields={bankFields}
                labels={bankLabels}
                required={['leftOn', 'out', 'words']}
                columns={file.columns}
                onColumns={(columns) => {
                  const heading = file.rows[0]?.cells[columns.out ?? -1] ?? '';
                  setFile({
                    ...file,
                    columns,
                    sign:
                      columns.out === file.columns.out || !file.headings
                        ? file.sign
                        : signOf(heading),
                  });
                }}
                headings={file.headings}
                onHeadings={(headings) => {
                  setFile({ ...file, headings });
                }}
              />
              <ChoiceField
                form={form}
                id="sign"
                label="How that column shows money going out"
                none={null}
                value={file.sign}
                onChange={(sign) => {
                  setFile({ ...file, sign: sign as Sign });
                }}
                options={Object.entries(signs).map(([value, label]) => ({ value, label }))}
              />
            </>
          )}
          {recent.currencies.length > 1 && (
            <ChoiceField
              form={form}
              id="currency"
              label="The account’s currency"
              none={null}
              value={currency}
              onChange={(code) => {
                if (isCurrency(code)) setCurrency(code);
              }}
              options={recent.currencies.map((value) => ({ value, label: currencyName(value) }))}
            />
          )}
        </div>
      </Panel>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Find the payments
        </Button>
      </div>
    </form>
  );
}

/** The payments a line paid, as one cell. */
function paidWords(line: BankLine): string {
  const [only] = line.payments;
  return line.payments.length === 1 && only !== undefined
    ? `${only.payeeName}, ${only.reference}`
    : `${counted(line.payments.length, 'payment', 'payments')} in one sum`;
}

/** The lines matched in the last 90 days, each of which can be undone. */
function Before({ recent, onUndone }: { recent: Bank; onUndone: (notice: string) => void }) {
  const prepares = useCan('finance.payment_runs.prepare');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const left = recent.payments.filter(({ paidOn, lineId }) => paidOn !== null && lineId === null);
  const made = recent.payments.filter(({ paidOn }) => paidOn !== null).length;

  async function undo(line: BankLine) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await undoBankLine(line.id);
      onUndone(
        `The match for ${pounds(line.amountMinor, line.currency)} on ${formatDate(line.leftOn)} is undone.`,
      );
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
    setBusy(false);
  }

  const columns: readonly Column<BankLine>[] = [
    { key: 'left', header: 'Left the bank', rowHeader: true, cell: (l) => formatDate(l.leftOn) },
    { key: 'paid', header: 'Paid for', cell: paidWords },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (line) => pounds(line.amountMinor, line.currency),
    },
    { key: 'by', header: 'Matched by', cell: (line) => line.matchedBy ?? 'A former member' },
    ...(prepares
      ? [
          {
            key: 'undo',
            header: 'Undo',
            cell: (line: BankLine) => (
              <Button
                aria-label={`Undo the match for ${paidWords(line)}, ${pounds(line.amountMinor, line.currency)}`}
                aria-disabled={busy || undefined}
                onClick={() => {
                  void undo(line);
                }}
              >
                Undo
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <Panel title="Matched in the last 90 days">
      <p className="text-body text-muted">
        {recent.truncated
          ? // The list was cut, so its count is not the count of every payment.
            `More than ${count(MAX_BANK_PAYMENTS)} payments or matched lines fall in the last 90 days, so the oldest are left out here. ${
              left.length === 0
                ? `The latest ${counted(made, 'payment', 'payments')} recorded as paid ${made === 1 ? 'is' : 'are'} matched to the bank.`
                : `${count(left.length)} of the latest ${counted(made, 'payment', 'payments')} recorded as paid ${left.length === 1 ? 'is' : 'are'} not matched to the bank.`
            }`
          : made === 0
            ? 'No payment was recorded as paid in the last 90 days.'
            : left.length === 0
              ? `All ${counted(made, 'payment', 'payments')} recorded as paid in the last 90 days ${made === 1 ? 'is' : 'are'} matched to the bank.`
              : `${count(left.length)} of the ${counted(made, 'payment', 'payments')} recorded as paid in the last 90 days ${left.length === 1 ? 'is' : 'are'} not matched to the bank.`}
      </p>
      {problem !== '' && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {recent.lines.length === 0 ? (
        <EmptyState title="Nothing matched yet" headingLevel="h3">
          <p>Lines of the bank’s file appear here once they are matched to payments.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Bank lines matched to payments in the last 90 days, newest first"
          captionHidden
          columns={columns}
          rows={recent.lines}
          rowKey={(line) => line.id}
        />
      )}
    </Panel>
  );
}

function Match({ recent, reload }: { recent: Bank; reload: () => void }) {
  const prepares = useCan('finance.payment_runs.prepare');
  const [file, setFile] = useState<FoundFile | null>(null);
  const [notice, setNotice] = useState<{ title: string; body: string } | null>(null);
  const [done, setDone] = useState(0);
  /** Whether a match was undone while going through the file. */
  const [stale, setStale] = useState(false);
  return (
    <>
      <div role="status" className="empty:hidden">
        {file === null && notice !== null && (
          <Notice tone="success" title={notice.title}>
            {notice.body}
          </Notice>
        )}
      </div>
      {prepares && (
        <ChooseFile
          key={done}
          recent={recent}
          hidden={file !== null}
          onFound={(found) => {
            setFile(found);
            setNotice(null);
            window.scrollTo(0, 0);
          }}
        />
      )}
      {file === null ? (
        <Before
          recent={recent}
          onUndone={(title) => {
            setNotice({ title, body: 'Its payments can be matched to another line.' });
            reload();
          }}
        />
      ) : (
        <Matched
          file={file}
          onUndone={() => {
            setStale(true);
          }}
          onBack={() => {
            setFile(null);
            if (stale) reload();
            setStale(false);
          }}
          onDone={(matched: MatchedLines) => {
            setFile(null);
            setDone(done + 1);
            setNotice({
              title: `${counted(matched.lines, 'bank line', 'bank lines')} matched to ${counted(matched.payments, 'payment', 'payments')}`,
              body: matched.more
                ? 'There was more to match than can be done at once. Choose the same file again for the rest.'
                : `They come to ${matched.total}.`,
            });
            reload();
            window.scrollTo(0, 0);
          }}
        />
      )}
    </>
  );
}

function Body() {
  const [turn, setTurn] = useState(0);
  const { state, retry } = useLoad(loadRecentBank, turn);
  return (
    <WhenLoaded state={state} label="Loading the payments made" retry={retry}>
      {(recent) => (
        <Match
          recent={recent}
          reload={() => {
            setTurn(turn + 1);
          }}
        />
      )}
    </WhenLoaded>
  );
}

export default function BankPage() {
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={TITLE}
        description="Check the payments you made against what left your bank account. You go through each line before it is matched, and matching changes no payment."
        breadcrumbs={[{ label: 'Payments', to: PAYMENTS_PATH }, { label: TITLE }]}
      >
        <PaymentsSections />
      </PageHeader>
      {useCan('finance.payments.read') ? (
        <Body />
      ) : (
        <EmptyState title="You cannot see payments">
          <AccessAdvice>
            Ask an administrator if you need to match payments to the bank.
          </AccessAdvice>
        </EmptyState>
      )}
    </div>
  );
}
