// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who may enter a round (#194, migration 0287): open to every organisation,
// or only to those invited, either one by one or because their expression of
// interest in another round was accepted. A round may also make an
// organisation that was not funded in the same programme wait some months
// before it applies again. An application shows the expression of interest
// it follows and the earlier application it resubmits, read from these
// rules and the applications themselves.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { MAX_REFEREES_WANTED, referenceMessages } from '../references/references.ts';

export const roundAccesses = ['open', 'invited'] as const;

export type RoundAccess = (typeof roundAccesses)[number];

/** Who applies to a round (#209): organisations, or individuals as themselves. */
export const roundApplicants = ['organisations', 'individuals'] as const;

export type RoundApplicants = (typeof roundApplicants)[number];

/** Whether a round for individuals asks for an organisation hosting the work. */
export const roundHosts = ['none', 'optional', 'required'] as const;

export type RoundHost = (typeof roundHosts)[number];

export const MAX_INVITATION_NOTE = 500;

export const entryMessages = {
  access: 'Choose who can apply.',
  interestRound: 'Choose another round of this programme, or none.',
  reapply: 'Enter a whole number of months from 1 to 120, or leave it empty.',
  note: `Keep the note to ${MAX_INVITATION_NOTE} characters, without hidden characters.`,
  organisation: 'Choose an organisation from your records.',
  invitedAlready: 'This organisation is already invited to this round.',
  revoked: 'This invitation was already withdrawn.',
  erased: 'This organisation has been merged or erased, so it cannot be invited.',
  applicants: 'Choose whether organisations or individuals apply.',
  individualsOpen: 'A round for individuals is open to everyone. Invitations name organisations.',
  host: 'Only a round for individuals asks for a host organisation.',
  hostRequired: 'Choose the organisation hosting your work.',
  applicantsFixed:
    'Applications to this round have started, so who applies cannot change. Open a new round instead.',
} as const;

/** What an applicant reads when a round refuses them for an earlier application. */
export const entryRefusals = {
  tooSoon: (from: string) =>
    `Your organisation was not funded by this programme recently, so it can apply again from ${from}.`,
  uninvited:
    'This round is only for organisations we invite, and yours is no longer invited, so this application cannot be submitted.',
} as const;

const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const rules = {
  access: z.enum(roundAccesses, { error: entryMessages.access }),
  reapplyAfterMonths: z
    .int({ error: entryMessages.reapply })
    .min(1, { error: entryMessages.reapply })
    .max(120, { error: entryMessages.reapply })
    .nullable(),
  /** Who applies (#209). Left out, organisations. */
  applicants: z.enum(roundApplicants, { error: entryMessages.applicants }).optional(),
  /** For a round for individuals, whether a host organisation is asked for. Left out, none. */
  host: z.enum(roundHosts).optional(),
  /** How many people each applicant names to give a reference (ADR 0117). Left out, none. */
  refereesWanted: z
    .int({ error: referenceMessages.wanted })
    .min(0, { error: referenceMessages.wanted })
    .max(MAX_REFEREES_WANTED, { error: referenceMessages.wanted })
    .optional(),
};

/** What the two schemas below both check. */
function agree(
  input: { access: RoundAccess; applicants?: string | undefined; host?: string | undefined },
  context: z.core.$RefinementCtx,
) {
  const individuals = input.applicants === 'individuals';
  if (individuals && input.access !== 'open') {
    context.addIssue({
      code: 'custom',
      path: ['access'],
      message: entryMessages.individualsOpen,
    });
  }
  if (!individuals && (input.host ?? 'none') !== 'none') {
    context.addIssue({ code: 'custom', path: ['host'], message: entryMessages.host });
  }
}

export const roundEntryInputSchema = z
  .strictObject({
    ...rules,
    /** The round of expressions of interest that feeds this one; null for none. */
    interestRoundId: idSchema.nullable(),
  })
  .superRefine(agree);

/** The same in a programme's set-up file, which names the round that feeds it by its place in the file. */
export const roundEntryFileSchema = z
  .strictObject({ ...rules, interestRound: z.int().nonnegative().nullable() })
  .superRefine(agree);

export type RoundEntryInput = z.infer<typeof roundEntryInputSchema>;

export const invitationInputSchema = z.strictObject({
  organisationId: idSchema,
  note: z
    .string()
    .trim()
    .max(MAX_INVITATION_NOTE, { error: entryMessages.note })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), { error: entryMessages.note })
    .default(''),
});

export type InvitationInput = z.input<typeof invitationInputSchema>;

const organisation = z.object({
  id: idSchema,
  /** Empty for an organisation whose name is gone, as after erasure. */
  name: z.string(),
  /** False once merged into another record or erased. */
  current: z.boolean(),
});

const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

export const invitationSchema = z.object({
  id: idSchema,
  organisation,
  note: z.string(),
  invitedAt: z.iso.datetime(),
  invitedBy: member,
  /** Null while it stands. */
  revokedAt: z.iso.datetime().nullable(),
  /** Whether the organisation has started an application in the round. */
  applied: z.boolean(),
});

export type Invitation = z.infer<typeof invitationSchema>;

/** An organisation invited because its expression of interest was accepted. */
export const interestInvitationSchema = z.object({
  organisation,
  /** The accepted expression of interest. */
  submissionId: idSchema,
  applied: z.boolean(),
});

export const roundEntrySchema = z.object({
  roundId: idSchema,
  /** When the rules last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
  access: z.enum(roundAccesses),
  applicants: z.enum(roundApplicants).optional(),
  host: z.enum(roundHosts).optional(),
  refereesWanted: z.int().optional(),
  interestRound: z.object({ id: idSchema, title: z.string() }).nullable(),
  reapplyAfterMonths: z.int().nullable(),
  invitations: z.array(invitationSchema),
  fromInterest: z.array(interestInvitationSchema),
  /** The rounds this one may be fed by: the programme's others. */
  roundChoices: z.array(z.object({ id: idSchema, title: z.string() })),
  /** Rounds this one feeds, as their expressions of interest. */
  feeds: z.array(z.object({ id: idSchema, title: z.string() })),
});

export type RoundEntry = z.infer<typeof roundEntrySchema>;

const linkedSubmission = z.object({
  id: idSchema,
  round: z.object({ id: idSchema, title: z.string() }),
  status: z.string(),
  /** The released outcome, where there is one. */
  outcome: z.string().nullable(),
  submittedAt: z.iso.datetime().nullable(),
});

/** How an application connects to the organisation's others in the programme. */
export const entryLinksSchema = z.object({
  /** The expression of interest it follows, where its round is fed by one. */
  interest: linkedSubmission.nullable(),
  /** The full application that followed it, where it is an expression of interest. */
  followedBy: linkedSubmission.nullable(),
  /** The organisation's latest earlier application in the programme that was not funded. */
  resubmissionOf: linkedSubmission.nullable(),
});

export type EntryLinks = z.infer<typeof entryLinksSchema>;

const manage = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
} as const;
const round = z.strictObject({ roundId: idSchema });
const responses = { 200: roundEntrySchema } as const;

export const getRoundEntry = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/rounds/:roundId/entry',
  summary: 'Read who may enter a round, and who is invited',
  params: round,
  responses,
});

export const setRoundEntry = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/rounds/:roundId/entry',
  summary: 'Set who may enter a round, the round that feeds it and when others may apply again',
  params: round,
  body: roundEntryInputSchema,
  responses,
});

export const inviteToRound = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/rounds/:roundId/invitations',
  summary: 'Invite an organisation to a round',
  params: round,
  body: invitationInputSchema,
  responses,
});

export const revokeInvitation = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/rounds/:roundId/invitations/:invitationId/revoke',
  summary: 'Withdraw an invitation to a round',
  params: z.strictObject({ roundId: idSchema, invitationId: idSchema }),
  responses,
});

export const getEntryLinks = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/submissions/:submissionId/entry-links',
  summary: 'Read the expression of interest and earlier application a submission follows',
  params: z.strictObject({ submissionId: idSchema }),
  responses: { 200: entryLinksSchema },
});

export const roundEntryRoutes = {
  getRoundEntry,
  setRoundEntry,
  inviteToRound,
  revokeInvitation,
  getEntryLinks,
} as const;
