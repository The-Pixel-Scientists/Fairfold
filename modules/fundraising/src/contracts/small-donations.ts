// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Small donations in cash or by contactless card (ADR 0104). HMRC tops
// these up with no declaration, under the Gift Aid Small Donations Scheme:
// - a donation of up to £30, or a collection of many such donations;
// - up to £8,000 of them in a tax year;
// - no more than ten times the donations Gift Aid is claimed on in that year;
// - claimed within two years of the end of the tax year.
//
// The tax year is HMRC's, from 6 April, whatever year the charity keeps.
//
// The rules are HMRC's. We could not open its page when this was written, on
// 29 December 2026, and took them from summaries of it, so check them there:
// - https://www.gov.uk/claim-gift-aid/small-donations-scheme

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { fundraisingMessages, says } from './messages.ts';
import { dateSchema, timestampSchema } from './schemas.ts';
import { monthsAfter } from './years.ts';

/** The most one donation can be, in pence. */
export const SMALL_DONATION_MINOR = 30_00;

/** The most small donations claimed on in one tax year, in pence. */
export const SMALL_YEAR_MINOR = 8_000_00;

/** How many times the donations claimed on for Gift Aid in the year they can come to. */
export const SMALL_TIMES_GIFT_AID = 10;

/** Years after the end of a tax year that its small donations can still be claimed. */
export const SMALL_CLAIM_YEARS = 2;

/** A tax year by the calendar year it starts in: 2026 runs from 6 April 2026 to 5 April 2027. */
export const taxYearOf = (day: string): number =>
  Number(day.slice(0, 4)) - (day.slice(5) < '04-06' ? 1 : 0);

export const taxYearDays = (taxYear: number): { startsOn: string; endsOn: string } => ({
  startsOn: `${String(taxYear)}-04-06`,
  endsOn: `${String(taxYear + 1)}-04-05`,
});

/** The last day a tax year's small donations can be claimed. */
export const smallClaimBy = (taxYear: number): string =>
  monthsAfter(taxYearDays(taxYear).endsOn, 12 * SMALL_CLAIM_YEARS);

/** The tax years that can still be claimed on, latest first. */
export function openTaxYears(today: string): number[] {
  const years: number[] = [];
  for (let year = taxYearOf(today); smallClaimBy(year) >= today; year -= 1) years.push(year);
  return years;
}

/** The most that can be claimed on in a tax year, given the donations Gift Aid is claimed on in it. */
export const smallLimit = (giftAidMinor: number): number =>
  Math.min(SMALL_YEAR_MINOR, giftAidMinor * SMALL_TIMES_GIFT_AID);

/** Shares what is left to claim among gifts, earliest first. The last may be claimed on in part. */
export function shareSmall<T extends { readonly leftMinor: number }>(
  gifts: readonly T[],
  allowedMinor: number,
): (T & { readonly amountMinor: number })[] {
  let left = allowedMinor;
  return gifts.flatMap((gift) => {
    const amountMinor = Math.min(left, gift.leftMinor);
    left -= Math.max(0, amountMinor);
    return amountMinor > 0 ? [{ ...gift, amountMinor }] : [];
  });
}

const taxYearSchema = z.int().min(2000).max(2100);

export const smallYearSchema = z.object({
  taxYear: taxYearSchema,
  startsOn: dateSchema,
  endsOn: dateSchema,
  claimBy: dateSchema,
  /** Donations that count and are not yet claimed on in full. Those on the claim being made up are among them. */
  gifts: z.int(),
  eligibleMinor: z.int(),
  /** Those that would count once they have been paid in. */
  unbankedGifts: z.int(),
  unbankedMinor: z.int(),
  /** The donations Gift Aid is claimed on in the year. */
  giftAidMinor: z.int(),
  /** The most that can be claimed on in the year. */
  limitMinor: z.int(),
  /** What claims already sent were made on, less what was given back. */
  claimedMinor: z.int(),
  /** What the claim being made up is made on. */
  draftMinor: z.int(),
  /** What can be claimed on now, with what is on the claim being made up. */
  canClaimMinor: z.int(),
  taxMinor: z.int(),
});

export type SmallYear = z.infer<typeof smallYearSchema>;

export const smallDonationsSchema = z.object({
  /** Whether the organisation claims on them. */
  on: z.boolean(),
  /** The claim being made up, which they can go on, and when what is on it was last chosen (ADR 0089). */
  draft: z.object({ id: idSchema, number: z.int(), updatedAt: timestampSchema }).nullable(),
  /** Every tax year that can still be claimed on, latest first. */
  years: z.array(smallYearSchema),
});

export type SmallDonations = z.infer<typeof smallDonationsSchema>;

/** The tax years whose small donations are on a claim. None takes them all off. */
export const claimSmallDonationsSchema = z.strictObject({
  taxYears: z
    .array(taxYearSchema)
    .max(10, says(fundraisingMessages.smallYears))
    .refine((years) => new Set(years).size === years.length, says(fundraisingMessages.smallYears)),
});

export type ClaimSmallDonations = z.infer<typeof claimSmallDonationsSchema>;

/** One tax year's small donations on a claim. */
export const claimSmallYearSchema = z.object({
  taxYear: taxYearSchema,
  gifts: z.int(),
  donationsMinor: z.int(),
  /** Donations claimed on before and paid back since. */
  givenBackMinor: z.int(),
});

export type ClaimSmallYear = z.infer<typeof claimSmallYearSchema>;
