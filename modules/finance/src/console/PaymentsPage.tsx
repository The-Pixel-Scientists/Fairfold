// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  Button,
  CheckboxGroup,
  DataTable,
  DateInput,
  Dialog,
  Disclosure,
  EmptyState,
  ErrorSummary,
  FormField,
  Link,
  Notice,
  PageHeader,
  RecordTasksPanel,
  Panel,
  Select,
  Tag,
  useCan,
  useListView,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { formatTime } from '@pixel-scientists/ui';
import { ProblemError } from '@pixel-scientists/domain/api';
import { useEffect, useRef, useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  financeRoutes,
  MAX_RUN_ITEMS,
  paymentRunGroups,
  paymentRunStatuses,
  returnReasons,
} from '../contracts/index.ts';
import type {
  AccountsOverview,
  OwedOverview,
  PaymentRequest,
  PaymentRequestTotals,
  PaymentRunGroup,
  PaymentRunList,
  PaymentRunStatus,
  PaymentRunSummary,
} from '../contracts/index.ts';
import { cancelRequest, loadPayments, loadRuns, loadWaiting, makeRun } from './loaders.ts';
import { PaymentsOverview } from './PaymentsOverview.tsx';
import { keepLeftOut } from './left-out.ts';
import { PayeeLink } from './owed-parts.tsx';
import { runPath } from './paths.ts';
import { Said } from './Said.tsx';
import { useAction } from './useAction.ts';
import { useStepUp } from './useStepUp.tsx';
import {
  formatDate,
  nameCell,
  plainAmount,
  pounds,
  readiness,
  readinessOf,
  sourceWords,
} from './words.ts';
import { PaymentsSections } from './PaymentsSections.tsx';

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
    // A cancelled run is never paid, so "Not yet" would promise a payment that is not coming.
    cell: (run) =>
      run.paidOn !== null
        ? formatDate(run.paidOn)
        : run.status === 'cancelled'
          ? 'Not paid'
          : 'Not yet',
  },
];

const LEAVE_OUT = 'leave-out';
const NOTHING_LEFT = 'Leave at least one payment in the run.';

/**
 * Makes a run of the waiting payments, all of them or those due by a date, and
 * opens it. Any of them can be left out to wait for another run (#731).
 */
function MakeRun({
  waiting,
  totals,
}: {
  waiting: readonly PaymentRequest[];
  /** Every payment waiting, counted by the server, where `waiting` is only the ones due soonest. */
  totals: PaymentRequestTotals | null;
}) {
  const [dueBy, setDueBy] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState<readonly string[]>([]);
  const [nothingLeft, setNothingLeft] = useState(0);
  const navigate = useNavigate();
  // What a run made now would take, soonest first as the run takes them. Where the list is
  // cut short it is not all of them, so a payment is left out of the draft run instead.
  // A run pays one currency (#144), so with several to pay the member says which (#1141).
  const payable = waiting
    .filter((request) => request.payable)
    .toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.id.localeCompare(b.id));
  const currencies = [...new Set(payable.map((request) => request.currency))];
  const [chosen, setChosen] = useState<string | null>(null);
  const currency = currencies.find((each) => each === chosen) ?? currencies[0];
  const day = dueBy !== null && /^\d{4}-\d{2}-\d{2}$/.test(dueBy) ? dueBy : null;
  const taken =
    totals === null
      ? payable.filter(
          (request) => request.currency === currency && (day === null || request.dueOn <= day),
        )
      : [];
  const out = new Set(leftOut);
  const kept = taken.filter(({ id }) => !out.has(id));
  const everyOneOut = taken.length > 0 && kept.length === 0;
  const form = useSubmit(['due-by'], async () => {
    const run = await makeRun({
      ...(kept.length < taken.length
        ? { requestIds: kept.slice(0, MAX_RUN_ITEMS).map(({ id }) => id) }
        : dueBy === null
          ? {}
          : { dueBy }),
      ...(currencies.length > 1 && currency !== undefined ? { currency } : {}),
    });
    keepLeftOut(run, waiting);
    navigate(runPath(run.id));
  });
  // Counted from the list where it is whole, and by the server where it is cut short.
  const all = totals?.payments ?? waiting.length;
  const ready =
    totals === null
      ? waiting.filter((request) => request.payable).length
      : totals.payments - totals.notPayable.payments;
  // The figures at the top count a payment that would go back to the details it came back from
  // apart from the ready ones, so the sum is said here: "4 of 4" beside "3 ready to pay" read as a mistake.
  const again =
    totals?.sameDetails ?? waiting.filter((request) => readinessOf(request) === 'same').length;
  return (
    <Panel title="Make a payment run">
      <form
        noValidate
        onSubmit={(event) => {
          if (everyOneOut) {
            event.preventDefault();
            setNothingLeft((count) => count + 1);
            return;
          }
          setNothingLeft(0);
          form.onSubmit(event);
        }}
        className="flex flex-col gap-4"
      >
        <ErrorSummary
          key={`${String(form.attempt)}-${String(nothingLeft)}`}
          errors={nothingLeft > 0 ? [{ fieldId: LEAVE_OUT, message: NOTHING_LEFT }] : form.errors}
        />
        <p className="text-body text-muted">
          A run takes the waiting payments whose payees have bank details in use:{' '}
          {formatNumber(ready)} of {formatNumber(all)} now.
          {again > 0 &&
            ` That is ${String(ready - again)} ready to pay and ${String(again)} that would go to the same details ${again === 1 ? 'it' : 'they'} came back from.`}{' '}
          {currencies.length > 1 &&
            totals === null &&
            `A run pays one currency, and these are in ${String(currencies.length)}: ${currencies
              .map(
                (each) =>
                  `${formatNumber(payable.filter((request) => request.currency === each).length)} in ${each}`,
              )
              .join(', ')}. Make a run for each. `}
          Someone else then approves the run before its payment file can be released.
          {ready > MAX_RUN_ITEMS &&
            ` One run holds ${formatNumber(MAX_RUN_ITEMS)} payments, those due soonest first; make another for the rest.`}
        </p>
        {currencies.length > 1 && (
          <FormField id="currency" label="Currency to pay" className="w-48">
            <Select
              value={currency}
              onChange={(event) => {
                setChosen(event.currentTarget.value);
              }}
            >
              {currencies.map((each) => (
                <option key={each} value={each}>
                  {each}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <DateInput
          legend="Take payments due on or before (optional)"
          hint="Leave this empty to take every waiting payment."
          id="due-by"
          value={dueBy ?? ''}
          error={form.errorFor('due-by')}
          onChange={setDueBy}
        />
        {taken.length > 1 && (
          <Disclosure label="Leave payments out of this run">
            <CheckboxGroup
              legend="Payments to leave out"
              hint="A payment you tick stays waiting for another run. You can also leave one out of the run once it is made, until it is sent for approval."
              name={LEAVE_OUT}
              id={LEAVE_OUT}
              values={taken.filter(({ id }) => out.has(id)).map(({ id }) => id)}
              onValuesChange={setLeftOut}
              error={nothingLeft > 0 && everyOneOut ? NOTHING_LEFT : undefined}
              options={taken.map((request) => ({
                value: request.id,
                label: `${request.payeeName}, ${pounds(request.amountMinor, request.currency)}, due ${formatDate(request.dueOn)}`,
              }))}
            />
          </Disclosure>
        )}
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Make a payment run
          </Button>
        </div>
      </form>
    </Panel>
  );
}

const runsCount = (count: number): string =>
  `${formatNumber(count)} ${count === 1 ? 'run' : 'runs'}`;

/** Every payment run, newest first, a page at a time, filtered by where it stands (#276). */
function RunsPanel({ first }: { first: PaymentRunList }) {
  const [group, setGroup] = useState<PaymentRunGroup | ''>('');
  const [list, setList] = useState(first);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function read(next: PaymentRunGroup | '', cursor?: string) {
    setPending(true);
    try {
      const page = await loadRuns({
        ...(next === '' ? {} : { status: next }),
        ...(cursor === undefined ? {} : { cursor }),
      });
      setList((shown) =>
        cursor === undefined ? page : { ...page, runs: [...shown.runs, ...page.runs] },
      );
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof ProblemError ? error.detail : 'Something went wrong. Try again.');
    } finally {
      setPending(false);
    }
  }

  if (first.totals.runs === 0) {
    return (
      <Panel title="Payment runs">
        <p className="text-body text-muted">No payment runs yet.</p>
      </Panel>
    );
  }
  return (
    <Panel title="Payment runs">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <FormField id="runs-status" label="Show" className="w-64">
          <Select
            value={group}
            onChange={(event) => {
              const value = event.currentTarget.value as PaymentRunGroup | '';
              setGroup(value);
              void read(value);
            }}
          >
            <option value="">Every run</option>
            {Object.entries(paymentRunGroups).map(([key, words]) => (
              <option key={key} value={key}>
                {words}
              </option>
            ))}
          </Select>
        </FormField>
        <p className="text-body text-muted" aria-live="polite">
          {list.runs.length < list.totals.runs
            ? `The newest ${formatNumber(list.runs.length)} of ${runsCount(list.totals.runs)}`
            : runsCount(list.totals.runs)}
        </p>
      </div>
      {problem !== null && (
        <p role="alert" className="mb-4 text-body text-danger">
          {problem}
        </p>
      )}
      <DataTable
        caption="Payment runs, newest first"
        captionHidden
        columns={runColumns}
        rows={list.runs}
        rowKey={(run) => run.id}
        empty={<p className="text-body text-muted">No runs match.</p>}
      />
      {list.nextCursor !== null && (
        <div className="mt-4">
          <Button
            aria-disabled={pending || undefined}
            onClick={() => {
              if (!pending && list.nextCursor !== null) void read(group, list.nextCursor);
            }}
          >
            Show more runs
          </Button>
        </div>
      )}
    </Panel>
  );
}

function Payments({
  loaded,
}: {
  loaded: {
    runs: PaymentRunList;
    open: PaymentRunSummary[];
    paid: PaymentRunList['totals'];
    requests: PaymentRequest[];
    /** Every payment waiting, counted by the server, where the list is cut short. */
    totals: PaymentRequestTotals | null;
    owed: OwedOverview | null;
    accounts: AccountsOverview | null;
  };
}) {
  const [waiting, setWaiting] = useState({ requests: loaded.requests, totals: loaded.totals });
  const { requests, totals } = waiting;
  const [tasksOn, setTasksOn] = useState<PaymentRequest | null>(null);
  // The tasks open under the whole list, out of sight in a long one and many Tab stops away.
  // So focus goes to their heading, which also brings them into view and has them read out.
  const tasksPanel = useRef<HTMLDivElement>(null);
  const tasksId = tasksOn?.id ?? null;
  useEffect(() => {
    if (tasksId === null) return;
    const heading = tasksPanel.current?.querySelector('h2');
    if (heading === null || heading === undefined) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [tasksId]);
  // A cancelled payment is not paid unless the tool that asked for it asks again, so ask first.
  const [cancelling, setCancelling] = useState<PaymentRequest | null>(null);
  const canPrepare = useCan('finance.payment_runs.prepare');
  const stepUp = useStepUp();
  const action = useAction(stepUp);

  const waitingColumns: readonly Column<PaymentRequest>[] = [
    {
      key: 'payee',
      header: 'Payee',
      rowHeader: true,
      sortable: true,
      cell: (request) => (
        <>
          <span className={nameCell}>
            <PayeeLink partyId={request.payeePartyId}>{request.payeeName}</PayeeLink>
          </span>
          {request.offerWithdrawn && <Tag tone="danger">Offer withdrawn</Tag>}
          {request.paysAgain !== null && (
            <span className="block max-w-72 text-sm whitespace-normal text-muted">
              Came back on {formatDate(request.paysAgain.cameBackOn)}:{' '}
              {returnReasons[request.paysAgain.reason].toLowerCase()}
            </span>
          )}
        </>
      ),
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
      cell: (request) => {
        const standing = readinessOf(request);
        return <Tag tone={standing === 'ready' ? 'success' : 'warning'}>{readiness[standing]}</Tag>;
      },
    },
    {
      key: 'tasks',
      header: 'Tasks',
      cell: (request) => (
        <Button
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
                variant="dangerOutline"
                onClick={() => {
                  setCancelling(request);
                }}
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
        options: Object.entries(readiness).map(([value, label]) => ({ value, label })),
        matches: (request, value) => readinessOf(request) === value,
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
        value: (request) => readiness[readinessOf(request)],
      },
    ],
  });

  return (
    <>
      <Said action={action} />
      <PaymentsOverview
        requests={requests}
        totals={totals}
        runs={loaded.open}
        paid={loaded.paid}
        owed={loaded.owed}
        accounts={loaded.accounts}
      />
      {totals !== null && (
        <Notice tone="warning" title="Only the payments due soonest are listed">
          {formatNumber(totals.payments)} payments are waiting. The figures above count every one;
          the list below and its download hold the {formatNumber(requests.length)} due soonest. The
          rest appear here as these go into payment runs.
        </Notice>
      )}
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
        <div ref={tasksPanel}>
          <RecordTasksPanel
            key={tasksOn.id}
            routes={{ list: financeRoutes.listPaymentTasks, add: financeRoutes.addPaymentTask }}
            params={{ requestId: tasksOn.id }}
            record="this payment"
            title={`Tasks on the payment of ${pounds(tasksOn.amountMinor, tasksOn.currency)} to ${tasksOn.payeeName}`}
          />
        </div>
      )}
      {canPrepare && requests.length > 0 && <MakeRun waiting={requests} totals={totals} />}
      <RunsPanel first={loaded.runs} />
      <Dialog
        open={cancelling !== null}
        onOpenChange={(open) => {
          if (!open) setCancelling(null);
        }}
        title={
          cancelling === null
            ? 'Cancel this payment?'
            : `Cancel the payment of ${pounds(cancelling.amountMinor, cancelling.currency)} to ${cancelling.payeeName}?`
        }
        description="It leaves the waiting list and will not go into a payment run. To pay it after all, the tool that asked for it has to ask again."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setCancelling(null);
              }}
            >
              Keep the payment
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const request = cancelling;
                setCancelling(null);
                if (request === null) return;
                void action.run(
                  () => cancelRequest(request.id),
                  (cancelled) => {
                    setWaiting((now) => ({
                      ...now,
                      requests: now.requests.filter(({ id }) => id !== cancelled.id),
                    }));
                    // The next payment due moves up into a list cut short, and its figures change.
                    if (totals !== null) void loadWaiting().then(setWaiting, () => undefined);
                    return `Payment of ${pounds(request.amountMinor, request.currency)} to ${request.payeeName} cancelled.`;
                  },
                );
              }}
            >
              Cancel the payment
            </Button>
          </>
        }
      />
      {stepUp.dialog}
    </>
  );
}

/** Payments' first page: what is waiting to be paid, and the runs that pay it. */
export default function PaymentsPage() {
  const { state, retry } = useLoad(loadPayments, useTenantToday());
  const canSeePayments = useCan('finance.payments.read');
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Payments"
        description="Pay what your other tools have asked for. One person makes a payment run, others approve it, and only then can its payment file be released for your bank."
      >
        <PaymentsSections />
      </PageHeader>
      {canSeePayments ? (
        <WhenLoaded state={state} label="Loading payments" retry={retry}>
          {(loaded) => <Payments loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <EmptyState title="You cannot see payments">
          <AccessAdvice>
            Ask an administrator if you need to see payments and payment runs.
          </AccessAdvice>
        </EmptyState>
      )}
    </div>
  );
}
