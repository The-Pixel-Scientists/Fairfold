// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How payments and deposits show in a list.

import { Link, None, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import {
  depositStateLabels,
  paymentKindLabels,
  paymentPlatformLabels,
  paymentStatusLabels,
} from '../../contracts/index.ts';
import type { DepositRow, PaymentRow } from '../../contracts/index.ts';
import { depositPath, giftPath } from '../paths.ts';
import { count, depositTones, formatDate, money, paymentTones, supporterWords } from '../words.ts';

/** Where a payment came from, by the name of its connection or the site's own. */
export const cameFrom = ({ source, platform }: Pick<PaymentRow, 'source' | 'platform'>): string =>
  source?.name ?? paymentPlatformLabels[platform];

export const giftWords = (gift: NonNullable<PaymentRow['gift']>): string =>
  `${money(gift.amountMinor, gift.currency)} from ${
    gift.donor === null ? 'nobody named' : supporterWords(gift.donor)
  }`;

/** When, how much and who paid. The payer is emptied once the payment is a gift. */
export const paymentColumns: readonly Column<PaymentRow>[] = [
  {
    key: 'on',
    header: 'Paid',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-28 whitespace-normal wrap-anywhere">
        {formatDate(row.takenOn)}
        <span className="block text-sm font-normal text-muted">{cameFrom(row)}</span>
        {row.kind !== 'payment' && (
          <span className="block text-sm font-normal">{paymentKindLabels[row.kind]}</span>
        )}
      </span>
    ),
  },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (row) => (
      <>
        {money(row.amountMinor, row.currency)}
        {row.feeMinor !== 0 && (
          <span className="block text-sm text-muted">Fee {money(row.feeMinor, row.currency)}</span>
        )}
      </>
    ),
  },
  {
    key: 'payer',
    header: 'What the service says',
    cell: (row) => (
      <span className="block min-w-44 whitespace-normal wrap-anywhere">
        {row.payerName !== '' && <span className="block">{row.payerName}</span>}
        {row.payerEmail !== '' && (
          <span className="block text-sm break-all text-muted">{row.payerEmail}</span>
        )}
        {row.detail !== '' && (
          <span className="block text-sm wrap-anywhere text-muted">{row.detail}</span>
        )}
        <span className="block text-sm break-all text-muted">{row.reference}</span>
      </span>
    ),
  },
];

export const paymentStateColumn: Column<PaymentRow> = {
  key: 'state',
  header: 'Where it stands',
  cell: (row) => (
    <span className="flex min-w-36 flex-col items-start gap-1 whitespace-normal wrap-anywhere">
      <Tag tone={paymentTones[row.status]}>{paymentStatusLabels[row.status]}</Tag>
      {row.gift !== null && <Link to={giftPath(row.gift.id)}>{giftWords(row.gift)}</Link>}
    </span>
  ),
};

export const depositColumns: readonly Column<DepositRow>[] = [
  {
    key: 'on',
    header: 'In the bank',
    rowHeader: true,
    cell: (row) => (
      <Link to={depositPath(row.id)}>
        {formatDate(row.arrivedOn)}
        <span className="sr-only">, {money(row.amountMinor, row.currency)}</span>
      </Link>
    ),
  },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (row) => money(row.amountMinor, row.currency),
  },
  {
    key: 'from',
    header: 'From',
    cell: (row) =>
      row.platform === null
        ? 'Gifts paid in together'
        : (row.source?.name ?? paymentPlatformLabels[row.platform]),
  },
  {
    key: 'reference',
    header: 'On the statement',
    cell: (row) => (row.reference === '' ? <None words="Not known" /> : row.reference),
  },
  { key: 'gifts', header: 'Gifts', align: 'end', cell: (row) => String(row.gifts) },
  {
    key: 'state',
    header: 'Where it stands',
    cell: (row) => (
      <span className="flex flex-col items-start gap-1">
        <Tag tone={depositTones[row.state]}>{depositStateLabels[row.state]}</Tag>
        {row.waiting > 0 && (
          <span className="text-sm text-muted">{count(row.waiting, 'payment')} to check</span>
        )}
      </span>
    ),
  },
];
