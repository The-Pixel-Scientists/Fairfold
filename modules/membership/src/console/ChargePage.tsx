// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One amount a member was asked for: what has been paid towards it, each
// entry as it was recorded, and what can still be done about it.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  Link,
  PageHeader,
  Panel,
  RecordHistory,
  SaidNotice,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { ButtonVariant, Column } from '@pixel-scientists/ui';
import { ConfirmDialog, money, None, Section, useParam } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  cancelMembershipCharge,
  formatDay,
  formatInstantDay,
  getMembershipChargeHistory,
  takeBackMembershipPayment,
} from '../contracts/index.ts';
import type { Charge, MemberChoices, Payment } from '../contracts/index.ts';
import { loadCharge, loadChargePage } from './loaders.ts';
import { ChangeDialog, PaymentDialog, WriteOffDialog } from './MoneyDialogs.tsx';
import { Gate } from './Page.tsx';
import { memberPath, MEMBERSHIP_PATH, MONEY_PATH } from './paths.ts';
import { chargeKindWords, chargeStanding, chargeWords, nameOf } from './words.ts';

const paymentWords: Readonly<Record<Payment['kind'], string>> = {
  payment: 'Payment',
  refund: 'Refund',
  correction: 'Taken back',
};

type Asking =
  | { kind: 'pay' | 'refund' | 'change' | 'write-off' | 'cancel' }
  | { kind: 'take-back'; payment: Payment };

function Payments({ charge, onTakeBack }: { charge: Charge; onTakeBack: (p: Payment) => void }) {
  const timeZone = useTenantTimeZone();
  const collect = useCan('membership.money.manage');
  const columns: readonly Column<Payment>[] = [
    {
      key: 'what',
      header: 'Entry',
      rowHeader: true,
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          {paymentWords[row.kind]}
          {row.takenBack && <Tag tone="neutral">Taken back since</Tag>}
        </span>
      ),
    },
    { key: 'day', header: 'Day', cell: (row) => formatDay(row.paidOn) },
    {
      key: 'how',
      header: 'How',
      cell: (row) =>
        row.method === null && row.reference === '' ? (
          <None words="Not said" />
        ) : (
          <span className="block max-w-56 min-w-32 wrap-anywhere whitespace-normal">
            {[row.method, row.reference].filter((part) => part !== null && part !== '').join(', ')}
          </span>
        ),
    },
    {
      key: 'by',
      header: 'Recorded',
      cell: (row) => (
        <span className="flex flex-col">
          {formatInstantDay(row.recordedAt, timeZone)}
          <span className="text-sm text-muted">{`by ${row.recordedBy ?? 'someone no longer here'}`}</span>
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (row) => money(row.amountMinor, charge.currency),
    },
    ...(collect
      ? [
          {
            key: 'actions',
            header: 'Put right',
            cell: (row: Payment) =>
              row.kind === 'correction' || row.takenBack ? (
                <None words="Nothing to do" />
              ) : row.amountMinor > charge.paidMinor ? (
                <None words="Take back the refund first" />
              ) : (
                <Button
                  onClick={() => {
                    onTakeBack(row);
                  }}
                >
                  Take back
                  <span className="sr-only">
                    {` ${paymentWords[row.kind].toLowerCase()} of ${money(Math.abs(row.amountMinor), charge.currency)}`}
                  </span>
                </Button>
              ),
          },
        ]
      : []),
  ];
  return (
    <Section title="Payments">
      <DataTable
        caption="Each payment, refund and correction"
        captionHidden
        columns={columns}
        rows={charge.payments}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">Nothing has been paid yet.</p>}
      />
    </Section>
  );
}

function History({ chargeId, currency }: { chargeId: string; currency: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) =>
      call(getMembershipChargeHistory, { params: { chargeId }, query }),
    [chargeId],
  );
  return <RecordHistory load={load} what="this amount" currency={currency} />;
}

function ChargeView({ initial, choices }: { initial: Charge; choices: MemberChoices }) {
  const timeZone = useTenantTimeZone();
  const collect = useCan('membership.money.manage');
  const [charge, setCharge] = useState(initial);
  const [round, setRound] = useState(0);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  useRecordTitle(chargeWords(charge));
  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (next: Charge) => {
    setCharge(next);
    setRound(round + 1);
    setSaid(words);
    setAsking(null);
  };
  const params = { chargeId: charge.id };
  const open = charge.status === 'open';
  const { label, tone } = chargeStanding(charge);
  const action = (
    kind: Exclude<Asking['kind'], 'take-back'>,
    words: string,
    variant: ButtonVariant = 'secondary',
  ) => (
    <Button
      variant={variant}
      onClick={() => {
        setAsking({ kind });
      }}
    >
      {words}
    </Button>
  );
  return (
    <>
      <PageHeader
        title={chargeWords(charge)}
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Money', to: MONEY_PATH },
          { label: chargeWords(charge) },
        ]}
        eyebrow={<Tag tone={tone}>{label}</Tag>}
        description={
          <>
            {`${chargeKindWords[charge.kind]}, asked of `}
            <Link to={memberPath(charge.member.id)}>{nameOf(charge.member.party)}</Link>
          </>
        }
        actions={
          collect && (
            <>
              {open && action('pay', 'Record a payment', 'primary')}
              {charge.paidMinor > 0 && action('refund', 'Record a refund')}
              {open && action('change', 'Change')}
              {open && action('write-off', 'Write off', 'dangerOutline')}
              {open && charge.paidMinor === 0 && action('cancel', 'Cancel it', 'dangerOutline')}
            </>
          )
        }
      />
      <SaidNotice>{said}</SaidNotice>
      <Stats
        label="Where it stands"
        items={[
          { label: 'Asked for', value: money(charge.amountMinor, charge.currency) },
          { label: 'Paid', value: money(charge.paidMinor, charge.currency) },
          { label: 'Still to pay', value: money(charge.owedMinor, charge.currency) },
        ]}
      />
      <Panel title="About it">
        <SummaryList
          items={[
            { term: 'Due', value: formatDay(charge.dueOn) },
            {
              term: 'Asked for',
              value: `${formatInstantDay(charge.askedAt, timeZone)}, ${charge.askedBy === null ? 'by Fairfold, when it fell due' : `by ${charge.askedBy}`}`,
            },
            ...(charge.grade === null ? [] : [{ term: 'Grade', value: charge.grade.name }]),
            ...(charge.coversFrom === null
              ? []
              : [
                  {
                    term: 'For the term',
                    value: `${formatDay(charge.coversFrom)} ${charge.coversTo === null ? 'on, for life' : `to ${formatDay(charge.coversTo)}`}`,
                  },
                ]),
            ...(charge.settledOn === null
              ? []
              : [{ term: 'Settled', value: formatDay(charge.settledOn) }]),
            ...(charge.writeOffReason === null
              ? []
              : [{ term: 'Why it was written off', value: charge.writeOffReason }]),
          ]}
        />
      </Panel>
      <Payments
        charge={charge}
        onTakeBack={(payment) => {
          setAsking({ kind: 'take-back', payment });
        }}
      />
      <History key={round} chargeId={charge.id} currency={charge.currency} />
      {(asking?.kind === 'pay' || asking?.kind === 'refund') && (
        <PaymentDialog
          charge={charge}
          choices={choices}
          back={asking.kind === 'refund'}
          onClose={close}
          onSaved={saved(
            asking.kind === 'refund' ? 'The refund is recorded.' : 'The payment is recorded.',
          )}
        />
      )}
      {asking?.kind === 'change' && (
        <ChangeDialog charge={charge} onClose={close} onSaved={saved('Changed.')} />
      )}
      {asking?.kind === 'write-off' && (
        <WriteOffDialog
          chargeIds={[charge.id]}
          total={money(charge.owedMinor, charge.currency)}
          choices={choices}
          onClose={close}
          onSaved={(words) => {
            void loadCharge(charge.id).then(saved(words), () => {
              saved(words)(charge);
            });
          }}
        />
      )}
      {asking?.kind === 'cancel' && (
        <ConfirmDialog
          title="Cancel this?"
          description="For something that should not have been asked for. The member stops seeing it as owed."
          submit="Cancel it"
          tone="danger"
          onClose={close}
          action={async () => {
            saved('It is cancelled.')(await call(cancelMembershipCharge, { params }));
          }}
        />
      )}
      {asking?.kind === 'take-back' && (
        <ConfirmDialog
          title={`Take back this ${paymentWords[asking.payment.kind].toLowerCase()} of ${money(Math.abs(asking.payment.amountMinor), charge.currency)}?`}
          description={
            charge.madeTerm && asking.payment.kind === 'payment'
              ? 'For one recorded by mistake. The amount is owed again, and the member keeps the term it paid for until you end it.'
              : 'For one recorded by mistake. The entry stays, with another that takes it back.'
          }
          submit="Take it back"
          onClose={close}
          action={async () => {
            saved('It is taken back.')(
              await call(takeBackMembershipPayment, {
                params: { ...params, paymentId: asking.payment.id },
              }),
            );
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadChargePage, useParam('chargeId'));
  return (
    <WhenLoaded state={state} label="Loading the amount" retry={retry}>
      {({ charge, choices }) => <ChargeView key={charge.id} initial={charge} choices={choices} />}
    </WhenLoaded>
  );
}

export default function ChargePage() {
  return (
    <Gate permission="membership.records.read" title="Amount asked for">
      <Loaded />
    </Gate>
  );
}
