// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One payee's bank details, newest first. Details are entered by one member
// and approved by another, who records how they checked them with the payee;
// approved details wait out a cooling-off period before payments use them.
// Only the last four digits of an account number show here. The whole details
// come from the reveal route, on request, and each look is recorded.

import {
  Button,
  DataTable,
  ErrorSummary,
  FormField,
  formatTime,
  formText,
  Input,
  Link,
  Notice,
  PageHeader,
  Panel,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useParams,
  useSession,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, SummaryItem, TagTone } from '@pixel-scientists/ui';
import { useRef, useState } from 'react';

import {
  bankDetailsStatuses,
  closeReasons,
  copResults,
  verificationMethods,
} from '../contracts/index.ts';
import type {
  BankDetailsList,
  BankDetailsReveal,
  BankDetailsStatus,
  BankDetailsVersion,
  PaymentRequest,
} from '../contracts/index.ts';
import {
  approveDetails,
  loadBankDetails,
  loadLedger,
  proposeDetails,
  rejectDetails,
  revealDetails,
  stopDetails,
  withdrawDetails,
} from './loaders.ts';
import { EVER, PAYEES_PATH, PAYMENTS_PATH, payeeLedgerPath } from './paths.ts';
import { ChoiceForm, Said } from './Said.tsx';
import { useAction } from './useAction.ts';
import type { Action } from './useAction.ts';
import { useStepUp } from './useStepUp.tsx';
import type { StepUp } from './useStepUp.tsx';
import { ending, formatDate, pounds, sourceWords } from './words.ts';

const tones = {
  proposed: 'warning',
  cooling_off: 'info',
  active: 'success',
  replaced: 'neutral',
  rejected: 'neutral',
  withdrawn: 'neutral',
} as const satisfies Record<BankDetailsStatus, TagTone>;

interface Shared {
  /** Reads the payee's details again after a change, without leaving the page. */
  refresh: () => Promise<void>;
  action: Action;
  stepUp: StepUp;
}

const fields = ['accountName', 'sortCode', 'accountNumber', 'rollNumber'] as const;

/** Enters a new version of the payee's details, which then waits for someone else to approve it. */
function EnterDetails({ partyId, refresh, action, stepUp }: Shared & { partyId: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const form = useSubmit(fields, async (data) => {
    const saved = await stepUp.run(() =>
      proposeDetails(partyId, {
        accountName: formText(data, 'accountName'),
        sortCode: formText(data, 'sortCode'),
        accountNumber: formText(data, 'accountNumber'),
        rollNumber: formText(data, 'rollNumber'),
      }),
    );
    if (saved === null) return;
    formRef.current?.reset();
    await refresh();
    action.say(
      'Bank details saved. Someone else now checks them with the payee and approves them.',
    );
  });
  return (
    <Panel title="Enter new bank details">
      <form ref={formRef} noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <p className="text-body text-muted">
          Take the details from the payee, not from a message asking you to change them. You cannot
          approve details you entered, or approve a payment run that pays them.
        </p>
        <FormField
          id="accountName"
          label="Name on the account"
          error={form.errorFor('accountName')}
          className="max-w-md"
        >
          <Input name="accountName" autoComplete="off" maxLength={140} />
        </FormField>
        <FormField
          id="sortCode"
          label="Sort code"
          hint="6 digits, such as 12-34-56."
          error={form.errorFor('sortCode')}
          className="w-40"
        >
          <Input name="sortCode" inputMode="numeric" autoComplete="off" />
        </FormField>
        <FormField
          id="accountNumber"
          label="Account number"
          hint="8 digits."
          error={form.errorFor('accountNumber')}
          className="w-48"
        >
          <Input name="accountNumber" inputMode="numeric" autoComplete="off" />
        </FormField>
        <FormField
          id="rollNumber"
          label="Building society roll number (optional)"
          error={form.errorFor('rollNumber')}
          className="w-64"
        >
          <Input name="rollNumber" autoComplete="off" />
        </FormField>
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save bank details
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** The whole details, shown only after the member asks, and hidden again when they are done. */
function Reveal({ version, action }: { version: BankDetailsVersion; action: Action }) {
  const [shown, setShown] = useState<BankDetailsReveal | null>(null);
  if (shown === null) {
    return (
      <div>
        <Button
          variant="secondary"
          onClick={() =>
            void action.run(
              () => revealDetails(version.id),
              (details) => {
                setShown(details);
                return 'Full bank details shown. This look is recorded.';
              },
            )
          }
        >
          Show the full details{' '}
          <span className="sr-only">
            of the account {ending(version.accountLast4).toLowerCase()}
          </span>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-divider p-3.5">
      <SummaryList
        items={[
          { term: 'Name on the account', value: shown.accountName },
          { term: 'Sort code', value: shown.sortCode },
          { term: 'Account number', value: shown.accountNumber },
          ...(shown.rollNumber === '' ? [] : [{ term: 'Roll number', value: shown.rollNumber }]),
        ]}
      />
      <div>
        <Button
          variant="quiet"
          onClick={() => {
            setShown(null);
          }}
        >
          Hide the full details
        </Button>
      </div>
    </div>
  );
}

function Version({ version, refresh, action, stepUp }: Shared & { version: BankDetailsVersion }) {
  const { state } = useSession();
  const me = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  const canPropose = useCan('finance.bank_details.propose');
  const canApprove = useCan('finance.bank_details.approve');
  const canReveal = useCan('finance.bank_details.reveal');
  const { status } = version;

  const change = (send: () => Promise<unknown>, said: string) => async (): Promise<void> => {
    if ((await stepUp.run(send)) === null) return;
    await refresh();
    action.say(said);
  };

  const facts: SummaryItem[] = [
    { term: 'Entered', value: formatTime(version.proposedAt) },
    ...(version.approvedAt === null
      ? []
      : [{ term: 'Approved', value: formatTime(version.approvedAt) }]),
    ...(status === 'cooling_off' && version.activeFrom !== null
      ? [{ term: 'Payments can use them from', value: formatTime(version.activeFrom) }]
      : []),
    { term: 'Name check with the bank', value: copResults[version.copResult] },
    {
      term: 'Checked with the payee',
      value:
        version.verifiedBy.length === 0
          ? 'Not yet'
          : `By ${String(version.verifiedBy.length)} ${version.verifiedBy.length === 1 ? 'person' : 'people'}`,
    },
    ...(version.approval === null || status !== 'proposed'
      ? []
      : [
          {
            term: 'Approvals',
            value: `${String(version.approval.approvals)} of ${String(version.approval.requiredApprovals)}`,
          },
        ]),
    ...(version.closeReason === null
      ? []
      : [{ term: 'Why they are not used', value: closeReasons[version.closeReason] }]),
  ];

  return (
    <Panel
      title={
        version.accountLast4 === null
          ? 'Deleted details'
          : `Account ${ending(version.accountLast4).toLowerCase()}`
      }
      headingLevel="h3"
      actions={<Tag tone={tones[status]}>{bankDetailsStatuses[status]}</Tag>}
    >
      <div className="flex flex-col gap-4">
        {version.sameDetailsElsewhere && status !== 'rejected' && status !== 'withdrawn' && (
          <Notice tone="warning" title="Another payee has used this account">
            The same sort code and account number is, or was, on record for a different payee. That
            can be innocent, and it can be a sign of fraud. Find out which before these details are
            used.
          </Notice>
        )}
        <SummaryList items={facts} />
        {canReveal && version.accountLast4 !== null && <Reveal version={version} action={action} />}
        {status === 'proposed' && canApprove && version.approval?.canDecide === true && (
          <>
            <ChoiceForm
              label="How did you check these details with the payee?"
              hint="Use contact details you already held, never ones that came with the request to change."
              options={verificationMethods}
              required="Choose how you checked these details with the payee."
              submit="Approve these details"
              variant="primary"
              act={(method) =>
                change(
                  () => approveDetails(version.id, method),
                  'Bank details approved. Payments can use them once the waiting period is over.',
                )()
              }
            />
            <ChoiceForm
              label="Or reject them, with a reason"
              options={closeReasons}
              required="Choose why you are rejecting these details."
              submit="Reject these details"
              act={(reason) =>
                change(() => rejectDetails(version.id, reason), 'Bank details rejected.')()
              }
            />
          </>
        )}
        {status === 'proposed' && canApprove && version.approval?.canDecide !== true && (
          <p className="text-body text-muted">
            These details are waiting for another approver: you entered them, or you have already
            approved them.
          </p>
        )}
        {status === 'proposed' && canPropose && version.proposedBy === me && (
          <ChoiceForm
            label="Withdraw these details, with a reason"
            options={closeReasons}
            required="Choose why you are withdrawing these details."
            submit="Withdraw these details"
            act={(reason) =>
              change(() => withdrawDetails(version.id, reason), 'Bank details withdrawn.')()
            }
          />
        )}
        {(status === 'cooling_off' || status === 'active') && canApprove && (
          <ChoiceForm
            label="Stop these details being used, with a reason"
            hint="Payments to this payee then wait until new details are approved."
            options={closeReasons}
            required="Choose why these details should not be used."
            submit="Stop using these details"
            act={(reason) =>
              change(
                () => stopDetails(version.id, reason),
                'These bank details will not be used for payments.',
              )()
            }
          />
        )}
      </div>
    </Panel>
  );
}

const lastPaid = (payments: readonly PaymentRequest[]) => {
  const paidOn = payments[0]?.paidOn;
  return paidOn === undefined || paidOn === null ? 'Not yet' : formatDate(paidOn);
};

const loadPaidTo = (partyId: string) => loadLedger({ payee: partyId, from: EVER });

const paidColumns: readonly Column<PaymentRequest>[] = [
  {
    key: 'paid',
    header: 'Paid on',
    rowHeader: true,
    cell: (payment) => (payment.paidOn === null ? '' : formatDate(payment.paidOn)),
  },
  { key: 'for', header: 'For', cell: (payment) => sourceWords(payment.source) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (payment) => pounds(payment.amountMinor),
  },
];

/** What this payee has been paid, all time, with the latest payments. */
function PaidHistory({ partyId, name }: { partyId: string; name: string }) {
  const { state, retry } = useLoad(loadPaidTo, partyId);
  return (
    <Panel
      title="Payments made"
      actions={<Link to={payeeLedgerPath(partyId)}>Every payment to {name}</Link>}
    >
      <WhenLoaded state={state} label="Loading the payments made" retry={retry}>
        {(ledger) =>
          ledger.totals.payments === 0 ? (
            <p className="text-body text-muted">Nothing has been paid to this payee yet.</p>
          ) : (
            <>
              <Stats
                label="Paid to this payee"
                items={[
                  { label: 'Payments', value: String(ledger.totals.payments) },
                  { label: 'Paid in all', value: pounds(ledger.totals.paidMinor) },
                  {
                    label: 'Last paid',
                    value: lastPaid(ledger.payments),
                  },
                ]}
              />
              <DataTable
                caption="The latest payments to this payee"
                columns={paidColumns}
                rows={ledger.payments.slice(0, 5)}
                rowKey={(payment) => payment.id}
              />
            </>
          )
        }
      </WhenLoaded>
    </Panel>
  );
}

function Details({ loaded }: { loaded: BankDetailsList }) {
  const [list, setList] = useState(loaded);
  const canPropose = useCan('finance.bank_details.propose');
  const canSeePayments = useCan('finance.payments.read');
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const refresh = async () => {
    setList(await loadBankDetails(list.payeePartyId));
  };
  const shared = { refresh, action, stepUp };
  return (
    <>
      <PageHeader
        title={list.payeeName}
        description="This payee's bank details, newest first. Only the last four digits of an account number are shown."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Payees', to: PAYEES_PATH },
          { label: list.payeeName },
        ]}
      />
      <Said action={action} />
      <section aria-labelledby="payee-details" className="flex flex-col gap-4">
        <h2 id="payee-details" className="text-heading font-semibold text-ink">
          Bank details
        </h2>
        {list.versions.length === 0 ? (
          <p className="text-body text-muted">
            No bank details yet. This payee cannot be paid until details are entered and approved.
          </p>
        ) : (
          list.versions.map((version) => <Version key={version.id} version={version} {...shared} />)
        )}
      </section>
      {canPropose && <EnterDetails partyId={list.payeePartyId} {...shared} />}
      {canSeePayments && <PaidHistory partyId={list.payeePartyId} name={list.payeeName} />}
      {stepUp.dialog}
    </>
  );
}

export default function PayeePage() {
  const { partyId = '' } = useParams();
  const { state, retry } = useLoad(loadBankDetails, partyId);
  return (
    <div className="flex flex-col gap-stack">
      <WhenLoaded state={state} label="Loading bank details" retry={retry}>
        {(list) => <Details key={list.payeePartyId} loaded={list} />}
      </WhenLoaded>
    </div>
  );
}
