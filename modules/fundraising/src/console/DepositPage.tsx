// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  FormDialog,
  Link,
  Notice,
  PageHeader,
  Panel,
  Stats,
  useCan,
  useLoad,
  useNavigate,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  depositPartLabels,
  depositStateLabels,
  paymentPlatformLabels,
} from '../contracts/index.ts';
import type { Deposit, DepositPart } from '../contracts/index.ts';
import { loadDeposit, undoPayIn } from './loaders.ts';
import { FundraisingScreen, useParam } from './parts.tsx';
import {
  BANK_PATH,
  FUNDRAISING_PATH,
  PAYMENT_FILE_PATH,
  PAYMENTS_PATH,
  withQuery,
} from './paths.ts';
import { paymentColumns, paymentStateColumn } from './payments/columns.tsx';
import { giftColumns } from './tables.tsx';
import { count, formatDate, money } from './words.ts';

function UndoDialog({ deposit, onClose }: { deposit: Deposit; onClose: () => void }) {
  const navigate = useNavigate();
  const form = useSubmit([], async () => {
    await undoPayIn(deposit.id);
    navigate(BANK_PATH);
  });
  return (
    <FormDialog
      title="Undo this paying-in"
      description="The gifts stay as they are, and go back to waiting to be paid in."
      submit="Undo it"
      tone="danger"
      form={form}
      onClose={onClose}
    />
  );
}

/** How the amount on the bank statement is made up. */
function AddsUp({ deposit }: { deposit: Deposit }) {
  const columns: readonly Column<DepositPart>[] = [
    {
      key: 'kind',
      header: 'Made up of',
      rowHeader: true,
      cell: (part) => (
        <span className="block min-w-40 whitespace-normal wrap-anywhere">
          {depositPartLabels[part.kind]}
        </span>
      ),
    },
    {
      key: 'count',
      header: 'How many',
      align: 'end',
      cell: (part) => (part.kind === 'unlisted' ? '' : String(part.count)),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (part) => money(part.amountMinor, deposit.currency),
    },
  ];
  return (
    <Panel title="How it adds up">
      <DataTable
        caption="What this amount is made up of"
        captionHidden
        columns={columns}
        rows={deposit.parts}
        rowKey={(part) => part.kind}
      />
      <p className="text-body font-semibold text-ink">
        In all: {money(deposit.amountMinor, deposit.currency)}
      </p>
      {deposit.parts.some(({ kind }) => kind === 'unlisted') && (
        <p className="max-w-prose text-body text-muted">
          The service did not say what the rest was. It is often a balance brought forward, or a
          payment from before the first day you asked Fairfold to read.
        </p>
      )}
    </Panel>
  );
}

function DepositRecord({ deposit }: { deposit: Deposit }) {
  const [undoing, setUndoing] = useState(false);
  const canGive = useCan('fundraising.gifts.manage');
  const amount = money(deposit.amountMinor, deposit.currency);
  const from =
    deposit.platform === null
      ? 'gifts paid in together'
      : (deposit.source?.name ?? paymentPlatformLabels[deposit.platform]);
  const title = `${amount} from ${from}`;
  const nothing = deposit.kind === 'payout' && deposit.amountMinor === 0;
  useRecordTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Money in the bank', to: BANK_PATH },
          { label: title },
        ]}
        actions={
          canGive &&
          deposit.stays === null && (
            <Button
              variant="dangerOutline"
              onClick={() => {
                setUndoing(true);
              }}
            >
              Undo this paying-in
            </Button>
          )
        }
      />
      {deposit.state === 'failed' && (
        <Notice tone="danger" title="This payout did not arrive">
          The service could not pay it into your bank. Look at your account with the service, where
          the money usually goes into a later payout.
        </Notice>
      )}
      {nothing && (
        <Notice tone="info" title="Nothing reached the bank">
          As much went back as came in, or more. The service takes any difference from a later
          payout, so do not look for this on your statement.
        </Notice>
      )}
      {deposit.waiting > 0 && (
        <Notice tone="warning" title={`${count(deposit.waiting, 'payment')} in it to check`}>
          {canGive ? (
            <>
              <Link to={withQuery(PAYMENTS_PATH, { payout: deposit.id })}>Say what they are</Link>.
            </>
          ) : (
            'Somebody who records gifts has to say what they are.'
          )}{' '}
          Until then this is not sent to your accounts.
        </Notice>
      )}
      <Stats
        label="This amount"
        items={[
          {
            label:
              deposit.state === 'coming' ? 'Expected' : nothing ? 'Made on' : 'Reached the bank',
            value: formatDate(deposit.arrivedOn),
          },
          { label: 'On your statement', value: amount },
          { label: 'Reference', value: deposit.reference === '' ? 'None' : deposit.reference },
          { label: 'Where it stands', value: depositStateLabels[deposit.state] },
        ]}
      />
      {canGive && deposit.kind === 'paid_in' && deposit.stays !== null && (
        <p className="max-w-prose text-body text-muted">{deposit.stays}</p>
      )}
      {canGive && deposit.kind === 'payout' && deposit.source === null && (
        <p className="max-w-prose text-body text-muted">
          This is what the files you took in had in this payout. If your statement shows another
          amount, the site’s report was not finished when it was downloaded.{' '}
          <Link to={PAYMENT_FILE_PATH}>Take in a later one</Link>, and the rest joins this payout.
        </p>
      )}
      {deposit.listed ? (
        <AddsUp deposit={deposit} />
      ) : (
        <Notice tone="info" title="What is in it is not known yet">
          The service says once the payout has arrived. Fairfold asks again tonight.
        </Notice>
      )}
      {deposit.payments.length > 0 && (
        <Panel title="Payments in it">
          <DataTable
            caption="Payments in this payout, latest first"
            captionHidden
            columns={[...paymentColumns, paymentStateColumn]}
            rows={deposit.payments}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
      {deposit.handed.length > 0 && (
        <Panel title="Gifts in it">
          <DataTable
            caption="Gifts paid in together, latest first"
            captionHidden
            columns={giftColumns()}
            rows={deposit.handed}
            rowKey={(gift) => gift.id}
          />
        </Panel>
      )}
      {undoing && (
        <UndoDialog
          deposit={deposit}
          onClose={() => {
            setUndoing(false);
          }}
        />
      )}
    </>
  );
}

/** One amount on the bank statement, and everything that went into it. */
export default function DepositPage() {
  const depositId = useParam('depositId');
  const { state, retry } = useLoad(loadDeposit, depositId);
  return (
    <FundraisingScreen title="Money that reached the bank">
      <WhenLoaded state={state} label="Loading this amount" retry={retry}>
        {(deposit) => <DepositRecord key={deposit.id} deposit={deposit} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
