// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One payment run: what it pays, where it stands and the next step for the
// member reading, by what they may do. The person who made a run sends it for
// approval; others approve or reject it; the payment file is made at each
// release and saved by the browser, and the run is closed by recording the
// day the bank paid.

import {
  Button,
  buttonClassName,
  DataTable,
  DateInput,
  Dialog,
  ErrorSummary,
  formatTime,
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
import type { Column, SummaryItem } from '@pixel-scientists/ui';
import { useState } from 'react';

import { paymentRunStatuses } from '../contracts/index.ts';
import type { PaymentRun, PaymentRunItem } from '../contracts/index.ts';
import { saveText } from './download.ts';
import { RunHistory } from './History.tsx';
import {
  approveRun,
  cancelRun,
  loadRun,
  markRunPaid,
  rejectRun,
  releaseRun,
  submitRun,
} from './loaders.ts';
import { PAYMENTS_PATH, payeePath, remittancePath } from './paths.ts';
import { runTones } from './PaymentsPage.tsx';
import { ChoiceForm, Said } from './Said.tsx';
import { useAction } from './useAction.ts';
import type { Action } from './useAction.ts';
import { useStepUp } from './useStepUp.tsx';
import type { StepUp } from './useStepUp.tsx';
import {
  ending,
  formatDate,
  paymentsCount,
  pounds,
  releaseProblemWords,
  runRejections,
  sourceWords,
  today,
} from './words.ts';

const itemColumnsIn = (currency: string): readonly Column<PaymentRunItem>[] => [
  {
    key: 'payee',
    header: 'Payee',
    rowHeader: true,
    cell: (item) => (
      <span className="flex flex-wrap items-center gap-2">
        <Link to={payeePath(item.payeePartyId)}>{item.payeeName}</Link>
        {item.newAccount && <Tag tone="warning">First payment to this account</Tag>}
      </span>
    ),
  },
  { key: 'account', header: 'Account', cell: (item) => ending(item.accountLast4) },
  { key: 'for', header: 'For', cell: (item) => sourceWords(item.source) },
  { key: 'due', header: 'Due', cell: (item) => formatDate(item.dueOn) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (item) => pounds(item.amountMinor, currency),
  },
];

interface StepProps {
  run: PaymentRun;
  setRun: (run: PaymentRun) => void;
  action: Action;
  stepUp: StepUp;
}

/** Records the day the bank paid, which closes the run and marks each payment paid. */
function RecordPaid({ run, setRun, action, stepUp }: StepProps) {
  const [paidOn, setPaidOn] = useState<string | null>(today());
  const form = useSubmit(['paidOn'], async () => {
    const paid = await stepUp.run(() => markRunPaid(run.id, paidOn ?? ''));
    if (paid === null) return;
    setRun(paid);
    action.say('Payment run recorded as paid.');
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <DateInput
        legend="When did the bank make the payments?"
        hint="Record this once your bank shows the payments as made."
        id="paidOn"
        value={paidOn ?? ''}
        error={form.errorFor('paidOn')}
        onChange={setPaidOn}
      />
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Record as paid
        </Button>
      </div>
    </form>
  );
}

/** What the member reading can do with the run as it stands, or why there is nothing for them to do. */
function NextStep({ run, setRun, action, stepUp }: StepProps) {
  const { state } = useSession();
  const me = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  const canPrepare = useCan('finance.payment_runs.prepare');
  const canApprove = useCan('finance.payment_runs.approve');
  const canRelease = useCan('finance.payment_runs.release');
  const [asking, setAsking] = useState(false);

  const release = () =>
    action.run(
      async () => {
        const file = await releaseRun(run.id);
        saveText(file.fileName, file.csv, 'text/csv');
        setRun(await loadRun(run.id));
        return file;
      },
      (file) => `Payment file ${file.fileName} saved. Upload it to your bank.`,
    );

  const cancelNow = () =>
    action.run(
      () => cancelRun(run.id),
      (cancelled) => {
        setRun(cancelled);
        return 'Payment run cancelled. Its payments are waiting again.';
      },
    );
  // Once the file is saved it may be with the bank, where cancelling here stops nothing: the
  // payments would wait again and the next run would pay them a second time. So ask first.
  const cancel = canPrepare && run.status !== 'paid' && run.status !== 'cancelled' && (
    <div>
      <Button
        variant="quiet"
        onClick={() => {
          if (run.status === 'released') setAsking(true);
          else void cancelNow();
        }}
      >
        Cancel this run
      </Button>
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title="Cancel a run whose payment file is saved?"
        description="Cancelling here does not stop your bank. If the payment file has been uploaded, the bank still pays it, and these payments would wait again and could be paid twice. Cancel only if the file was never uploaded, or your bank has confirmed it stopped the payments."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setAsking(false);
              }}
            >
              Keep the run
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setAsking(false);
                void cancelNow();
              }}
            >
              Cancel the run
            </Button>
          </>
        }
      />
    </div>
  );

  if (run.status === 'draft') {
    return (
      <>
        {canPrepare && run.createdBy === me ? (
          <div>
            <Button
              variant="primary"
              onClick={() =>
                void action.run(
                  () => submitRun(run.id),
                  (sent) => {
                    setRun(sent);
                    return 'Payment run sent for approval.';
                  },
                )
              }
            >
              Send for approval
            </Button>
          </div>
        ) : (
          <p className="text-body text-muted">
            The person who made this run sends it for approval.
          </p>
        )}
        {cancel}
      </>
    );
  }

  if (run.status === 'submitted') {
    const mine = canApprove && run.approval?.canDecide === true;
    return (
      <>
        {mine ? (
          <>
            <p className="text-body text-ink">
              Check each payee, account and amount against what you expect to pay before you
              approve.
            </p>
            <div>
              <Button
                variant="primary"
                onClick={() =>
                  void action.run(
                    () => approveRun(run.id),
                    (approved) => {
                      setRun(approved);
                      return approved.status === 'approved'
                        ? 'Payment run approved. Its payment file can now be released.'
                        : 'Your approval is recorded. The run needs another approver.';
                    },
                  )
                }
              >
                Approve this run
              </Button>
            </div>
            <ChoiceForm
              label="Or reject it, with a reason"
              hint="Rejecting cancels the run and its payments wait again."
              options={runRejections}
              required="Choose why you are rejecting this run."
              submit="Reject this run"
              act={async (reason) => {
                const rejected = await stepUp.run(() => rejectRun(run.id, reason));
                if (rejected === null) return;
                setRun(rejected);
                action.say('Payment run rejected. Its payments are waiting again.');
              }}
            />
          </>
        ) : (
          <p className="text-body text-muted">
            {canApprove
              ? 'This run is waiting for another approver: you made it, or you have already approved it.'
              : 'This run is waiting for its approvers.'}
          </p>
        )}
        {cancel}
      </>
    );
  }

  if (run.status === 'approved' || run.status === 'released') {
    const again = run.status === 'released';
    return (
      <>
        {run.releaseProblem !== null ? null : canRelease ? (
          <>
            <p className="text-body text-ink">
              {again
                ? 'Save the payment file again if you need to. Each release is recorded.'
                : 'Releasing makes the payment file and saves it to your computer, ready to upload to your bank. The file holds full bank details, so keep it only as long as you need it.'}
            </p>
            <div>
              <Button variant={again ? 'secondary' : 'primary'} onClick={() => void release()}>
                {again ? 'Save the payment file again' : 'Release the payment file'}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-body text-muted">
            This run is waiting for someone who can release payment files.
          </p>
        )}
        {again && canRelease && (
          <RecordPaid run={run} setRun={setRun} action={action} stepUp={stepUp} />
        )}
        {cancel}
      </>
    );
  }

  if (run.status === 'paid') {
    return (
      <>
        <p className="text-body text-muted">
          This run is paid. Send each payee their remittance advice, so they can match the money to
          their grant.
        </p>
        <div>
          <Link to={remittancePath(run.id)} className={buttonClassName('secondary')}>
            Remittance advice
          </Link>
        </div>
      </>
    );
  }
  return (
    <p className="text-body text-muted">
      This run was cancelled. Its payments went back to waiting.
    </p>
  );
}

/** "Ann", "Ann and Bea", "Ann, Bea and Cal". */
const listOf = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;

function Run({ loaded }: { loaded: PaymentRun }) {
  const [run, setRun] = useState(loaded);
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const newAccounts = run.items.filter((item) => item.newAccount).length;
  const open = run.status !== 'paid' && run.status !== 'cancelled';

  const { people } = run;
  const by = (name: string | null) => (name === null ? '' : ` by ${name}`);
  const facts: SummaryItem[] = [
    { term: 'Made', value: `${formatTime(run.createdAt)}${by(people.madeBy)}` },
    ...(people.approvedBy.length === 0
      ? []
      : [{ term: 'Approved by', value: listOf(people.approvedBy) }]),
    ...(run.releasedAt === null
      ? []
      : [
          {
            term: 'Payment file released',
            value: `${formatTime(run.releasedAt)}${by(people.releasedBy)}${run.releaseCount > 1 ? ` (${String(run.releaseCount)} times in all)` : ''}`,
          },
        ]),
    ...(run.fileSha256 === null
      ? []
      : [
          {
            term: 'File fingerprint (SHA-256)',
            value: <code className="font-mono text-sm break-all">{run.fileSha256}</code>,
          },
        ]),
    ...(run.paidOn === null
      ? []
      : [
          {
            term: 'Paid on',
            value: `${formatDate(run.paidOn)}${people.paidBy === null ? '' : `, recorded by ${people.paidBy}`}`,
          },
        ]),
  ];

  return (
    <>
      <PageHeader
        title="Payment run"
        eyebrow={<Tag tone={runTones[run.status]}>{paymentRunStatuses[run.status]}</Tag>}
        breadcrumbs={[{ label: 'Payments', to: PAYMENTS_PATH }, { label: 'Payment run' }]}
      />
      <Stats
        label="Run summary"
        items={[
          { label: 'Payments', value: run.itemCount },
          { label: 'Total', value: pounds(run.totalMinor, run.currency) },
          ...(run.approval === null
            ? []
            : [
                {
                  label: 'Approvals',
                  value: `${String(run.approval.approvals)} of ${String(run.approval.requiredApprovals)}`,
                },
              ]),
        ]}
      />
      <Said action={action} />
      {open && run.releaseProblem !== null && run.status !== 'draft' && (
        <Notice
          tone={run.releaseProblem === 'approval_needed' ? 'info' : 'warning'}
          title={
            run.releaseProblem === 'approval_needed'
              ? 'Not yet approved'
              : 'This run cannot be released'
          }
        >
          {releaseProblemWords[run.releaseProblem]}
        </Notice>
      )}
      {open && newAccounts > 0 && (
        <Notice tone="warning" title="Bank details not paid before">
          {paymentsCount(newAccounts)} in this run {newAccounts === 1 ? 'goes' : 'go'} to bank
          details that have never been paid. Check them with extra care.
        </Notice>
      )}
      <Panel title="What happens next">
        <div className="flex flex-col gap-4">
          <NextStep run={run} setRun={setRun} action={action} stepUp={stepUp} />
        </div>
      </Panel>
      <Panel title="Payments in this run">
        <DataTable
          caption="What this run pays"
          captionHidden
          columns={itemColumnsIn(run.currency)}
          rows={run.items}
          rowKey={(item) => item.requestId}
        />
      </Panel>
      <Panel title="Record">
        <SummaryList items={facts} />
      </Panel>
      <RunHistory runId={run.id} />
      {stepUp.dialog}
    </>
  );
}

export default function RunPage() {
  const { runId = '' } = useParams();
  const { state, retry } = useLoad(loadRun, runId);
  return (
    <div className="flex flex-col gap-stack">
      <WhenLoaded state={state} label="Loading the payment run" retry={retry}>
        {(run) => <Run key={run.id} loaded={run} />}
      </WhenLoaded>
    </div>
  );
}
