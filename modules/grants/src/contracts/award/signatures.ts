// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Agreements that more than one person signs (ADR 0121, migration 0540).
//
// - An agreement says how many people at the grantee's organisation must sign
//   it, from one to ten, set while it is a draft. A new one takes the
//   organisation's own number, which is one until it changes it.
// - Each signs in to the portal as themselves: the applicant, or a colleague
//   the applicant lets submit. Nobody counts twice.
// - It is accepted, and its payments can go, only once enough have signed.
// - A signature is given to what the signer was shown: the terms, the award,
//   its dates, payments and conditions. If any of those changes before the
//   last person signs, the signatures already given stop counting, and those
//   people are asked again.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { awardMessages, says } from './messages.ts';

/** The most people one agreement can ask to sign it. */
export const MAX_SIGNATURES = 10;

export const MAX_SIGNER_ROLE = 100;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** How many people must sign an agreement. */
export const signaturesNeededSchema = z
  .int(says(awardMessages.signaturesNeeded))
  .refine((value) => value >= 1 && value <= MAX_SIGNATURES, says(awardMessages.signaturesNeeded));

/** A signer's role at their organisation, as they give it. */
export const signerRoleSchema = z
  .string()
  .trim()
  .refine((value) => value.length <= MAX_SIGNER_ROLE, {
    ...says(awardMessages.signerRoleTooLong),
    abort: true,
  })
  .refine((value) => !HIDDEN.test(value), says(awardMessages.lineBreaks));

export const agreementSignatureSchema = z.object({
  id: idSchema,
  /** Their name the day they signed, or their email address where they had none; null once erased. */
  name: z.string().nullable(),
  /** Their role at the organisation as they gave it; empty where they were not asked. */
  role: z.string(),
  signedAt: z.iso.datetime(),
  /** Whether it still counts: false once what they signed has changed since. */
  counts: z.boolean(),
  /** The SHA-256 of what they signed, in hex. */
  fingerprint: z.string().default(''),
});

export type AgreementSignature = z.infer<typeof agreementSignatureSchema>;

/** An offer of the agreement before the one that stands: what it said, and who signed it. */
export const earlierOfferSchema = z.object({
  /** Which offer it was, from 1. */
  offer: z.int(),
  terms: z.string(),
  signaturesNeeded: z.int(),
  offeredAt: z.iso.datetime(),
  signatures: z.array(agreementSignatureSchema),
});

export type EarlierOffer = z.infer<typeof earlierOfferSchema>;

/** The payment a condition holds back, by its place in the schedule. */
export const heldPaymentSchema = z.object({
  number: z.int(),
  dueOn: z.iso.date(),
  amountMinor: z.int(),
});

export type HeldPayment = z.infer<typeof heldPaymentSchema>;

/** A condition as it stood when the agreement was signed. */
export const signedConditionSchema = z.object({
  title: z.string(),
  /** Null where it held back every payment. */
  payment: heldPaymentSchema.nullable(),
  /** The progress report whose acceptance met it, by its title. */
  report: z.string().nullable(),
  /** The day that report was due, which tells two of one title apart. */
  reportDueOn: z.iso.date().nullable().default(null),
});

export type SignedCondition = z.infer<typeof signedConditionSchema>;

/** The part of an agreement that says who signs it. */
export const signingShape = {
  signaturesNeeded: z.int().default(1),
  /** Who has signed the offer that stands, the first first. */
  signatures: z.array(agreementSignatureSchema).default([]),
  /** Signatures that were ended by a change, or by taking back the offer, the first first. */
  earlier: z.array(agreementSignatureSchema).default([]),
  /** What each offer that was taken back said, the latest first (#1075). */
  earlierOffers: z.array(earlierOfferSchema).default([]),
  /**
   * The conditions it was accepted with, where the award has others now, or one
   * that holds back another payment or is met another way; null where it does not.
   */
  conditionsSigned: z.array(signedConditionSchema).nullable().default(null),
  /** Whether what was signed was kept: false for one accepted before Fairfold did. */
  conditionsKept: z.boolean().default(true),
};

/** How many more people must sign before the agreement is accepted. */
export const signaturesToCome = (agreement: {
  readonly signaturesNeeded: number;
  readonly signatures: readonly Pick<AgreementSignature, 'counts'>[];
}): number =>
  Math.max(
    0,
    agreement.signaturesNeeded - agreement.signatures.filter(({ counts }) => counts).length,
  );

export const signingSettingInputSchema = z.strictObject({
  signaturesNeeded: signaturesNeededSchema,
});

export type SigningSettingInput = z.input<typeof signingSettingInputSchema>;

export const signingSettingSchema = z.strictObject({
  signaturesNeeded: z.int(),
  /** When it was last saved; null while it is what ships. */
  updatedAt: z.iso.datetime().nullable(),
});

export type SigningSetting = z.infer<typeof signingSettingSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

export const getSigningSetting = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/agreement-signing',
  summary: 'Read how many people sign a new grant agreement',
  responses: { 200: signingSettingSchema },
});

export const setSigningSetting = defineRoute({
  ...read,
  permission: 'grants.programmes.manage',
  method: 'PUT',
  refusesStale: true,
  path: '/console/agreement-signing',
  summary: 'Change how many people sign a new grant agreement',
  body: signingSettingInputSchema,
  responses: { 200: signingSettingSchema },
});
