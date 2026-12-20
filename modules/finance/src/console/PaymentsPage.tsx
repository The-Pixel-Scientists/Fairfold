// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  buttonClassName,
  DataTable,
  DateInput,
  EmptyState,
  ErrorSummary,
  Link,
  PageHeader,
  RecordTasksPanel,
  Panel,
  Tag,
  useCan,
  useListView,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { formatTime } from '@pixel-scientists/ui';
import { useState } from 'react';

import { financeRoutes, paymentRunStatuses } from '../contracts/index.ts';
import type { PaymentRequest, PaymentRunStatus, PaymentRunSummary } from '../contracts/index.ts';
import { cancelRequest, loadPayments, makeRun } from './loaders.ts';
import { PaymentsOverview } from './PaymentsOverview.tsx';
import { LEDGER_EXPORT_PATH, LEDGER_PATH, PAYEES_PATH, payeePath, runPath } from './paths.ts';
import { Said } from './Said.tsx';
import { useAction } from './useAction.ts';
import { useStepUp } from './useStepUp.tsx';
import { formatDate, plainAmount, pounds, sourceWords } from './words.ts';

export const runTones = {
  draft: 'neutral',
  submitted: 'warning',
  approved: 'info',
  released: 'info',
  paid: 'success',
  cancelled: 'neutral',
} as const satisfies Record<PaymentRunStatus, TagTone>;

const runColumns: readonly Column<PaymentRunSummary>[] = [
  {
    key: 'made',
    header: 'Made',
    rowHeader: true,
    cell: (run) => <Link to={runPath(run.id)}>{formatTime(run.createdAt)}</Link>,
  },
  {
    key: 'status',
    header: 'Status',
    cell: (run) => <Tag tone={runTones[run.status]}>{paymentRunStatuses[run.status]}</Tag>,
  },
  { key: 'count', header: 'Payments', align: 'end', cell: (run) => run.itemCount },
  {
    key: 'total',
    header: 'Total',
    align: 'end',
    cell: (run) => pounds(run.totalMinor, run.currency),
  },
  {
    key: 'paid',
    header: 'Paid on',
    cell: (run) => (run.paidOn === null ? 'Not yet' : formatDate(run.paidOn)),
  },
];

/** Makes a run of the waiting payments, all of them or those due by a date, and opens it. */
function MakeRun({ waiting }: { waiting: readonly PaymentRequest[] }) {
  const [dueBy, setDueBy] = useState<string | null>(null);
  const navigate = useNavigate();
  const form = useSubmit(['due-by'], async () => {
    const run = await makeRun(dueBy === null ? {} : { dueBy });
    navigate(runPath(run.id));
  });
  const ready = waiting.filter((request) => request.payable).length;
  return (
    <Panel title="Make a payment run">
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <p className="text-body text-muted">
          A run takes the waiting payments whose payees have bank details in use: {ready} of{' '}
          {waiting.length} now. Someone else then approves the run before its payment file can be
          released.
        </p>
        <DateInput
          legend="Take payments due on or before (optional)"
          hint="Leave this empty to take every waiting payment."
          id="due-by"
          value={dueBy ?? ''}
          error={form.errorFor('due-by')}
          onChange={setDueBy}
        />
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Make a payment run
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function Payments({
  loaded,
}: {
  loaded: { runs: PaymentRunSummary[]; requests: PaymentRequest[] };
}) {
  const [requests, setRequests] = useState(loaded.requests);
  const [tasksOn, setTasksOn] = useState<PaymentRequest | null>(null);
  const canPrepare = useCan('finance.payment_runs.prepare');
  const stepUp = useStepUp();
  const action = useAction(stepUp);

  const waitingColumns: readonly Column<PaymentRequest>[] = [
    {
      key: 'payee',
      header: 'Payee',
      rowHeader: true,
      sortable: true,
      cell: (request) => <Link to={payeePath(request.payeePartyId)}>{request.payeeName}</Link>,
    },
    { key: 'for', header: 'For', cell: (request) => sourceWords(request.source) },
    { key: 'due', header: 'Due', sortable: true, cell: (request) => formatDate(request.dueOn) },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      sortable: true,
      cell: (request) =>
        request.currency === request.base.currency ? (
          pounds(request.amountMinor, request.currency)
        ) : (
          <span className="block whitespace-nowrap">
            {pounds(request.amountMinor, request.currency)}
            <span className="block text-sm text-muted">
              {pounds(request.base.amountMinor, request.base.currency)}
            </span>
          </span>
        ),
    },
    {
      key: 'ready',
      header: 'Bank details',
      cell: (request) =>
        request.payable ? (
          <Tag tone="success">Ready to pay</Tag>
        ) : (
          <Tag tone="warning">None in use</Tag>
        ),
    },
    {
      key: 'tasks',
      header: 'Tasks',
      cell: (request) => (
        <Button
          variant="quiet"
          aria-pressed={tasksOn?.id === request.id}
          onClick={() => {
            setTasksOn((now) => (now?.id === request.id ? null : request));
          }}
        >
          Tasks<span className="sr-only"> on the payment to {request.payeeName}</span>
        </Button>
      ),
    },
    ...(canPrepare
      ? [
          {
            key: 'cancel',
            header: 'Cancel',
            cell: (request: PaymentRequest) => (
              <Button
                variant="quiet"
                onClick={() =>
                  void action.run(
                    () => cancelRequest(request.id),
                    (cancelled) => {
                      setRequests((all) => all.filter(({ id }) => id !== cancelled.id));
                      return `Payment of ${pounds(request.amountMinor, request.currency)} to ${request.payeeName} cancelled.`;
                    },
                  )
                }
              >
                Cancel{' '}
                <span className="sr-only">
                  the payment of {pounds(request.amountMinor, request.currency)} to{' '}
                  {request.payeeName}
                </span>
              </Button>
            ),
          },
        ]
      : []),
  ];

  const sources = [...new Set(requests.map((request) => request.source.kind))];
  const view = useListView({
    list: 'payments_waiting',
    noun: { one: 'payment', other: 'payments' },
    fileName: 'payments-waiting',
    rows: requests,
    search: { label: 'Payee', text: (request) => request.payeeName },
    filters: [
      {
        key: 'for',
        label: 'For',
        all: 'Anything',
        options: sources.map((kind) => ({ value: kind, label: sourceWords({ kind }) })),
        matches: (request, value) => request.source.kind === value,
      },
      {
        key: 'ready',
        label: 'Bank details',
        all: 'Ready or not',
        options: [
          { value: 'yes', label: 'Ready to pay' },
          { value: 'no', label: 'None in use' },
        ],
        matches: (request, value) => request.payable === (value === 'yes'),
      },
    ],
    sorts: {
      payee: (request) => request.payeeName,
      due: (request) => request.dueOn,
      // By what each is worth in the base currency, so amounts in different currencies compare.
      amount: (request) => request.base.amountMinor,
    },
    defaultSort: { key: 'due', direction: 'ascending' },
    csv: [
      { header: 'Payee', value: (request) => request.payeeName },
      { header: 'For', value: (request) => sourceWords(request.source) },
      { header: 'Due', value: (request) => request.dueOn },
      {
        header: 'Amount',
        value: (request) => plainAmount(request.amountMinor, request.currency),
      },
      { header: 'Currency', value: (request) => request.currency },
      {
        header: 'Amount in base currency',
        value: (request) => plainAmount(request.base.amountMinor, request.base.currency),
      },
      {
        header: 'Bank details',
        value: (request) => (request.payable ? 'Ready to pay' : 'None in use'),
      },
    ],
  });

  return (
    <>
      <Said action={action} />
      <PaymentsOverview requests={requests} runs={loaded.runs} />
      <Panel title="Waiting to be paid">
        {requests.length > 0 && view.toolbar}
        {requests.length === 0 ? (
          <EmptyState title="Nothing is waiting" headingLevel="h3">
            <p>
              Payments appear here when another tool asks for them, such as an instalment of a grant
              sent from its award.
            </p>
          </EmptyState>
        ) : (
          <DataTable
            caption="Payments waiting to be paid"
            captionHidden
            columns={waitingColumns}
            rows={view.rows}
            rowKey={(request) => request.id}
            sort={view.sort}
            onSortChange={view.onSortChange}
            empty={<p className="text-body text-muted">No payments match.</p>}
          />
        )}
        {view.pager}
      </Panel>
      {tasksOn !== null && (
        <RecordTasksPanel
          key={tasksOn.id}
          routes={{ list: financeRoutes.listPaymentTasks, add: financeRoutes.addPaymentTask }}
          params={{ requestId: tasksOn.id }}
          record="this payment"
          title={`Tasks on the payment of ${pounds(tasksOn.amountMinor, tasksOn.currency)} to ${tasksOn.payeeName}`}
        />
      )}
      {canPrepare && requests.length > 0 && <MakeRun waiting={requests} />}
      <Panel title="Payment runs">
        {loaded.runs.length === 0 ? (
          <p className="text-body text-muted">No payment runs yet.</p>
        ) : (
          <DataTable
            caption="Payment runs, newest first"
            captionHidden
            columns={runColumns}
            rows={loaded.runs}
            rowKey={(run) => run.id}
          />
        )}
      </Panel>
      {stepUp.dialog}
    </>
  );
}

/** Payments' first page: what is waiting to be paid, and the runs that pay it. */
export default function PaymentsPage() {
  const { state, retry } = useLoad(loadPayments);
  const canSeePayees = useCan('finance.payees.read');
  const canSeePayments = useCan('finance.payments.read');
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Payments"
        description="Pay what your other tools have asked for. One person makes a payment run, others approve it, and only then can its payment file be released for your bank."
        actions={
          <>
            {canSeePayments && (
              <>
                <Link to={LEDGER_PATH} className={buttonClassName('secondary')}>
                  Payments ledger
                </Link>
                <Link to={LEDGER_EXPORT_PATH} className={buttonClassName('secondary')}>
                  Export for your ledger
                </Link>
              </>
            )}
            {canSeePayees && (
              <Link to={PAYEES_PATH} className={buttonClassName('secondary')}>
                Payees and bank details
              </Link>
            )}
          </>
        }
      />
      {canSeePayments ? (
        <WhenLoaded state={state} label="Loading payments" retry={retry}>
          {(loaded) => <Payments loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <EmptyState title="You cannot see payments">
          <p>Ask an administrator if you need to see payments and payment runs.</p>
        </EmptyState>
      )}
    </div>
  );
}
