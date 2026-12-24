// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The gifts and the supporters as a spreadsheet, with every row the filters
// found and not only the page on the screen.

import { isCurrency, minorDigitsOf } from '@pixel-scientists/domain/platform';
import type { ListCsv } from '@pixel-scientists/ui';

import { aidStandingLabels, voidReasonLabels } from '../contracts/index.ts';
import type { GiftList, SupporterList } from '../contracts/index.ts';

/** An amount as a spreadsheet adds up, with the pence and no sign for the currency. */
function plain(amountMinor: number, currency: string): string {
  const digits = isCurrency(currency) ? minorDigitsOf(currency) : 2;
  return (amountMinor / 10 ** digits).toFixed(digits);
}

const answer = (yes: boolean | null): string => (yes === null ? '' : yes ? 'Yes' : 'No');

export const giftsCsv = ({ gifts }: GiftList): ListCsv => ({
  heading: [
    'Came in',
    'From',
    'Amount',
    'Currency',
    'Paid by',
    'Reference',
    'Campaign',
    'Fund',
    'Gift Aid',
    'Thanked',
    'Taken out',
  ],
  rows: gifts.map((gift) => [
    gift.receivedOn,
    gift.donor?.name ?? gift.estate?.name ?? '',
    plain(gift.amountMinor, gift.currency),
    gift.currency,
    gift.method.label,
    gift.reference,
    gift.campaign?.name,
    gift.fund?.name,
    aidStandingLabels[gift.aid],
    answer(gift.thanked),
    gift.voidReason === null ? '' : voidReasonLabels[gift.voidReason],
  ]),
});

export const supportersCsv = ({ supporters, currency }: SupporterList): ListCsv => ({
  heading: [
    'Supporter',
    'Kind',
    `Given in all (${currency})`,
    'Gifts',
    `This financial year (${currency})`,
    'Latest gift',
    'Gives regularly',
    'Gift Aid declaration',
    'May email appeals',
  ],
  rows: supporters.map((row) => [
    row.supporter.name,
    row.supporter.kind === 'person' ? 'Person' : 'Organisation',
    plain(row.givenMinor, currency),
    row.gifts,
    plain(row.thisYearMinor, currency),
    row.lastGiftOn,
    answer(row.regular),
    answer(row.supporter.kind === 'person' ? row.declared : null),
    answer(row.mayEmail),
  ]),
});
