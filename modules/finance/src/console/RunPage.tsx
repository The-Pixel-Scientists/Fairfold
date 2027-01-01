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
  FormField,
  formatTime,
  Input,
  Link,
  Notice,
  PageHeader,
  Panel,
  Select,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useParams,
  useRecordTitle,
  useSession,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column, SummaryItem } from '@pixel-scientists/ui';
import { ProblemError } from '@pixel-scientists/domain/api';
import { useState } from 'react';

import { financeMessages, paymentRunStatuses, returnReasons } from '../contracts/index.ts';
import type { PaymentRun, PaymentRunItem, ReturnReason } from '../contracts/index.ts';
import { saveText } from './download.ts';
import { RunHistory } from './History.tsx';
import {
  approveRun,
  cancelRun,
  leaveOutOfRun,
  loadRun,
  markRunPaid,
  rejectRun,
  releaseRun,
  returnRequest,
  submitRun,
  undoReturn,
} from './loaders.ts';
import { leftOutOf } from './left-out.ts';
import { PayeeLink } from './owed-parts.tsx';
import { PAYMENTS_PATH, remittancePath, runPath } from './paths.ts';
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
} from './words.ts';

/** What to do about a payment recorded as come back. */
interface Returns {
  /** Whether the member may record returns: those who record runs paid. */
  canReturn: boolean;
  undo: (item: PaymentRunItem) => void;
}

/**
 * Where a payment of a paid run stands: paid, or sent back by the bank
 * (#285). Saying one came back is an action of the whole table, so a paid
 * row says only that it is paid (#420).
 */
function PaidState({ item, returns }: { item: PaymentRunItem; returns: Returns }) {
  const back = item.cameBack;
  return (
    <span className="flex flex-col items-start gap-1">
      {back === null ? <Tag tone="success">Paid</Tag> : <Tag tone="warning">Came back</Tag>}
      {returns.canReturn && back !== null && back.againId !== null && (
        <Button
          onClick={() => {
            returns.undo(item);
          }}
        >
          Undo<span className="sr-only">: {item.payeeName} came back</span>
        </Button>
      )}
    </span>
  );
}

const itemColumnsIn = (
  currency: string,
  returns: Returns | null,
  /** Takes a payment out of the run, where the run is a draft and the member prepares runs. */
  leaveOut: ((item: PaymentRunItem) => void) | null,
  /** Whether the run is still to be paid, so what is wrong with a payment can be put right. */
  open: boolean,
): readonly Column<PaymentRunItem>[] => [
  {
    key: 'payee',
    header: 'Payee',
    rowHeader: true,
    cell: (item) => (
      <>
        <span className="flex max-w-96 min-w-40 flex-wrap items-center gap-x-2 gap-y-1 whitespace-normal @4xl:max-w-140">
          <PayeeLink partyId={item.payeePartyId} className="min-w-0 wrap-break-word">
            {item.payeeName}
          </PayeeLink>
          {open && item.sanctions !== null && (
            <Tag tone={item.sanctions === 'confirmed' ? 'danger' : 'warning'}>
              {item.sanctions === 'confirmed'
                ? 'Confirmed sanctions match'
                : 'Possible sanctions match'}
            </Tag>
          )}
          {open && item.offerWithdrawn && <Tag tone="danger">Offer withdrawn</Tag>}
          {item.newAccount && <Tag tone="warning">First payment to this account</Tag>}
          {item.sameDetailsElsewhere && (
            <Tag tone="warning">Another payee has used this account</Tag>
          )}
          {item.paysAgain?.sameDetails === true && (
            <Tag tone="warning">Same details it came back from</Tag>
          )}
          {item.earlierFile !== null && <Tag tone="warning">In an earlier payment file</Tag>}
          {item.changeWaiting && <Tag tone="warning">New details waiting for approval</Tag>}
        </span>
        {item.payeeNameNow !== null && (
          <span className="block max-w-80 text-sm wrap-break-word whitespace-normal text-muted">
            Now called {item.payeeNameNow}.
          </span>
        )}
        {item.earlierFile !== null && (
          <span className="block max-w-80 text-sm whitespace-normal text-muted">
            Was in a payment file saved on {formatTime(item.earlierFile.savedAt)}, for{' '}
            <Link to={runPath(item.earlierFile.runId)}>a run that was cancelled</Link>.
          </span>
        )}
        {item.paysAgain !== null && (
          <span className="block max-w-80 text-sm whitespace-normal text-muted">
            Pays again what came back on {formatDate(item.paysAgain.cameBackOn)}:{' '}
            {returnReasons[item.paysAgain.reason].toLowerCase()}.
          </span>
        )}
        {item.cameBack !== null && (
          <span className="block max-w-80 text-sm whitespace-normal text-muted">
            Came back on {formatDate(item.cameBack.on)}:{' '}
            {returnReasons[item.cameBack.reason].toLowerCase()}
            {item.cameBack.note === '' ? '' : `. ${item.cameBack.note.replace(/\.$/u, '')}`}.{' '}
            {item.cameBack.againId === null
              ? 'Not waiting to be paid again.'
              : 'Waiting to be paid again.'}
          </span>
        )}
      </>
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
  ...(returns === null
    ? []
    : [
        {
          key: 'state',
          header: 'State',
          cell: (item: PaymentRunItem) => <PaidState item={item} returns={returns} />,
        },
      ]),
  ...(leaveOut === null
    ? []
    : [
        {
          key: 'leave-out',
          header: 'Leave out',
          cell: (item: PaymentRunItem) => (
            <Button
              onClick={() => {
                leaveOut(item);
              }}
            >
              Leave out{' '}
              <span className="sr-only">
                the payment of {pounds(item.amountMinor, currency)} to {item.payeeName}
              </span>
            </Button>
          ),
        },
      ]),
];

const RETURN_FIELDS = ['requestId', 'returnedOn', 'reason', 'note'] as const;

const WHICH_PAYMENT = 'Choose which payment came back.';

/** Records that the bank sent one payment back, which asks for it to be paid again. */
function ReturnDialog({
  open,
  items,
  currency,
  paidOn,
  onClose,
  onReturned,
  stepUp,
}: {
  open: boolean;
  /** The run's payments that have not come back. */
  items: readonly PaymentRunItem[];
  currency: string;
  paidOn: string;
  onClose: () => void;
  onReturned: (item: PaymentRunItem) => void;
  stepUp: StepUp;
}) {
  const today = useTenantToday();
  const [requestId, setRequestId] = useState('');
  const [returnedOn, setReturnedOn] = useState<string | null>(today);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  // The answers live here, not in the dialog, so a round trip to confirm sign-in keeps them.
  const form = useSubmit(RETURN_FIELDS, async () => {
    const item = items.find((each) => each.requestId === requestId);
    if (item === undefined) {
      throw new ProblemError(400, WHICH_PAYMENT, {
        errors: [{ field: 'requestId', message: WHICH_PAYMENT }],
      });
    }
    if (!Object.hasOwn(returnReasons, reason)) {
      throw new ProblemError(400, financeMessages.returnReason, {
        errors: [{ field: 'reason', message: financeMessages.returnReason }],
      });
    }
    const done = await stepUp.run(() =>
      returnRequest(item.requestId, {
        returnedOn: returnedOn ?? '',
        reason: reason as ReturnReason,
        note,
      }),
    );
    if (done === null) return;
    onReturned(item);
    setRequestId('');
    setReason('');
    setNote('');
  });
  return (
    <Dialog
      open={open && !stepUp.asking}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Record a payment that came back"
      description="It goes back to waiting, so the next run pays it again. Check the payee's bank details first if they were the problem."
    >
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <FormField
          label="Which payment came back?"
          id="requestId"
          error={form.errorFor('requestId')}
        >
          <Select
            name="requestId"
            value={requestId}
            onChange={(event) => {
              setRequestId(event.target.value);
            }}
          >
            <option value="">Choose a payment</option>
            {items.map((item) => (
              <option key={item.requestId} value={item.requestId}>
                {`${item.payeeName}, ${pounds(item.amountMinor, currency)}, due ${formatDate(item.dueOn)}`}
              </option>
            ))}
          </Select>
        </FormField>
        <DateInput
          legend="When did the money come back?"
          hint={`On or after ${formatDate(paidOn)}, the day it was paid.`}
          id="returnedOn"
          value={returnedOn ?? ''}
          error={form.errorFor('returnedOn')}
          onChange={setReturnedOn}
        />
        <FormField
          label="Why did the bank send it back?"
          id="reason"
          error={form.errorFor('reason')}
        >
          <Select
            name="reason"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          >
            <option value="">Choose a reason</option>
            {(Object.entries(returnReasons) as [ReturnReason, string][]).map(([code, words]) => (
              <option key={code} value={code}>
                {words}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Note (optional)"
          hint="What the bank said, in a few words. Leave out account numbers."
          id="note"
          error={form.errorFor('note')}
        >
          <Input
            name="note"
            value={note}
            maxLength={500}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        </FormField>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Record it came back
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

interface StepProps {
  run: PaymentRun;
  setRun: (run: PaymentRun) => void;
  action: Action;
  stepUp: StepUp;
}

/** Records the day the bank paid, which closes the run and marks each payment paid. */
function RecordPaid({ run, setRun, action, stepUp }: StepProps) {
  const today = useTenantToday();
  const [paidOn, setPaidOn] = useState<string | null>(today);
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
      // A spreadsheet reads 009923 as the number 9923, and saves it back that way.
      (file) =>
        `Payment file ${file.fileName} saved. Upload it to your bank as it is. Saving it from a spreadsheet takes the zeros off the start of sort codes and account numbers.`,
    );

  const cancelNow = () =>
    action.run(
      () => cancelRun(run.id),
      (cancelled) => {
        setRun(cancelled);
        return 'Payment run cancelled. Its payments are waiting again.';
      },
    );
  // Cancelling always asks first, as cancelling one waiting payment does. Once the file is saved
  // it may be with the bank, where cancelling here stops nothing: the payments would wait again
  // and the next run would pay them a second time. So that question says so.
  const cancel = canPrepare && run.status !== 'paid' && run.status !== 'cancelled' && (
    <div>
      <Button
        variant="dangerOutline"
        onClick={() => {
          setAsking(true);
        }}
      >
        Cancel this run
      </Button>
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title={
          run.status === 'released'
            ? 'Cancel a run whose payment file is saved?'
            : 'Cancel this payment run?'
        }
        description={
          run.status === 'released'
            ? 'Cancelling here does not stop your bank. If the payment file has been uploaded, the bank still pays it, and these payments would wait again and could be paid twice. Cancel only if the file was never uploaded, or your bank has confirmed it stopped the payments.'
            : run.status === 'draft'
              ? 'Its payments go back to waiting to be paid. You can make another run from them.'
              : 'Its payments go back to waiting to be paid, and any approval it has is lost. You can make another run from them.'
        }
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
          <>
            <p className="text-body text-ink">
              Check the payments in this run, then send it for approval. Someone else approves it
              before its payment file can be released.
            </p>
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
          </>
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
            {!canApprove
              ? 'This run is waiting for its approvers.'
              : run.approval?.needsAuthority === true
                ? 'This run needs the approval of someone who holds the delegated authority for its total, which you do not.'
                : 'This run is waiting for another approver: you made it, or you have already approved it.'}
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
        {run.releaseProblem !== null ? (
          !canPrepare && (
            <p className="text-body text-muted">
              Someone who prepares payments has to cancel this run and make it again.
            </p>
          )
        ) : canRelease ? (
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
            {again
              ? 'The payment file is out. Once the bank has paid it, someone who can release payment files records the run as paid.'
              : 'This run is waiting for someone who can release payment files.'}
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
      {run.items.length === 0 &&
        ' The payments it held are not listed, because runs cancelled before version 1.2.3 did not keep them.'}
    </p>
  );
}

/** "Ann", "Ann and Bea", "Ann, Bea and Cal". */
const listOf = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;

/** "Ann", "Ann or Bea", "Ann, Bea or Cal". */
const eitherOf = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names.at(-1) ?? ''}`;

/**
 * Which payees hold the run up, who could approve it instead, and what to do
 * where nobody can (#1138). Payees with the same answer share a sentence.
 */
function HeldUp({ run }: { run: PaymentRun }) {
  const again = run.status === 'draft' ? '' : 'cancel this run, make it again and ';
  const answers = Map.groupBy(run.heldUpBy, ({ approvers }) => eitherOf(approvers));
  return [...answers].map(([approvers, held]) => {
    const payees = listOf(held.map(({ payeeName }) => payeeName));
    return (
      <p key={approvers}>
        {approvers === '' ? (
          <>
            {payees}: nobody else can approve a run that pays them. Everyone with that duty entered
            or approved their bank details, made this run or has approved it already. To pay the
            rest, {again}leave them out. To pay them too, give one more person a role that approves
            payments.
          </>
        ) : run.status === 'approved' ? (
          <>
            {payees}: everyone who approved this run approved their bank details too. Cancel this
            run, make it again and ask {approvers} to be one of its approvers. Or leave them out, so
            that the rest can be paid.
          </>
        ) : (
          <>
            {payees}: the last approval has to come from {approvers}, who did not enter or approve
            their bank details. Otherwise the run cannot be released.
          </>
        )}
      </p>
    );
  });
}

function Run({ loaded }: { loaded: PaymentRun }) {
  const [run, setRun] = useState(loaded);
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const newAccounts = run.items.filter((item) => item.newAccount).length;
  const withdrawn = run.items.filter((item) => item.offerWithdrawn).length;
  const sameDetails = run.items.filter((item) => item.paysAgain?.sameDetails === true).length;
  const inEarlierFile = run.items.filter((item) => item.earlierFile !== null).length;
  const changing = [
    ...new Set(run.items.flatMap((item) => (item.changeWaiting ? [item.payeeName] : []))),
  ];
  const sanctioned = (standing: PaymentRunItem['sanctions']) => [
    ...new Set(run.items.flatMap((item) => (item.sanctions === standing ? [item.payeeName] : []))),
  ];
  const [confirmed, possible] = [sanctioned('confirmed'), sanctioned('possible')];
  const leftOut = leftOutOf(run.id);
  const renamed = run.items.filter((item) => item.payeeNameNow !== null);
  const open = run.status !== 'paid' && run.status !== 'cancelled';
  const canRelease = useCan('finance.payment_runs.release');
  const canPrepare = useCan('finance.payment_runs.prepare');
  // One payment can wait for another run while the rest of a draft goes on (#731). The
  // last one stays: a run with nothing in it is cancelled instead.
  const leaveOut =
    canPrepare && run.status === 'draft' && run.items.length > 1
      ? (item: PaymentRunItem) =>
          void action.run(
            () => leaveOutOfRun(run.id, item.requestId),
            (left) => {
              setRun(left);
              return `The payment of ${pounds(item.amountMinor, run.currency)} to ${item.payeeName} is left out of this run. It is waiting for another run.`;
            },
          )
      : null;
  const [returning, setReturning] = useState(false);
  const cameBack = run.items.filter((item) => item.cameBack !== null);
  const paid = run.items.filter((item) => item.cameBack === null);
  const returns: Returns | null =
    run.status === 'paid'
      ? {
          canReturn: canRelease,
          undo: (item) =>
            void action.run(
              async () => {
                await undoReturn(item.requestId);
                setRun(await loadRun(run.id));
              },
              () =>
                `The return of ${item.payeeName}'s payment is undone. It counts as paid again, and the payment made again is cancelled.`,
            ),
        }
      : null;

  const { people } = run;
  // Runs are told apart by when they were made, as in the list of runs, so the page says which it is.
  const made = formatTime(run.createdAt);
  useRecordTitle(made);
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
        title={`Payment run made ${made}`}
        eyebrow={<Tag tone={runTones[run.status]}>{paymentRunStatuses[run.status]}</Tag>}
        breadcrumbs={[{ label: 'Payments', to: PAYMENTS_PATH }, { label: 'Payment run' }]}
      />
      <Stats
        label="Run summary"
        items={[
          { label: 'Payments', value: run.itemCount },
          { label: 'Total', value: pounds(run.totalMinor, run.currency) },
          ...(cameBack.length === 0
            ? []
            : [
                {
                  label: 'Came back',
                  value: pounds(
                    cameBack.reduce((sum, item) => sum + item.amountMinor, 0),
                    run.currency,
                  ),
                  detail: `${paymentsCount(cameBack.length)}, to be paid again`,
                },
              ]),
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
          {run.releaseProblem === 'approvers_not_independent' && run.heldUpBy.length > 0 ? (
            <HeldUp run={run} />
          ) : (
            releaseProblemWords[run.releaseProblem]
          )}
        </Notice>
      )}
      {(run.status === 'draft' || run.status === 'submitted') && run.heldUpBy.length > 0 && (
        <Notice tone="warning" title="Who approves this run matters">
          <HeldUp run={run} />
        </Notice>
      )}
      {open && confirmed.length > 0 && (
        <Notice tone="danger" title="A payee is confirmed as a sanctions match">
          Due Diligence has confirmed that {listOf(confirmed)}{' '}
          {confirmed.length === 1 ? 'matches' : 'match'} the sanctions list. Paying somebody under
          sanctions can be an offence. Do not approve this run until whoever leads on due diligence
          says that you may.
        </Notice>
      )}
      {open && possible.length > 0 && (
        <Notice tone="warning" title="A possible sanctions match is not settled">
          {listOf(possible)} may match the sanctions list, and nobody has decided yet. Ask whoever
          leads on due diligence to settle it before this run goes any further.
        </Notice>
      )}
      {open && changing.length > 0 && (
        <Notice tone="warning" title="New bank details are waiting for approval">
          Someone has entered new bank details for {listOf(changing)}, and nobody has settled them
          yet. This run pays the details in use now. Find out which are right before it goes any
          further.
        </Notice>
      )}
      {leftOut.length > 0 && (
        <Notice tone="info" title={`${paymentsCount(leftOut.length)} left out of this run`}>
          <p>They are still waiting. To pay those in another currency, make another run.</p>
          <ul role="list" className="mt-2 flex flex-col gap-1">
            {leftOut.map(({ id, payment, why }) => (
              <li key={id}>
                {payment === null
                  ? 'A payment'
                  : `${payment.payeeName}, ${pounds(payment.amountMinor, payment.currency)}`}
                : {why.charAt(0).toLowerCase()}
                {why.slice(1)}.
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {open && inEarlierFile > 0 && (
        <Notice tone="warning" title="Already in an earlier payment file">
          {paymentsCount(inEarlierFile)} in this run {inEarlierFile === 1 ? 'was' : 'were'} in the
          payment file of a run that was cancelled. If that file reached your bank, paying this run
          pays {inEarlierFile === 1 ? 'it' : 'them'} twice. Check with your bank before this run
          goes any further.
        </Notice>
      )}
      {open && renamed.length > 0 && (
        <Notice tone="warning" title="A payee’s name has changed">
          {renamed
            .map((item) => `${item.payeeName} is now called ${String(item.payeeNameNow)}.`)
            .filter((words, index, all) => all.indexOf(words) === index)
            .join(' ')}{' '}
          Check that this is still who you mean to pay.
        </Notice>
      )}
      {open && withdrawn > 0 && (
        <Notice tone="danger" title="A grant offer has been withdrawn">
          {paymentsCount(withdrawn)} in this run {withdrawn === 1 ? 'is' : 'are'} for a grant whose
          offer was withdrawn after the payment was asked for.{' '}
          {run.status === 'released'
            ? 'The payment file is already saved. Do not send it to your bank until you know whether the grantee should still be paid.'
            : leaveOut === null
              ? 'Cancel the run unless the grantee should still be paid.'
              : 'Leave the payment out of this run unless the grantee should still be paid.'}
        </Notice>
      )}
      {open && newAccounts > 0 && (
        <Notice tone="warning" title="Bank details not paid before">
          {paymentsCount(newAccounts)} in this run {newAccounts === 1 ? 'goes' : 'go'} to bank
          details that have never been paid. Check them with extra care.
        </Notice>
      )}
      {open && sameDetails > 0 && (
        <Notice tone="warning" title="Bank details a payment came back from">
          {paymentsCount(sameDetails)} in this run {sameDetails === 1 ? 'goes' : 'go'} to the same
          bank details the bank sent {sameDetails === 1 ? 'it' : 'them'} back from.{' '}
          {run.status === 'released' ? (
            'The payment file is already saved. If it has not gone to your bank yet, check with the payee before it does.'
          ) : (
            <>
              Check with the payee before the run goes any further. To pay new details,{' '}
              {leaveOut === null
                ? 'cancel the run, change them, then make another.'
                : 'leave the payment out of this run, change them, then make another run.'}
            </>
          )}
        </Notice>
      )}
      <Panel title="What happens next">
        <div className="flex flex-col gap-4">
          <NextStep run={run} setRun={setRun} action={action} stepUp={stepUp} />
        </div>
      </Panel>
      <Panel
        title="Payments in this run"
        actions={
          run.status === 'paid' &&
          canRelease &&
          paid.length > 0 && (
            <Button
              onClick={() => {
                setReturning(true);
              }}
            >
              Record a payment that came back
            </Button>
          )
        }
      >
        <DataTable
          caption="What this run pays"
          captionHidden
          columns={itemColumnsIn(run.currency, returns, leaveOut, open)}
          rows={run.items}
          rowKey={(item) => item.requestId}
        />
      </Panel>
      <Panel title="Record">
        <SummaryList items={facts} />
      </Panel>
      <RunHistory runId={run.id} />
      {run.paidOn !== null && (
        <ReturnDialog
          open={returning}
          items={paid}
          currency={run.currency}
          paidOn={run.paidOn}
          stepUp={stepUp}
          onClose={() => {
            setReturning(false);
          }}
          onReturned={(item) => {
            setReturning(false);
            void action.run(
              () => loadRun(run.id),
              (reloaded) => {
                setRun(reloaded);
                return `${item.payeeName}'s payment is recorded as come back. It is waiting to be paid again.`;
              },
            );
          }}
        />
      )}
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
