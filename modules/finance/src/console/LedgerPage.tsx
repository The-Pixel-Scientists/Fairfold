// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  DataTable,
  EmptyState,
  FormField,
  Link,
  MonthColumns,
  Notice,
  PageHeader,
  Panel,
  Select,
  Stats,
  Tag,
  useCan,
  useListView,
  useLoad,
  useNavigate,
  useSearch,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { dateFormatOf, formatNumber } from '@pixel-scientists/domain/platform';

import { bankReferenceOf, MAX_LEDGER_ROWS, paymentLedgerQuerySchema } from '../contracts/index.ts';
import type { PaymentLedger, PaymentLedgerQuery, PaymentRequest } from '../contracts/index.ts';
import { loadLedger } from './loaders.ts';
import { EVER, LEDGER_PATH, PAYMENTS_PATH, payeePath } from './paths.ts';
import { formatDate, nameCell, paymentsCount, plainAmount, pounds, sourceWords } from './words.ts';
import { PaymentsSections } from './PaymentsSections.tsx';

const NO_QUERY: PaymentLedgerQuery = {};

/** The ledger's address for a query, leaving out what is not set. */
export function ledgerSearch(query: PaymentLedgerQuery): string {
  const entries = Object.entries(query).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
  );
  return entries.length === 0 ? '' : `?${new URLSearchParams(entries).toString()}`;
}

const lastDay = (month: string) => {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(year, number, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** The spans the page offers, from today on the browser's calendar. */
export function spans(day: string): Record<string, { label: string; from?: string; to?: string }> {
  const year = Number(day.slice(0, 4));
  return {
    last12: { label: 'The last 12 months' },
    thisYear: { label: `${String(year)} so far`, from: `${String(year)}-01-01` },
    lastYear: {
      label: String(year - 1),
      from: `${String(year - 1)}-01-01`,
      to: `${String(year - 1)}-12-31`,
    },
    ever: { label: 'Every payment', from: EVER },
  };
}

const monthFormat = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortMonth = dateFormatOf({ month: 'short', timeZone: 'UTC' });
const monthName = (month: string) => monthFormat.format(new Date(`${month}-01T00:00Z`));
const tickName = (month: string) => {
  const name = shortMonth.format(new Date(`${month}-01T00:00Z`));
  return month.endsWith('-01') ? `${name} ${month.slice(2, 4)}` : name;
};

const loadFor = (search: string) => {
  const parsed = paymentLedgerQuerySchema.safeParse(
    Object.fromEntries(new URLSearchParams(search)),
  );
  return loadLedger(parsed.success ? parsed.data : NO_QUERY);
};

const columns: readonly Column<PaymentRequest>[] = [
  {
    key: 'paid',
    header: 'Paid on',
    rowHeader: true,
    sortable: true,
    cell: (payment) => (payment.paidOn === null ? '' : formatDate(payment.paidOn)),
  },
  {
    key: 'payee',
    header: 'Payee',
    sortable: true,
    cell: (payment) => (
      <>
        <span className={nameCell}>
          <Link to={payeePath(payment.payeePartyId)}>{payment.payeeName}</Link>
        </span>
        {payment.cameBack !== null && (
          // Paid that day, then sent back by the bank (#285).
          <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <Tag tone="warning">Came back</Tag>
            {formatDate(payment.cameBack.on)}
          </span>
        )}
      </>
    ),
  },
  { key: 'for', header: 'For', cell: (payment) => sourceWords(payment.source) },
  { key: 'due', header: 'Due', cell: (payment) => formatDate(payment.dueOn) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    sortable: true,
    cell: (payment) => pounds(payment.amountMinor, payment.currency),
  },
  {
    key: 'bank',
    header: 'Left the bank',
    cell: (payment) =>
      payment.leftBankOn === null ? (
        <span className="text-muted">Not matched</span>
      ) : (
        formatDate(payment.leftBankOn)
      ),
  },
];

function Ledger({ ledger, query }: { ledger: PaymentLedger; query: PaymentLedgerQuery }) {
  const today = useTenantToday();
  const navigate = useNavigate();
  const canSeePayees = useCan('finance.payees.read');
  const go = (next: PaymentLedgerQuery) => {
    navigate(`${LEDGER_PATH}${ledgerSearch(next)}`);
  };
  const offered = spans(today);
  const chosen =
    Object.entries(offered).find(
      ([, span]) => span.from === query.from && span.to === query.to,
    )?.[0] ?? 'custom';
  const payeeName = ledger.payments[0]?.payeeName;
  const sources = [...new Set(ledger.payments.map((payment) => payment.source.kind))];
  const view = useListView({
    list: 'payments_ledger',
    noun: { one: 'payment', other: 'payments' },
    fileName: 'payments-ledger',
    rows: ledger.payments,
    search: { label: 'Payee', text: (payment) => payment.payeeName },
    filters: [
      {
        key: 'for',
        label: 'For',
        all: 'Anything',
        options: sources.map((kind) => ({ value: kind, label: sourceWords({ kind }) })),
        matches: (payment, value) => payment.source.kind === value,
      },
      {
        key: 'bank',
        label: 'At the bank',
        all: 'Matched or not',
        options: [
          { value: 'yes', label: 'Matched to a bank line' },
          { value: 'no', label: 'Not matched yet' },
        ],
        matches: (payment, value) => (payment.leftBankOn !== null) === (value === 'yes'),
      },
    ],
    sorts: {
      paid: (payment) => payment.paidOn ?? '',
      payee: (payment) => payment.payeeName,
      amount: (payment) => payment.amountMinor,
    },
    defaultSort: { key: 'paid', direction: 'descending' },
    csv: [
      { header: 'Paid on', value: (payment) => payment.paidOn ?? '' },
      { header: 'Payee', value: (payment) => payment.payeeName },
      { header: 'For', value: (payment) => sourceWords(payment.source) },
      { header: 'Due', value: (payment) => payment.dueOn },
      {
        header: 'Amount',
        value: (payment) => plainAmount(payment.amountMinor, payment.currency),
      },
      { header: 'Currency', value: (payment) => payment.currency },
      { header: 'Came back on', value: (payment) => payment.cameBack?.on ?? '' },
      { header: 'Left the bank on', value: (payment) => payment.leftBankOn ?? '' },
      { header: 'Bank reference', value: (payment) => bankReferenceOf(payment.id) },
      { header: 'Number in your accounts', value: (payment) => payment.accountsNumber ?? '' },
      // Fairfold's id, under the heading the ledger export gives it. "Payment reference" there
      // is the organisation's own code for the payment, which this list does not hold.
      { header: 'Payment id', value: (payment) => payment.id },
    ],
  });

  return (
    <>
      <div className="flex flex-wrap items-end gap-4">
        <FormField id="ledger-span" label="Paid in" className="w-64">
          <Select
            value={chosen}
            onChange={(event) => {
              const span = offered[event.currentTarget.value];
              if (span !== undefined) go({ payee: query.payee, from: span.from, to: span.to });
            }}
          >
            {Object.entries(offered).map(([key, span]) => (
              <option key={key} value={key}>
                {span.label}
              </option>
            ))}
            {chosen === 'custom' && (
              <option value="custom">
                {formatDate(ledger.from)} to {formatDate(ledger.to)}
              </option>
            )}
          </Select>
        </FormField>
        {query.payee !== undefined && (
          <p className="text-body text-muted">
            Only payments to{' '}
            {canSeePayees ? (
              <Link to={payeePath(query.payee)}>{payeeName ?? 'this payee'}</Link>
            ) : (
              (payeeName ?? 'this payee')
            )}
            .{' '}
            <Link to={`${LEDGER_PATH}${ledgerSearch({ from: query.from, to: query.to })}`}>
              Show every payee
            </Link>
          </p>
        )}
      </div>
      <Stats
        label="Paid in this span"
        items={[
          { label: 'Payments', value: String(ledger.totals.payments) },
          {
            label: 'Paid',
            // What stayed paid, as everywhere else (#960); the rows below have both ways.
            value: pounds(ledger.totals.paidMinor - ledger.totals.returnedMinor, ledger.currency),
            ...(ledger.totals.returned === 0
              ? {}
              : {
                  detail: `${pounds(ledger.totals.paidMinor, ledger.currency)} went out and ${pounds(ledger.totals.returnedMinor, ledger.currency)} came back from the bank (${paymentsCount(ledger.totals.returned)})`,
                }),
          },
          { label: 'From', value: formatDate(ledger.from) },
          { label: 'To', value: formatDate(ledger.to) },
        ]}
      />
      {ledger.months.length > 1 && ledger.months.length <= 60 && (
        <Panel>
          <MonthColumns
            title={ledger.totals.returned === 0 ? 'Paid by month' : 'Sent by month'}
            series={[
              {
                key: 'paid',
                label: ledger.totals.returned === 0 ? 'Paid' : 'Sent',
                tone: 'success',
              },
            ]}
            columns={ledger.months.map((month) => ({
              month: month.month,
              values: { paid: month.paidMinor },
            }))}
            format={(minor) => pounds(minor, ledger.currency)}
            formatMonth={tickName}
            nameMonth={monthName}
            onSelect={(month) => {
              go({ payee: query.payee, from: `${month}-01`, to: lastDay(month) });
            }}
            selectLabel="Show the payments made in"
          />
          <p className="text-sm text-muted">Pick a month to list only its payments.</p>
        </Panel>
      )}
      {ledger.truncated && (
        <Notice tone="warning" title="Only the newest payments are listed">
          More than {formatNumber(MAX_LEDGER_ROWS)} payments were made in this span. The totals and
          the chart count every one; pick a shorter span to list them all.
        </Notice>
      )}
      <Panel title="Payments made">
        {ledger.payments.length === 0 ? (
          <EmptyState title="No payments in this span" headingLevel="h3">
            <p>Payments appear here once their run is marked as paid.</p>
          </EmptyState>
        ) : (
          <>
            {view.toolbar}
            <DataTable
              caption="Payments made, newest first"
              captionHidden
              columns={columns}
              rows={view.rows}
              rowKey={(payment) => payment.id}
              sort={view.sort}
              onSortChange={view.onSortChange}
              empty={<p className="text-body text-muted">No payments match.</p>}
            />
            {view.pager}
          </>
        )}
      </Panel>
    </>
  );
}

/** Every payment made, by the date the bank paid it: the paid side of the books. */
export default function LedgerPage() {
  const search = useSearch(paymentLedgerQuerySchema);
  const query = search.success ? search.data : NO_QUERY;
  const key = ledgerSearch(query);
  const { state, retry } = useLoad(loadFor, key);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Payments ledger"
        description="Every payment made, by the date the bank paid it. Download the list to reconcile it with your accounts."

        breadcrumbs={[{ label: 'Payments', to: PAYMENTS_PATH }, { label: 'Ledger' }]}
      >
        <PaymentsSections />
      </PageHeader>
      {useCan('finance.payments.read') ? (
        <WhenLoaded state={state} label="Loading the ledger" retry={retry}>
          {(ledger) => <Ledger key={key} ledger={ledger} query={query} />}
        </WhenLoaded>
      ) : (
        <EmptyState title="You cannot see payments">
          <AccessAdvice>Ask an administrator if you need to see the payments ledger.</AccessAdvice>
        </EmptyState>
      )}
    </div>
  );
}
