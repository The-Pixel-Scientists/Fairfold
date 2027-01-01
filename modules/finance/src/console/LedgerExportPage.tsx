// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The ledger export (issue 206): the payments made, or the commitments still
// to pay, between two dates, as a CSV file any ledger can import. The page
// shows what the file holds before it is saved, lets a member who prepares
// payment runs add the finance system's reference to a payment, and lets
// them choose the file's columns and formats for everyone in the funder.
// docs/admin/ledger-export.md describes each column.

import {
  asProblem,
  Button,
  Checkbox,
  DataTable,
  DateInput,
  FormField,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  SaidNotice,
  Select,
  Stats,
  useBaseCurrency,
  useCan,
  useLoad,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  ledgerAmountFormats,
  ledgerColumnKeys,
  ledgerColumns,
  ledgerDateFormats,
  ledgerExportQuerySchema,
  ledgerLayoutSchema,
} from '../contracts/index.ts';
import type {
  LedgerColumn,
  LedgerExport,
  LedgerLayout,
  LedgerLayoutAnswer,
  LedgerRow,
  ReferenceAnswer,
} from '../contracts/index.ts';
import { saveText } from './download.ts';
import { exportTheLedger, loadLedgerLayout, saveLedgerLayout } from './loaders.ts';
import { PAYMENTS_PATH } from './paths.ts';
import { ReferenceEditor } from './Reference.tsx';
import { formatDate, pounds } from './words.ts';
import { PaymentsSections } from './PaymentsSections.tsx';

/** The rows the page shows; the file holds them all. */
const SHOWN = 100;

/**
 * What the rows come to. Rows of one export can be in different currencies (#144), which
 * cannot be added up as they stand, so there is a total for each: "£4,250 and €1,000".
 * No rows come to 0 in `base`.
 */
export function totalWords(
  rows: readonly Pick<LedgerRow, 'amountMinor' | 'currency'>[],
  base: string,
): string {
  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.amountMinor);
  }
  if (totals.size === 0) return pounds(0, base);
  return [...totals].map(([currency, minor]) => pounds(minor, currency)).join(' and ');
}

/**
 * A key for each row of the table. A payment or an instalment has an id; money paid back has
 * none, so two repayments received on one day are told apart by their place among the rows.
 */
export function rowKeys(rows: readonly LedgerRow[]): Map<LedgerRow, string> {
  const seen = new Map<string, number>();
  return new Map(
    rows.map((row) => {
      const key = `${row.kind}-${row.paymentId ?? row.instalmentId ?? row.dueOn}`;
      const before = seen.get(key) ?? 0;
      seen.set(key, before + 1);
      return [row, before === 0 ? key : `${key}-${String(before)}`];
    }),
  );
}

const problemOf = (error: unknown) =>
  asProblem(error)?.detail ?? 'Something went wrong. Try again.';

/** The first day of the month three months before `day`'s, as `2027-01-01`. */
function quarterBefore(day: string): string {
  const [year = 0, month = 1] = day.split('-').map(Number);
  const index = year * 12 + month - 1 - 2;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}

function ExportPanel() {
  const today = useTenantToday();
  const currency = useBaseCurrency();
  const [what, setWhat] = useState<'payments' | 'commitments'>('payments');
  const [from, setFrom] = useState<unknown>(quarterBefore(today));
  const [to, setTo] = useState<unknown>(today);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<LedgerExport | null>(null);
  const [pending, setPending] = useState(false);

  async function make() {
    const query = ledgerExportQuerySchema.safeParse({ what, from, to });
    if (!query.success) {
      setProblem(query.error.issues[0]?.message ?? 'Check the dates.');
      return;
    }
    setPending(true);
    setProblem(null);
    try {
      setMade(await exportTheLedger(query.data));
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setPending(false);
    }
  }

  const shown = made?.rows.slice(0, SHOWN) ?? [];
  const keys = rowKeys(shown);

  const setReference = (paymentId: string, { reference, updatedAt }: ReferenceAnswer) => {
    setMade((now) =>
      now === null
        ? now
        : {
            ...now,
            rows: now.rows.map((row) =>
              row.paymentId === paymentId
                ? { ...row, paymentReference: reference, paymentReferenceUpdatedAt: updatedAt }
                : row,
            ),
          },
    );
  };

  const columns: Column<LedgerRow>[] = [
    {
      key: 'date',
      header: what === 'payments' ? 'Paid' : 'Due',
      cell: (row) => formatDate(row.paidOn ?? row.dueOn),
    },
    { key: 'payee', header: 'Payee', rowHeader: true, cell: (row) => row.payeeName },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (row) => pounds(row.amountMinor, row.currency),
    },
    {
      key: 'grant',
      header: 'Grant reference',
      cell: (row) => row.grantReference ?? <span className="text-muted">None</span>,
    },
    {
      key: 'payment',
      header: 'Payment reference',
      cell: (row) =>
        row.paymentId === null ? (
          <span className="text-muted">Not sent yet</span>
        ) : (
          <ReferenceEditor
            subject="payment"
            subjectId={row.paymentId}
            saved={{
              reference: row.paymentReference,
              updatedAt: row.paymentReferenceUpdatedAt,
            }}
            label={`the payment to ${row.payeeName} of ${pounds(row.amountMinor, row.currency)}`}
            onSaved={(saved) => {
              if (row.paymentId !== null) setReference(row.paymentId, saved);
            }}
          />
        ),
    },
  ];

  return (
    <Panel title="Make an export">
      <div className="flex flex-col gap-5">
        {problem !== null && (
          <p role="alert" className="font-medium text-danger">
            {problem}
          </p>
        )}
        <RadioGroup
          legend="What to export"
          name="ledger-what"
          value={what}
          onValueChange={(value) => {
            setWhat(value === 'commitments' ? 'commitments' : 'payments');
            setMade(null);
          }}
          options={[
            { value: 'payments', label: 'Payments made', hint: 'By the date the bank paid them.' },
            {
              value: 'commitments',
              label: 'Commitments due',
              hint: 'Grant instalments not paid yet, by the date they are due.',
            },
          ]}
        />
        <div className="flex flex-wrap gap-6">
          <DateInput legend="From" id="ledger-from" value={from} onChange={setFrom} />
          <DateInput legend="To" id="ledger-to" value={to} onChange={setTo} />
        </div>
        <div>
          <Button
            variant="primary"
            aria-disabled={pending || undefined}
            onClick={() => {
              void make();
            }}
          >
            Make the export
          </Button>
        </div>
        {made !== null && (
          <div className="flex flex-col gap-4">
            <Stats
              label="This export"
              items={[
                { label: 'Rows', value: String(made.rows.length) },
                { label: 'Total', value: totalWords(made.rows, currency) },
                {
                  label: 'With a grant reference',
                  value: String(made.rows.filter((row) => row.grantReference !== null).length),
                },
              ]}
            />
            {made.truncated && (
              <Notice tone="warning" title="Not every row is in this file">
                More rows matched than one file holds. Choose a shorter span and export the rest
                separately.
              </Notice>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={() => {
                  saveText(made.filename, made.csv, 'text/csv;charset=utf-8');
                }}
              >
                Download {made.filename}
              </Button>
            </div>
            <DataTable
              caption={`What the export holds${made.rows.length > SHOWN ? `, first ${String(SHOWN)} rows` : ''}`}
              columns={columns}
              rows={shown}
              rowKey={(row) => keys.get(row) ?? ''}
              empty={<p className="text-muted">Nothing in these dates.</p>}
            />
          </div>
        )}
      </div>
    </Panel>
  );
}

function LayoutPanel({ loaded }: { loaded: LedgerLayoutAnswer }) {
  const canChange = useCan('finance.payment_runs.prepare');
  const [layout, setLayout] = useState<LedgerLayout>(loaded.layout);
  const [adding, setAdding] = useState('');
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const opened = useOpened(loaded);
  const unused = ledgerColumnKeys.filter((key) => !layout.columns.includes(key));

  const change = (next: Partial<LedgerLayout>) => {
    setSaid('');
    setLayout((now) => ({ ...now, ...next }));
  };
  const move = (index: number, by: -1 | 1) => {
    const columns = [...layout.columns];
    const [taken] = columns.splice(index, 1);
    if (taken === undefined) return;
    columns.splice(index + by, 0, taken);
    change({ columns });
  };

  async function save() {
    const checked = ledgerLayoutSchema.safeParse(layout);
    if (!checked.success) {
      setProblem(checked.error.issues[0]?.message ?? 'Check the layout.');
      return;
    }
    try {
      const saved = await opened((options) => saveLedgerLayout(checked.data, options));
      setLayout(saved.layout);
      setProblem(null);
      setSaid('Layout saved. Every export uses it from now on.');
    } catch (error) {
      setProblem(problemOf(error));
    }
  }

  return (
    <Panel title="Layout of the file">
      <div className="flex flex-col gap-5">
        <p className="text-body text-muted">
          The columns your ledger expects, in its order. Every export by anyone in your organisation
          uses this layout.
          {!loaded.saved && ' This is the layout Fairfold ships with until you save your own.'}
        </p>
        <SaidNotice>{said}</SaidNotice>
        {problem !== null && (
          <div role="alert">
            <Notice tone="danger" title={problem} />
          </div>
        )}
        <ol className="flex flex-col divide-y divide-divider rounded-md border border-divider">
          {layout.columns.map((key, index) => (
            <li key={key} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <span className="w-6 text-muted">{String(index + 1)}</span>
              <span className="min-w-40 flex-1">
                <span className="font-medium text-ink">{ledgerColumns[key].heading}</span>
                <span className="block text-small text-muted">{ledgerColumns[key].about}</span>
              </span>
              {canChange && (
                <span className="flex gap-1">
                  {index > 0 && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        move(index, -1);
                      }}
                    >
                      Up<span className="sr-only"> {ledgerColumns[key].heading}</span>
                    </Button>
                  )}
                  {index < layout.columns.length - 1 && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        move(index, 1);
                      }}
                    >
                      Down<span className="sr-only"> {ledgerColumns[key].heading}</span>
                    </Button>
                  )}
                  {layout.columns.length > 1 && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        change({ columns: layout.columns.filter((column) => column !== key) });
                      }}
                    >
                      Remove<span className="sr-only"> {ledgerColumns[key].heading}</span>
                    </Button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ol>
        {canChange && (
          <>
            {unused.length > 0 && (
              <div className="flex flex-wrap items-end gap-2">
                <FormField id="ledger-add-column" label="Add a column" className="w-full max-w-xs">
                  <Select
                    value={adding}
                    onChange={(event) => {
                      setAdding(event.currentTarget.value);
                    }}
                  >
                    <option value="">Choose a column</option>
                    {unused.map((key) => (
                      <option key={key} value={key}>
                        {ledgerColumns[key].heading}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <Button
                  onClick={() => {
                    if (adding === '') return;
                    change({ columns: [...layout.columns, adding as LedgerColumn] });
                    setAdding('');
                  }}
                >
                  Add
                </Button>
              </div>
            )}
            <RadioGroup
              legend="Dates"
              name="ledger-dates"
              value={layout.dateFormat}
              onValueChange={(value) => {
                change({ dateFormat: value === 'uk' ? 'uk' : 'iso' });
              }}
              options={[
                { value: 'iso', label: `Year first, like ${ledgerDateFormats.iso}` },
                { value: 'uk', label: `Day first, like ${ledgerDateFormats.uk}` },
              ]}
            />
            <RadioGroup
              legend="Amounts"
              name="ledger-amounts"
              value={layout.amountFormat}
              onValueChange={(value) => {
                change({ amountFormat: value === 'pence' ? 'pence' : 'pounds' });
              }}
              options={[
                { value: 'pounds', label: `With decimals, like ${ledgerAmountFormats.pounds}` },
                { value: 'pence', label: `In pence or cents, like ${ledgerAmountFormats.pence}` },
              ]}
            />
            <Checkbox
              label="Start the file with a row of column headings"
              checked={layout.header}
              onCheckedChange={(header) => {
                change({ header });
              }}
            />
            <div>
              <Button
                variant="primary"
                onClick={() => {
                  void save();
                }}
              >
                Save layout
              </Button>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}

export default function LedgerExportPage() {
  const { state, retry } = useLoad(loadLedgerLayout);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Export for your ledger"
        description="Payments made and commitments due as a CSV file your finance system can import, with your own references beside each payee, grant and payment."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Export for your ledger' },
        ]}
      >
        <PaymentsSections />
      </PageHeader>
      <ExportPanel />
      <WhenLoaded state={state} label="Loading the layout" retry={retry}>
        {(loaded) => <LayoutPanel loaded={loaded} />}
      </WhenLoaded>
    </div>
  );
}
