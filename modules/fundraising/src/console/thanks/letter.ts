// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A thank-you letter written from the organisation's own wording.

import {
  LANGUAGE,
  organisationFormats,
  type FormatCountry,
} from '@pixel-scientists/domain/platform';
import { fillLetter, MAX_LETTER_GIFTS } from '../../contracts/index.ts';
import type { LetterTemplate, Sum, ToThank } from '../../contracts/index.ts';
import { formatDate, money, sums } from '../words.ts';

export interface Draft {
  readonly subject: string;
  readonly body: string;
}

/** The gifts one letter can thank for. The rest stay on the list for the next. */
export const giftsThanked = (donor: ToThank): ToThank['gifts'] =>
  donor.gifts.slice(0, MAX_LETTER_GIFTS);

/** What the gifts come to, each currency on its own. */
export function givenIn(gifts: ToThank['gifts'], formats?: FormatCountry): string {
  const totals = new Map<string, Sum>();
  for (const { amountMinor, currency } of gifts) {
    const before = totals.get(currency)?.amountMinor ?? 0;
    totals.set(currency, { currency, amountMinor: before + amountMinor });
  }
  return sums([...totals.values()], formats) ?? money(0, 'GBP', formats);
}

export function writeLetter(template: LetterTemplate, donor: ToThank, organisation: string): Draft {
  const gifts = giftsThanked(donor);
  // The donor reads this, so it follows the organisation's formats, not the writer's.
  const formats = organisationFormats();
  const campaigns = new Set(gifts.flatMap(({ campaign }) => (campaign === null ? [] : [campaign])));
  const values = {
    donor: donor.donor.name,
    greeting: donor.greeting,
    amount: givenIn(gifts, formats),
    gifts: gifts
      .map((gift) =>
        [
          `${money(gift.amountMinor, gift.currency, formats)} on ${formatDate(gift.receivedOn, formats)}`,
          ...(gift.campaign === null ? [] : [gift.campaign]),
        ].join(', '),
      )
      .join('\n'),
    campaign: new Intl.ListFormat(LANGUAGE).format(campaigns),
    organisation,
  };
  return { subject: fillLetter(template.subject, values), body: fillLetter(template.body, values) };
}
