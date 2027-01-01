// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gift Aid (ADR 0075): a donor's declaration, whether tax can be claimed on
// a gift, and the claim a person sends to HMRC. Fairfold sends nothing. It
// works out what can be claimed, says why the rest cannot, and lays out the
// schedule HMRC asks for.
//
// The rules are HMRC's, read on 22 December 2026:
// - https://www.gov.uk/guidance/gift-aid-what-donations-charities-and-cascs-can-claim-on
// - https://www.gov.uk/guidance/gift-aid-declarations-claiming-tax-back-on-donations
// - https://www.gov.uk/guidance/schedule-spreadsheet-to-claim-back-tax-on-gift-aid-donations

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { fundraisingMessages, says } from './messages.ts';
import { claimSmallYearSchema } from './small-donations.ts';
import {
  amount,
  choice,
  dateSchema,
  day,
  line,
  optionalLine,
  pageSchema,
  paragraphs,
  REFERENCE_PATTERN,
  shaped,
  timestampSchema,
} from './schemas.ts';

/** Gift Aid is claimed on gifts of pounds. */
export const GIFT_AID_CURRENCY = 'GBP';

/** Years after the end of a financial year that a gift in it can still be claimed on. */
export const CLAIM_YEARS = 4;

/** Years before it was given that a declaration can reach back. */
export const DECLARATION_YEARS_BACK = 4;

/** Years after the end of the last financial year claimed for that the records are kept. */
export const KEEP_YEARS = 6;

/** The most lines HMRC takes in one schedule. */
export const SCHEDULE_LINES = 1000;

/** The basic rate of tax from each day it changed, latest first. */
const basicRates = [{ from: '2008-04-06', percent: 20 }] as const;

/** The basic rate a claim made on `day` uses. */
export const basicRateOn = (day: string): number =>
  (basicRates.find(({ from }) => day >= from) ?? basicRates[0]).percent;

/** What HMRC adds to gifts of `totalMinor`, rounded down to the penny. */
export const taxOn = (totalMinor: number, percent: number): number =>
  Math.floor((totalMinor * percent) / (100 - percent));

/** The most a donor can get back for a gift before it stops counting for Gift Aid. */
export const benefitLimit = (amountMinor: number): number =>
  Math.min(
    2_500_00,
    amountMinor <= 100_00
      ? Math.floor(amountMinor / 4)
      : 25_00 + Math.floor((amountMinor - 100_00) / 20),
  );

/** Why a person says Gift Aid can never be claimed on a gift. */
export const giftAidBars = [
  'payment',
  'raffle',
  'company',
  'behalf',
  'voucher',
  'conditions',
  'declined',
  'platform',
] as const;

export type GiftAidBar = (typeof giftAidBars)[number];

export const giftAidBarLabels: Readonly<Record<GiftAidBar, string>> = {
  payment: 'It paid for goods or services',
  raffle: 'It bought raffle or lottery tickets',
  company: 'It is a company’s money',
  behalf: 'It is other people’s money, passed on',
  voucher: 'It came through a charity account, a voucher or payroll giving',
  conditions: 'It may have to be paid back',
  declined: 'The donor said no to Gift Aid',
  platform: 'The giving site claims it for you',
};

/** Where a gift stands for Gift Aid. The first that fits, in this order. */
export const aidStandings = [
  'claimed',
  'drafted',
  'small',
  'ready',
  'undeclared',
  'unconfirmed',
  'benefit',
  'late',
  'barred',
  'none',
] as const;

export type AidStanding = (typeof aidStandings)[number];

export const aidStandingSchema = z.enum(aidStandings);

export const aidStandingLabels: Readonly<Record<AidStanding, string>> = {
  claimed: 'Claimed',
  drafted: 'On the next claim',
  small: 'Claimed as a small donation',
  ready: 'Ready to claim',
  undeclared: 'No declaration',
  unconfirmed: 'Declaration to confirm',
  benefit: 'The donor got too much back',
  late: 'Too late to claim',
  barred: 'Cannot be claimed',
  none: 'Does not apply',
};

/** What to do about each, for the ones that hold a gift up. */
export const aidStandingHelp: Readonly<Partial<Record<AidStanding, string>>> = {
  undeclared: 'Ask the donor for a declaration. One can cover gifts from the last four years.',
  unconfirmed:
    'Write to the donor to confirm what they agreed to, then enter the day you did. They have 30 days to change their mind.',
  benefit:
    'HMRC allows a quarter of a gift up to £100, and 5% of the rest, up to £2,500. Check what the donor got back.',
  late: 'A claim has to reach HMRC within four years of the end of the financial year the gift came in.',
  barred: 'Someone here said why when the gift was recorded.',
  none: 'It is from an organisation, from nobody named, left in a will, or not in pounds.',
};

export const declarationWays = ['paper', 'online', 'spoken'] as const;

export type DeclarationWay = (typeof declarationWays)[number];

export const declarationWayLabels: Readonly<Record<DeclarationWay, string>> = {
  paper: 'On paper',
  online: 'Online or by email',
  spoken: 'Spoken',
};

const UK_POSTCODE = /^[A-Z]{1,2}[0-9][0-9A-Z]? [0-9][A-Z]{2}$/;

/** A postcode as HMRC wants it: capital letters, with a space before the last three. */
export function tidyPostcode(value: string): string {
  const letters = value.toUpperCase().replaceAll(/\s+/g, '');
  return letters.length < 5 ? letters : `${letters.slice(0, -3)} ${letters.slice(-3)}`;
}

/** The donor as HMRC needs to know them. */
const identity = {
  title: optionalLine(20),
  firstName: line(35, fundraisingMessages.firstName),
  lastName: line(35, fundraisingMessages.lastName),
  house: line(40, fundraisingMessages.house),
  /** The rest of the address, on one line. */
  address: optionalLine(300),
  postcode: z
    .string()
    .trim()
    .overwrite(tidyPostcode)
    .refine((value) => UK_POSTCODE.test(value), says(fundraisingMessages.postcode))
    .nullable(),
  /** The donor's home is outside the United Kingdom, which HMRC counts the Channel Islands and the Isle of Man as. */
  overseas: z.boolean(),
};

const placed = <T extends { postcode: string | null; overseas: boolean }>(
  { postcode, overseas }: T,
  ctx: z.core.$RefinementCtx<T>,
) => {
  if ((postcode === null) === overseas) return;
  const message = overseas ? fundraisingMessages.overseasPostcode : fundraisingMessages.postcode;
  ctx.addIssue({ code: 'custom', path: ['postcode'], message, params: says(message).params });
};

export const declarationInputSchema = z
  .strictObject({
    donorId: idSchema,
    way: choice(declarationWays, fundraisingMessages.way),
    givenOn: day(fundraisingMessages.givenOn),
    /** The one gift it covers, or null with a first day. */
    giftId: idSchema.nullable(),
    /** The first day of the gifts it covers. */
    fromOn: day(fundraisingMessages.fromOn).nullable(),
    wording: paragraphs(4000).refine(
      (value) => value !== '',
      says(fundraisingMessages.declarationWording),
    ),
    ...identity,
    /** When a spoken declaration was confirmed to the donor in writing. */
    confirmedOn: day(fundraisingMessages.confirmedOn).nullable(),
  })
  .refine(({ giftId, fromOn }) => (giftId === null) !== (fromOn === null), {
    ...says(fundraisingMessages.covers),
    path: ['fromOn'],
  })
  .refine(
    ({ way, givenOn, confirmedOn }) =>
      confirmedOn === null || (way === 'spoken' && confirmedOn >= givenOn),
    { ...says(fundraisingMessages.confirmedOn), path: ['confirmedOn'] },
  )
  .superRefine(placed);

export type DeclarationInput = z.infer<typeof declarationInputSchema>;

/** A donor who moved or whose name was wrong, and when a spoken declaration was confirmed. */
export const declarationChangeSchema = z
  .strictObject({ ...identity, confirmedOn: day(fundraisingMessages.confirmedOn).nullable() })
  .superRefine(placed);

export type DeclarationChange = z.infer<typeof declarationChangeSchema>;

export const endDeclarationSchema = z.strictObject({
  endedOn: day(fundraisingMessages.endedOn),
});

export type EndDeclaration = z.infer<typeof endDeclarationSchema>;

export const declarationSchema = z.object({
  id: idSchema,
  donorId: idSchema,
  way: z.enum(declarationWays),
  givenOn: dateSchema,
  giftId: idSchema.nullable(),
  fromOn: dateSchema.nullable(),
  wording: z.string(),
  /** Null once its time was up and the name and address were removed. */
  person: z
    .object({
      title: z.string(),
      firstName: z.string(),
      lastName: z.string(),
      house: z.string(),
      address: z.string(),
      postcode: z.string().nullable(),
      overseas: z.boolean(),
    })
    .nullable(),
  confirmedOn: dateSchema.nullable(),
  endedOn: dateSchema.nullable(),
  /** Kept until this day whatever else is removed, because Gift Aid was claimed on it. */
  keepUntil: dateSchema.nullable(),
  recordedAt: timestampSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Declaration = z.infer<typeof declarationSchema>;

export const claimStatuses = ['draft', 'sent', 'settled'] as const;

export type ClaimStatus = (typeof claimStatuses)[number];

export const claimStatusLabels: Readonly<Record<ClaimStatus, string>> = {
  draft: 'Being made up',
  sent: 'Sent to HMRC',
  settled: 'Paid',
};

/** A claim's figures. The tax is what it asks for, after what it gives back. */
export const claimRowSchema = z.object({
  id: idSchema,
  number: z.int(),
  status: z.enum(claimStatuses),
  toOn: dateSchema,
  gifts: z.int(),
  donors: z.int(),
  donationsMinor: z.int(),
  /** The tax on gifts claimed before and since paid back. */
  adjustmentMinor: z.int(),
  /** Small donations on it, which need no declaration, less those it gives back. */
  smallMinor: z.int(),
  taxMinor: z.int(),
  sentOn: dateSchema.nullable(),
  settledOn: dateSchema.nullable(),
  receivedMinor: z.int().nullable(),
});

export type ClaimRow = z.infer<typeof claimRowSchema>;

export const claimLineSchema = z.object({
  id: idSchema,
  giftId: idSchema,
  donorId: idSchema,
  /** The donor as HMRC is told of them, or null once that was removed. */
  donor: z.string().nullable(),
  givenOn: dateSchema,
  donationMinor: z.int(),
  overseas: z.boolean(),
  /** A gift claimed before and since paid back. */
  givesBack: z.boolean(),
});

export type ClaimLine = z.infer<typeof claimLineSchema>;

export const CLAIM_LINES_PAGE_SIZE = 50;

export const claimQuerySchema = z.strictObject({ page: pageSchema });

/** A claim, with one page of what is on it. */
export const claimSchema = claimRowSchema.extend({
  ratePercent: z.int(),
  charityName: z.string(),
  firstGiftOn: dateSchema.nullable(),
  /** Lines whose donor lives outside the United Kingdom, which HMRC wants marked. */
  overseas: z.int(),
  hmrcReference: z.string().nullable(),
  note: z.string(),
  /** Its small donations, by tax year, latest first. */
  small: z.array(claimSmallYearSchema),
  lines: z.array(claimLineSchema),
  linesTotal: z.int(),
  page: z.int(),
  pageSize: z.int(),
  /** When its small donations were last chosen, or it last went a step on or back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Claim = z.infer<typeof claimSchema>;

export const claimInputSchema = z.strictObject({
  /** The last day of the gifts to claim on. */
  toOn: day(fundraisingMessages.claimTo),
});

export type ClaimInput = z.infer<typeof claimInputSchema>;

export const sentClaimSchema = z.strictObject({
  sentOn: day(fundraisingMessages.sentOn),
  hmrcReference: shaped(REFERENCE_PATTERN, fundraisingMessages.reference).nullable(),
  note: paragraphs(2000),
});

export type SentClaim = z.infer<typeof sentClaimSchema>;

export const settledClaimSchema = z.strictObject({
  settledOn: day(fundraisingMessages.settledOn),
  receivedMinor: amount(fundraisingMessages.received, 0),
  note: paragraphs(2000),
});

export type SettledClaim = z.infer<typeof settledClaimSchema>;

/** How a claim's gifts are laid out for HMRC. */
export const scheduleLayouts = ['gift', 'donor'] as const;

export type ScheduleLayout = (typeof scheduleLayouts)[number];

export const scheduleQuerySchema = z.strictObject({
  /** One line for each gift, or a donor's gifts in one financial year together. */
  layout: z.enum(scheduleLayouts).default('gift'),
});

/** One line of HMRC's schedule, each part as HMRC wants it written. */
export const scheduleLineSchema = z.object({
  title: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  house: z.string(),
  postcode: z.string(),
  /** `DD/MM/YY`. */
  date: z.string(),
  /** Pounds and pence, with no pound sign. */
  amount: z.string(),
});

export type ScheduleLine = z.infer<typeof scheduleLineSchema>;

export const claimScheduleSchema = z.object({
  number: z.int(),
  charityName: z.string(),
  firstGiftOn: dateSchema,
  totalMinor: z.int(),
  adjustmentMinor: z.int(),
  lines: z.array(scheduleLineSchema),
});

export type ClaimSchedule = z.infer<typeof claimScheduleSchema>;

/** A donor and their gifts as a claim holds them. */
export interface ClaimedGift {
  readonly donorId: string;
  readonly title: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly house: string;
  readonly postcode: string | null;
  readonly givenOn: string;
  readonly donationMinor: number;
}

/**
 * The lines of a schedule. HMRC takes a title of four characters at most,
 * so a longer one is left out; the name is enough. Gifts from one donor
 * may share a line, dated by the latest, where they fall in one financial
 * year, which `yearOf` says.
 */
export function scheduleLines(
  gifts: readonly ClaimedGift[],
  layout: ScheduleLayout,
  yearOf: (day: string) => string,
): ScheduleLine[] {
  const together = new Map<string, ClaimedGift>();
  gifts.forEach((gift, index) => {
    // A donor who moved between two gifts is on a line for each address.
    const key =
      layout === 'gift'
        ? String(index)
        : JSON.stringify([
            gift.donorId,
            yearOf(gift.givenOn),
            gift.firstName,
            gift.lastName,
            gift.house,
            gift.postcode,
          ]);
    const had = together.get(key);
    together.set(
      key,
      had === undefined
        ? gift
        : {
            ...gift,
            givenOn: gift.givenOn > had.givenOn ? gift.givenOn : had.givenOn,
            donationMinor: gift.donationMinor + had.donationMinor,
          },
    );
  });
  return [...together.values()].map((gift) => {
    const [year = '', month = '', on = ''] = gift.givenOn.split('-');
    return {
      title: gift.title.length > 4 ? '' : gift.title,
      firstName: gift.firstName,
      lastName: gift.lastName,
      house: gift.house,
      postcode: gift.postcode ?? '',
      date: `${on}/${month}/${year.slice(2)}`,
      amount: (gift.donationMinor / 100).toFixed(2),
    };
  });
}

/** What is ready to claim and what is held up, with every claim made. */
export const giftAidSchema = z.object({
  charityName: z.string(),
  ready: z.object({
    gifts: z.int(),
    donationsMinor: z.int(),
    taxMinor: z.int(),
    /** What has to be given back for gifts paid back since they were claimed. */
    adjustmentMinor: z.int(),
    /** The last day the oldest of them can be claimed. */
    claimBy: dateSchema.nullable(),
  }),
  held: z.array(
    z.object({
      standing: aidStandingSchema,
      gifts: z.int(),
      donors: z.int(),
      donationsMinor: z.int(),
      taxMinor: z.int(),
    }),
  ),
  declarations: z.object({ donors: z.int(), unconfirmed: z.int() }),
  claims: z.array(claimRowSchema),
});

export type GiftAid = z.infer<typeof giftAidSchema>;
