// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One amount owed: where it stands, the dates agreed, what has come in, how
// the payer was chased, and anything written off.

import {
  ApprovalDecisionDialog,
  Button,
  DataTable,
  Disclosure,
  formatTime,
  Link,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  RecordTasksPanel,
  Stats,
  SummaryList,
  Tag,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useStepUp,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { skipCodes, skipCodeSchema } from '@pixel-scientists/party/contracts';
import type { SkipCode } from '@pixel-scientists/party/contracts';
import { useCallback, useState } from 'react';

import {
  chaseStatuses,
  chaseWays,
  financeRoutes,
  owedStates,
  writeOffStatuses,
} from '../contracts/index.ts';
import type {
  OwedChase,
  OwedDetail,
  OwedKind,
  OwedPlan,
  OwedReceipt,
  OwedWriteOff,
} from '../contracts/index.ts';
import {
  approveWriteOff,
  loadOwed,
  loadOwedHistory,
  rejectWriteOff,
  reopenOwed,
  voidReceipt,
  withdrawWriteOff,
} from './loaders.ts';
import {
  ChaseNoteDialog,
  CloseDialog,
  DetailsDialog,
  PlanDialog,
  ReceiptDialog,
  ReminderDialog,
} from './owed-dialogs.tsx';
import { None, PaymentsScreen, SourceLink, useParam } from './owed-parts.tsx';
import { accountsRecordPath, OWED_PATH, PAYMENTS_PATH } from './paths.ts';
import { chaseTones, count, formatDate, owedTones, pounds, writeOffTones } from './words.ts';

type Opened = 'receipt' | 'plan' | 'details' | 'note' | 'reminder' | 'write_off' | 'cancel' | null;

/** Why an emailed reminder did not go. A code that only a server's log explains gets general words. */
const outcomeWords = (code: string | null): string =>
  skipCodeSchema.safeParse(code).success
    ? `It did not go: ${skipCodes[code as SkipCode].toLowerCase()}. Try someone else, or call them.`
    : 'It did not go. Check their address, or call them.';

function Figures({ owed }: { owed: OwedDetail }) {
  const { currency } = owed;
  const closed = owed.state === 'written_off' || owed.state === 'cancelled';
  return (
    <Stats
      label="Where it stands"
      items={[
        {
          label: 'Agreed',
          value: pounds(owed.amountMinor, currency),
          detail: formatDate(owed.agreedOn),
        },
        {
          label: 'Received',
          value: pounds(owed.receivedMinor, currency),
          detail: count(owed.receipts.filter(({ voided }) => !voided).length, 'payment'),
        },
        {
          label: 'Still owed',
          value: pounds(owed.leftMinor, currency),
          ...(closed ? { detail: owedStates[owed.state] } : {}),
        },
        owed.lateSince === null
          ? {
              label: 'Next due',
              value: owed.nextDueOn === null ? 'Nothing' : pounds(owed.nextDueMinor, currency),
              ...(owed.nextDueOn === null ? {} : { detail: formatDate(owed.nextDueOn) }),
            }
          : {
              label: 'Late',
              value: pounds(owed.lateMinor, currency),
              detail: `Since ${formatDate(owed.lateSince)}`,
            },
      ]}
    />
  );
}

type PlanDate = OwedPlan['dates'][number];

const dateColumns = (currency: string, today: boolean): readonly Column<PlanDate>[] => [
  { key: 'due', header: 'Due', rowHeader: true, cell: (due) => formatDate(due.dueOn) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (due) => pounds(due.amountMinor, currency),
  },
  ...(today
    ? [
        {
          key: 'covered',
          header: 'Received',
          align: 'end' as const,
          cell: (due: PlanDate) =>
            due.coveredMinor === 0 ? <None /> : pounds(due.coveredMinor, currency),
        },
        {
          key: 'left',
          header: 'Still owed',
          align: 'end' as const,
          cell: (due: PlanDate) =>
            due.coveredMinor === due.amountMinor ? (
              <Tag tone="success">Paid</Tag>
            ) : (
              pounds(due.amountMinor - due.coveredMinor, currency)
            ),
        },
      ]
    : []),
];

function Dates({ owed, onChange }: { owed: OwedDetail; onChange: (() => void) | null }) {
  const [now, ...before] = owed.plans;
  if (now === undefined) return null;
  return (
    <Panel
      title="Dates agreed"
      actions={onChange !== null && <Button onClick={onChange}>Agree new dates</Button>}
    >
      {now.reason !== '' && (
        <p className="text-body text-muted">
          Changed {formatTime(now.agreedAt)}
          {now.by === null ? '' : ` by ${now.by}`}: {now.reason}
        </p>
      )}
      <DataTable
        caption="The dates agreed now"
        captionHidden
        columns={dateColumns(owed.currency, true)}
        rows={now.dates}
        rowKey={(due) => due.dueOn}
      />
      {before.length > 0 && (
        <Disclosure
          label={count(before.length, 'earlier plan')}
          className="border-t border-divider pt-3"
        >
          <div className="flex flex-col gap-4">
            {before.map((plan) => (
              <div key={plan.version} className="flex flex-col gap-2">
                <p className="text-body text-muted">
                  Agreed {formatTime(plan.agreedAt)}
                  {plan.by === null ? '' : ` by ${plan.by}`}
                  {plan.reason === '' ? '' : `: ${plan.reason}`}
                </p>
                <DataTable
                  caption={`The dates agreed ${formatTime(plan.agreedAt)}`}
                  captionHidden
                  columns={dateColumns(owed.currency, false)}
                  rows={plan.dates}
                  rowKey={(due) => due.dueOn}
                />
              </div>
            ))}
          </div>
        </Disclosure>
      )}
    </Panel>
  );
}

function Receipts({
  owed,
  canVoid,
  action,
  onSaved,
}: {
  owed: OwedDetail;
  canVoid: boolean;
  action: Action;
  onSaved: (owed: OwedDetail) => void;
}) {
  const columns: readonly Column<OwedReceipt>[] = [
    {
      key: 'on',
      header: 'Received',
      rowHeader: true,
      cell: (receipt) => (
        <>
          {formatDate(receipt.receivedOn)}{' '}
          {receipt.voided && <Tag tone="neutral">Taken back out</Tag>}
        </>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (receipt) => (
        <span className={receipt.voided ? 'text-muted line-through' : ''}>
          {pounds(receipt.amountMinor, owed.currency)}
        </span>
      ),
    },
    {
      key: 'reference',
      header: 'Reference',
      cell: (receipt) => receipt.reference ?? <None />,
    },
    {
      key: 'note',
      header: 'Note',
      cell: (receipt) => (
        <span className="block max-w-80 min-w-40 whitespace-normal">
          {receipt.note === '' && !receipt.onGrant ? <None /> : receipt.note}
          {receipt.onGrant && (
            <span className="block text-sm text-muted">Recorded on the grant as well</span>
          )}
        </span>
      ),
    },
    { key: 'by', header: 'Recorded by', cell: (receipt) => receipt.by ?? <None words="Unknown" /> },
    ...(canVoid
      ? [
          {
            key: 'void',
            header: 'Take out',
            cell: (receipt: OwedReceipt) =>
              receipt.voided ? null : (
                <Button
                  onClick={() =>
                    void action.run(
                      () => voidReceipt(owed.id, receipt.id),
                      (saved) => {
                        onSaved(saved);
                        return `${pounds(receipt.amountMinor, owed.currency)} taken back out. ${pounds(saved.leftMinor, saved.currency)} is owed.`;
                      },
                    )
                  }
                >
                  Take out
                  <span className="sr-only">
                    {' '}
                    {pounds(receipt.amountMinor, owed.currency)} received{' '}
                    {formatDate(receipt.receivedOn)}
                  </span>
                </Button>
              ),
          },
        ]
      : []),
  ];
  return (
    <Panel title="Money received">
      <DataTable
        caption="Money received, newest first"
        captionHidden
        columns={columns}
        rows={owed.receipts}
        rowKey={(receipt) => receipt.id}
        empty={<p className="text-body text-muted">Nothing has come in yet.</p>}
      />
    </Panel>
  );
}

function Chases({ chases }: { chases: readonly OwedChase[] }) {
  return (
    <Panel title="Reminders and calls">
      {chases.length === 0 ? (
        <p className="text-body text-muted">Nobody has been in touch about this yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {chases.map((chase) => (
            <li key={chase.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <p className="flex flex-wrap items-center gap-2 text-body text-ink">
                <span className="font-semibold">
                  {chaseWays[chase.way]}
                  {chase.to === null ? '' : ` to ${chase.to}`}
                </span>
                {chase.way === 'email' && (
                  <Tag tone={chaseTones[chase.status]}>{chaseStatuses[chase.status]}</Tag>
                )}
                <span className="text-muted">
                  {formatDate(chase.chasedOn)}
                  {chase.by === null ? '' : `, ${chase.by}`}
                </span>
              </p>
              {(chase.status === 'skipped' || chase.status === 'failed') && (
                <p className="text-body text-muted">{outcomeWords(chase.outcomeCode)}</p>
              )}
              {chase.way === 'email'
                ? chase.subject !== null && (
                    <Disclosure label={chase.subject}>
                      <LongText>{chase.body ?? ''}</LongText>
                    </Disclosure>
                  )
                : chase.body !== null && <LongText>{chase.body}</LongText>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function WriteOffs({
  owed,
  action,
  onDecide,
  onSaved,
}: {
  owed: OwedDetail;
  action: Action;
  onDecide: (writeOff: OwedWriteOff, kind: 'approve' | 'reject') => void;
  onSaved: (owed: OwedDetail) => void;
}) {
  if (owed.writeOffs.length === 0) return null;
  return (
    <Panel title="Writing it off">
      <ul className="flex flex-col divide-y divide-divider">
        {owed.writeOffs.map((writeOff) => (
          <li key={writeOff.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
            <p className="flex flex-wrap items-center gap-2 text-body text-ink">
              <span className="font-semibold">{pounds(writeOff.amountMinor, owed.currency)}</span>
              <Tag tone={writeOffTones[writeOff.status]}>{writeOffStatuses[writeOff.status]}</Tag>
              <span className="text-muted">
                Asked for {formatTime(writeOff.askedAt)}
                {writeOff.by === null ? '' : ` by ${writeOff.by}`}
              </span>
            </p>
            <LongText>{writeOff.reason}</LongText>
            {writeOff.status === 'requested' ? (
              <>
                <p className="text-body text-muted">
                  {writeOff.approvals} of {count(writeOff.requiredApprovals, 'approval')} given.
                  {writeOff.canDecide
                    ? ''
                    : writeOff.canWithdraw
                      ? ' You asked for this, so someone else must approve it.'
                      : ' It is waiting for someone who approves write-offs.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {writeOff.canDecide && (
                    <>
                      <Button
                        variant="primary"
                        onClick={() => {
                          onDecide(writeOff, 'approve');
                        }}
                      >
                        Approve the write-off
                      </Button>
                      <Button
                        onClick={() => {
                          onDecide(writeOff, 'reject');
                        }}
                      >
                        Reject it
                      </Button>
                    </>
                  )}
                  {writeOff.canWithdraw && (
                    <Button
                      onClick={() =>
                        void action.run(
                          () => withdrawWriteOff(owed.id, writeOff.id),
                          (saved) => {
                            onSaved(saved);
                            return 'Withdrawn. The money is still owed.';
                          },
                        )
                      }
                    >
                      Withdraw it
                    </Button>
                  )}
                </div>
              </>
            ) : (
              writeOff.settledAt !== null && (
                <p className="text-body text-muted">
                  {writeOffStatuses[writeOff.status]} {formatTime(writeOff.settledAt)}
                  {writeOff.settledBy === null ? '' : ` by ${writeOff.settledBy}`}
                </p>
              )
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function OwedRecord({ loaded, kinds }: { loaded: OwedDetail; kinds: readonly OwedKind[] }) {
  const [owed, setOwed] = useState(loaded);
  // Counts what was saved, so the history reads again.
  const [saves, setSaves] = useState(0);
  const [opened, setOpened] = useState<Opened>(null);
  const [deciding, setDeciding] = useState<{
    writeOff: OwedWriteOff;
    kind: 'approve' | 'reject';
  } | null>(null);
  const canManage = useCan('finance.owed.manage');
  const canSeeAccounts = useCan('finance.accounts.send');
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  useRecordTitle(owed.reference);

  const saved = (next: OwedDetail) => {
    setOwed(next);
    setSaves((n) => n + 1);
  };
  const dialog = {
    owed,
    onClose: () => {
      setOpened(null);
    },
    onSaved: (next: OwedDetail, notice: string) => {
      setOpened(null);
      saved(next);
      action.say(notice);
    },
  };
  const open = (which: Opened) => () => {
    setOpened(which);
  };
  const history = useCallback(
    (query: RecordHistoryQuery) => loadOwedHistory(owed.id, query),
    [owed.id],
  );
  const closed = owed.state === 'written_off' || owed.state === 'cancelled';
  const live = !closed && owed.leftMinor > 0;
  /** Nothing can be recorded until writing off what is left is approved, rejected or withdrawn. */
  const asked = owed.writeOffs.some(({ status }) => status === 'requested');

  return (
    <>
      <PageHeader
        title={
          owed.leftMinor > 0 && owed.closedAt === null
            ? `${owed.payer.name} owes you ${pounds(owed.leftMinor, owed.currency)}`
            : `${pounds(owed.amountMinor, owed.currency)} owed by ${owed.payer.name}`
        }
        eyebrow={<Tag tone={owedTones[owed.state]}>{owedStates[owed.state]}</Tag>}
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Money owed to you', to: OWED_PATH },
          { label: owed.reference },
        ]}
        actions={
          canManage && (
            <>
              {live && (
                <>
                  {!asked && (
                    <Button variant="primary" onClick={open('receipt')}>
                      Record money in
                    </Button>
                  )}
                  <Button onClick={open('reminder')}>Send a reminder</Button>
                  <Button onClick={open('note')}>Note a call or letter</Button>
                </>
              )}
              {closed && (
                <Button
                  onClick={() =>
                    void action.run(
                      () => reopenOwed(owed.id),
                      (next) => {
                        saved(next);
                        return `Open again. ${pounds(next.leftMinor, next.currency)} is owed.`;
                      },
                    )
                  }
                >
                  Open it again
                </Button>
              )}
            </>
          )
        }
      />
      {action.said}
      {owed.readyToChase && (
        <Notice tone="warning" title={`${pounds(owed.lateMinor, owed.currency)} is late`}>
          {owed.lastChasedOn === null
            ? 'Nobody has been in touch about it yet.'
            : `It was last chased on ${formatDate(owed.lastChasedOn)}.`}
        </Notice>
      )}
      {closed && (
        <Notice tone="neutral" title={owedStates[owed.state]}>
          {owed.closeReason}
          {owed.closedAt !== null &&
            ` (${formatTime(owed.closedAt)}${owed.closedBy === null ? '' : `, ${owed.closedBy}`})`}
        </Notice>
      )}
      <Figures owed={owed} />
      <WriteOffs
        owed={owed}
        action={action}
        onSaved={saved}
        onDecide={(writeOff, kind) => {
          setDeciding({ writeOff, kind });
        }}
      />
      <Dates owed={owed} onChange={canManage && live ? open('plan') : null} />
      <Receipts owed={owed} canVoid={canManage && !closed} action={action} onSaved={saved} />
      <Chases chases={owed.chases} />
      <Panel
        title="Details"
        actions={
          canManage && !closed && <Button onClick={open('details')}>Change the details</Button>
        }
      >
        <SummaryList
          items={[
            { term: 'Owed by', value: owed.payer.name },
            { term: 'Kind', value: owed.kind.label },
            { term: 'Your reference', value: owed.reference },
            { term: 'Why it is owed', value: <LongText>{owed.reason}</LongText> },
            ...(owed.grant === null
              ? []
              : [
                  {
                    term: 'From the grant',
                    value: <SourceLink to={owed.grant.path}>{owed.grant.title}</SourceLink>,
                  },
                ]),
            ...(owed.accountsRecordId !== null && canSeeAccounts
              ? [
                  {
                    term: 'In your accounts',
                    value: (
                      <Link to={accountsRecordPath(owed.accountsRecordId)}>
                        See what was sent and where it stands
                      </Link>
                    ),
                  },
                ]
              : []),
            {
              term: 'Recorded',
              value: `${formatTime(owed.createdAt)}${owed.createdBy === null ? '' : ` by ${owed.createdBy}`}`,
            },
          ]}
        />
        {canManage && live && !owed.writeOffWaiting && (
          <div className="flex flex-wrap items-center gap-2 border-t border-divider pt-4">
            <p className="w-full text-body text-muted">If it will not be paid:</p>
            <Button onClick={open('write_off')}>Write off what is left</Button>
            {owed.receivedMinor === 0 && owed.writeOffs.length > 0 && (
              <p className="w-full text-sm text-muted">
                A write-off has been asked for before, so one person cannot cancel this. If it was
                not owed, say so when you ask for the write-off again.
              </p>
            )}
            {owed.receivedMinor === 0 && owed.writeOffs.length === 0 && (
              <Button onClick={open('cancel')}>It was not owed: cancel this</Button>
            )}
          </div>
        )}
      </Panel>
      <RecordTasksPanel
        routes={{ list: financeRoutes.listOwedTasks, add: financeRoutes.addOwedTask }}
        params={{ owedId: owed.id }}
        record="this money owed"
        title="Tasks"
      />
      <RecordHistory key={saves} load={history} what="this money owed" currency={owed.currency} />

      {opened === 'receipt' && <ReceiptDialog {...dialog} />}
      {opened === 'plan' && <PlanDialog {...dialog} />}
      {opened === 'details' && <DetailsDialog {...dialog} kinds={kinds} />}
      {opened === 'note' && <ChaseNoteDialog {...dialog} />}
      {opened === 'reminder' && <ReminderDialog {...dialog} />}
      {(opened === 'write_off' || opened === 'cancel') && <CloseDialog {...dialog} how={opened} />}
      {deciding !== null && (
        <ApprovalDecisionDialog
          kind={deciding.kind}
          submit={deciding.kind === 'approve' ? 'Approve the write-off' : 'Reject the write-off'}
          about={`Writing off ${pounds(deciding.writeOff.amountMinor, owed.currency)}.`}
          paused={stepUp.asking}
          onClose={() => {
            setDeciding(null);
          }}
          onDecide={async (decision) => {
            const settled = await stepUp.run(() =>
              decision.kind === 'reject'
                ? rejectWriteOff(owed.id, deciding.writeOff.id, decision.reasonCode)
                : approveWriteOff(owed.id, deciding.writeOff.id),
            );
            if (settled === null) return false;
            const { writeOff } = deciding;
            setDeciding(null);
            saved(settled);
            action.say(
              settled.state === 'written_off'
                ? `${pounds(writeOff.amountMinor, owed.currency)} written off.`
                : decision.kind === 'reject'
                  ? 'Rejected. The money is still owed.'
                  : 'Your approval is recorded. It still needs another.',
            );
            return true;
          }}
        />
      )}
      {stepUp.dialog}
    </>
  );
}

export default function OwedRecordPage() {
  const owedId = useParam('owedId');
  const { state, retry } = useLoad(loadOwed, owedId);
  return (
    <PaymentsScreen title="Money owed to you">
      <WhenLoaded state={state} label="Loading this record" retry={retry}>
        {({ detail, kinds }) => <OwedRecord key={detail.id} loaded={detail} kinds={kinds} />}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
