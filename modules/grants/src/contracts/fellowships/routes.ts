// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fellowships (#119, migration 0403): what happens after a person is awarded
// one. Staff who can read submissions read them; staff who triage set them
// up and change them. The fellow reads their own in the portal.
//
// - A fellowship is an award in a programme of that kind. Its money is the
//   award's own payment schedule: laying out the stipend adds instalments
//   there, and Payments, variations and closeout work on them as on any.
// - Its first dates are set once. After that the end moves only through a
//   change (an extension, a return from a pause, an early end), which is
//   kept for good with the end date before and after.
// - Roles, review outcomes and reasons are keys whose words each funder sets.
// - Changes are audited with ids, keys and dates, never a review's note.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema, enteredDay } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { fellowshipStandings, stipendEvery } from './calendar.ts';
import type { FellowshipStanding } from './calendar.ts';

export const fellowshipRoleKeys = [
  'supervisor',
  'co_supervisor',
  'mentor',
  'host_contact',
] as const;
export type FellowshipRole = (typeof fellowshipRoleKeys)[number];

export const fellowshipOutcomeKeys = ['on_track', 'needs_support', 'concerns', 'complete'] as const;
export type FellowshipOutcome = (typeof fellowshipOutcomeKeys)[number];

export const fellowshipReasonKeys = [
  'agreed_leave',
  'more_time',
  'host_change',
  'working_pattern',
  'new_role',
  'other',
] as const;
export type FellowshipReason = (typeof fellowshipReasonKeys)[number];

export const fellowshipStandingSchema = z.enum(
  Object.keys(fellowshipStandings) as [FellowshipStanding, ...FellowshipStanding[]],
);

const day = z.iso.date();
/** A day a member enters, where `day` is one read back. */
const entered = enteredDay();
const named = z.object({ id: idSchema, title: z.string() });
const party = z.object({
  id: idSchema,
  /** Empty where the name is gone, as after erasure. */
  name: z.string(),
  /** False once merged into another record or erased. */
  current: z.boolean(),
});
const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

export const fellowshipPersonSchema = z.object({
  id: idSchema,
  person: party,
  role: z.string(),
  startsOn: day,
  endsOn: day.nullable(),
  /** When their place last changed (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});
export type FellowshipPerson = z.infer<typeof fellowshipPersonSchema>;

export const fellowshipReviewSchema = z.object({
  id: idSchema,
  title: z.string(),
  dueOn: day,
  overdue: z.boolean(),
  /** Planned for after the last day of a fellowship that has since been ended early. */
  calledOff: z.boolean(),
  held: z.object({ on: day, outcome: z.string(), note: z.string(), recordedBy: member }).nullable(),
});
export type FellowshipReview = z.infer<typeof fellowshipReviewSchema>;

export const fellowshipChangeKindSchema = z.enum(['extension', 'pause', 'return', 'early_end']);

export const fellowshipChangeKinds = {
  extension: 'Extended',
  pause: 'Paused',
  return: 'Came back',
  early_end: 'Ended early',
} as const satisfies Record<z.infer<typeof fellowshipChangeKindSchema>, string>;

export const fellowshipChangeSchema = z.object({
  id: idSchema,
  kind: fellowshipChangeKindSchema,
  reason: z.string(),
  effectiveOn: day,
  expectedBackOn: day.nullable(),
  endsOnBefore: day,
  endsOnAfter: day,
  recordedBy: member,
  recordedAt: z.iso.datetime(),
});
export type FellowshipChange = z.infer<typeof fellowshipChangeSchema>;

export const fellowshipDetailSchema = z.object({
  id: idSchema,
  title: z.string(),
  host: party.nullable(),
  startsOn: day,
  firstEndsOn: day,
  endsOn: day,
  timePercent: z.int(),
  cohort: z.string(),
  standing: fellowshipStandingSchema,
  people: z.array(fellowshipPersonSchema),
  /** Reviews still to hold first, by their due date; then those held, latest first. */
  reviews: z.array(fellowshipReviewSchema),
  /** Newest first. */
  changes: z.array(fellowshipChangeSchema),
});
export type FellowshipDetail = z.infer<typeof fellowshipDetailSchema>;

export const fellowshipViewSchema = z.object({
  submission: z.object({
    id: idSchema,
    fellow: party,
    programme: named,
    round: named,
  }),
  /** Whether the programme is a fellowship programme. Others have nothing to set up. */
  applies: z.boolean(),
  /** What to suggest when setting one up: the host the applicant named. */
  suggestedHost: party.nullable(),
  /** The stipend: the award, and what the payment schedule holds of it. */
  stipend: z.object({
    currency: currencySchema,
    awardMinor: z.int().nullable(),
    scheduledMinor: z.int(),
    paidMinor: z.int(),
    /** Instalments due after the fellowship's end and not paid. */
    afterEndMinor: z.int(),
    /** Whether staff may add instalments directly, or need a variation, or never may. */
    changes: z.enum(['directly', 'by_variation', 'never']),
  }),
  /** Null until staff set the fellowship up. */
  fellowship: fellowshipDetailSchema.nullable(),
  /** When the fellowship was set up or last changed, or when the application was begun (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});
export type FellowshipView = z.infer<typeof fellowshipViewSchema>;

export const fellowshipMessages = {
  notFellowship:
    'This programme is not a fellowship programme. Change its kind in Programmes to set one up.',
  notAwarded: 'A fellowship is set up once a decision awards it an amount.',
  notSetUp: 'Set the fellowship up first.',
  closed: 'This award is closed, so its fellowship takes no more changes.',
  endsAfterStarts: 'Enter an end date after the start date.',
  datesFixed:
    'The dates have already changed since the fellowship was set up. Record another change instead.',
  unknownHost: 'We could not find that organisation. Choose it again.',
  unknownPerson: 'We could not find that person. Choose them again.',
  personIsFellow: 'That is the fellow. Choose the person who supports them.',
  personTwice: 'That person already has this role on this fellowship.',
  stopsAfterStarts: 'Enter a last day on or after the day they started.',
  reviewHeld: 'That review has been held, so it cannot change.',
  heldInFuture: 'Enter a day that has already happened.',
  extendLater: 'Enter an end date after the current one.',
  endEarlier: 'Enter an end date before the current one, on or after the start.',
  outsideDates: 'Enter a day within the fellowship.',
  alreadyPaused: 'The fellowship is already paused. Record the return first.',
  notPaused: 'The fellowship is not paused, so there is no return to record.',
  returnLater: 'Enter a day after the pause began.',
  backLater: 'Enter a day after the pause begins.',
  alreadyEnded: 'The fellowship has ended early, so it takes no more changes.',
  beforeLastChange: 'Enter a day on or after the last change.',
  stipendAgreed:
    'The grantee has accepted the agreement, so instalments change through a variation.',
  stipendLeft: 'There is less than this left to schedule. Enter a smaller amount.',
  stipendTooSmall: 'That is too little to divide into so many instalments.',
  stipendTooMany: 'That makes more instalments than one award can hold. Pay less often.',
} as const;

const title = z.string().trim().max(200).default('');
const role = z.enum(fellowshipRoleKeys);

export const fellowshipInputSchema = z
  .strictObject({
    title,
    hostOrganisationId: idSchema.nullable().default(null),
    startsOn: entered,
    endsOn: entered,
    timePercent: z.int().min(1).max(100).default(100),
    /** Left empty, the year the fellowship starts. */
    cohort: z.string().trim().max(60).default(''),
  })
  .refine((input) => input.endsOn > input.startsOn, {
    error: fellowshipMessages.endsAfterStarts,
    path: ['endsOn'],
  });
export type FellowshipInput = z.input<typeof fellowshipInputSchema>;

export const fellowshipPersonInputSchema = z.strictObject({
  personId: idSchema,
  role,
  /** Left out, the day the fellowship starts. */
  startsOn: entered.optional(),
});
export type FellowshipPersonInput = z.input<typeof fellowshipPersonInputSchema>;

export const fellowshipPersonChangeSchema = z.strictObject({
  role,
  startsOn: entered,
  endsOn: entered.nullable(),
});
export type FellowshipPersonChange = z.input<typeof fellowshipPersonChangeSchema>;

export const fellowshipReviewsInputSchema = z.strictObject({
  reviews: z
    .array(z.strictObject({ title: z.string().trim().min(1).max(200), dueOn: entered }))
    .min(1)
    .max(40),
});
export type FellowshipReviewsInput = z.input<typeof fellowshipReviewsInputSchema>;

export const fellowshipReviewOutcomeSchema = z.strictObject({
  heldOn: entered,
  outcome: z.enum(fellowshipOutcomeKeys),
  note: z.string().trim().max(4000).default(''),
});
export type FellowshipReviewOutcome = z.input<typeof fellowshipReviewOutcomeSchema>;

const reason = z.enum(fellowshipReasonKeys);

export const fellowshipChangeInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('extension'), reason, endsOn: entered }),
  z.strictObject({
    kind: z.literal('pause'),
    reason,
    effectiveOn: entered,
    expectedBackOn: entered.nullable().default(null),
  }),
  z.strictObject({
    kind: z.literal('return'),
    reason,
    effectiveOn: entered,
    /** The end once the fellow is back: usually later by the length of the pause. */
    endsOn: entered,
  }),
  z.strictObject({ kind: z.literal('early_end'), reason, endsOn: entered }),
]);
export type FellowshipChangeInput = z.input<typeof fellowshipChangeInputSchema>;

export const stipendInputSchema = z.strictObject({
  totalMinor: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
  firstOn: entered,
  everyMonths: z.literal(Object.keys(stipendEvery).map(Number) as [1, 3, 4, 6, 12]),
});
export type StipendInput = z.input<typeof stipendInputSchema>;

/** One fellowship in the list, or an award in a fellowship programme waiting to be set up. */
export const fellowshipRowSchema = z.object({
  submissionId: idSchema,
  fellow: z.string(),
  title: z.string(),
  host: z.string().nullable(),
  programme: named,
  round: named,
  cohort: z.string().nullable(),
  standing: fellowshipStandingSchema.nullable(),
  startsOn: day.nullable(),
  endsOn: day.nullable(),
  /** The first review not yet held. */
  nextReview: z.object({ dueOn: day, overdue: z.boolean() }).nullable(),
  /** Set while paused and past the day the fellow was expected back. */
  lateBack: z.boolean(),
});
export type FellowshipRow = z.infer<typeof fellowshipRowSchema>;

export const FELLOWSHIP_PAGE_SIZE = 50;

/** What needs doing across fellowships, each a filter on the list. */
export const fellowshipNeeds = {
  set_up: 'To set up',
  review_overdue: 'Review overdue',
  late_back: 'Past the expected return',
  ending: 'Ending within 90 days',
} as const;
export type FellowshipNeed = keyof typeof fellowshipNeeds;

export const fellowshipQuerySchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  programme: idSchema.optional(),
  cohort: z.string().trim().max(60).optional(),
  standing: fellowshipStandingSchema.optional(),
  need: z.enum(Object.keys(fellowshipNeeds) as [FellowshipNeed, ...FellowshipNeed[]]).optional(),
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,3}$/)
    .optional(),
  all: z.literal('yes').optional(),
});
export type FellowshipQuery = z.infer<typeof fellowshipQuerySchema>;

/** One cohort: how many fellows started together, and how they got on. */
export const fellowshipCohortSchema = z.object({
  cohort: z.string(),
  fellows: z.int(),
  upcoming: z.int(),
  /** Under way or paused. */
  current: z.int(),
  finished: z.int(),
  endedEarly: z.int(),
  /** How many had their end date moved later. */
  extended: z.int(),
  hosts: z.int(),
});
export type FellowshipCohort = z.infer<typeof fellowshipCohortSchema>;

export const fellowshipListSchema = z.object({
  /** Whether the funder has a fellowship programme at all. */
  hasProgramme: z.boolean(),
  totals: z.object({
    current: z.int(),
    paused: z.int(),
    upcoming: z.int(),
    ended: z.int(),
    needs: z.object({
      set_up: z.int(),
      review_overdue: z.int(),
      late_back: z.int(),
      ending: z.int(),
    }),
  }),
  /** Every cohort of the programme chosen, or of all, newest first. */
  cohorts: z.array(fellowshipCohortSchema),
  programmes: z.array(named),
  fellowships: z.array(fellowshipRowSchema),
  matching: z.int(),
  page: z.int(),
  pages: z.int(),
});
export type FellowshipList = z.infer<typeof fellowshipListSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;
const change = { ...read, permission: 'grants.applications.triage' } as const;

const submission = z.strictObject({ submissionId: idSchema });
const base = '/console/submissions/:submissionId/fellowship';
const answers = { responses: { 200: fellowshipViewSchema } } as const;

export const listFellowships = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fellowships',
  summary: 'List fellowships, with what needs doing and each cohort over the years',
  query: fellowshipQuerySchema,
  responses: { 200: fellowshipListSchema },
});

export const getFellowship = defineRoute({
  ...read,
  method: 'GET',
  path: base,
  summary: "Show an award's fellowship: its host, dates, people, reviews, changes and stipend",
  params: submission,
  ...answers,
});

export const setFellowship = defineRoute({
  ...change,
  method: 'PUT',
  path: base,
  refusesStale: true,
  summary: 'Set up a fellowship, or change its host, title, hours, cohort or first dates',
  params: submission,
  body: fellowshipInputSchema,
  ...answers,
});

export const addFellowshipPerson = defineRoute({
  ...change,
  method: 'POST',
  path: `${base}/people`,
  summary: 'Add a supervisor, mentor or other person who supports the fellow',
  params: submission,
  body: fellowshipPersonInputSchema,
  ...answers,
});

const onePerson = z.strictObject({ submissionId: idSchema, fellowshipPersonId: idSchema });

export const changeFellowshipPerson = defineRoute({
  ...change,
  method: 'PUT',
  path: `${base}/people/:fellowshipPersonId`,
  refusesStale: true,
  summary: "Change a supporter's role or the days they started and stopped",
  params: onePerson,
  body: fellowshipPersonChangeSchema,
  ...answers,
});

export const removeFellowshipPerson = defineRoute({
  ...change,
  method: 'DELETE',
  path: `${base}/people/:fellowshipPersonId`,
  summary: 'Remove a supporter added by mistake',
  params: onePerson,
  ...answers,
});

export const planFellowshipReviews = defineRoute({
  ...change,
  method: 'POST',
  path: `${base}/reviews`,
  summary: 'Plan one or more progress reviews',
  params: submission,
  body: fellowshipReviewsInputSchema,
  ...answers,
});

const oneReview = z.strictObject({ submissionId: idSchema, fellowshipReviewId: idSchema });

export const recordFellowshipReview = defineRoute({
  ...change,
  method: 'POST',
  path: `${base}/reviews/:fellowshipReviewId/outcome`,
  summary: 'Record that a progress review was held, and what it found',
  params: oneReview,
  body: fellowshipReviewOutcomeSchema,
  ...answers,
});

export const removeFellowshipReview = defineRoute({
  ...change,
  method: 'DELETE',
  path: `${base}/reviews/:fellowshipReviewId`,
  summary: 'Remove a planned review that has not been held',
  params: oneReview,
  ...answers,
});

export const changeFellowship = defineRoute({
  ...change,
  method: 'POST',
  path: `${base}/changes`,
  summary: 'Extend, pause, resume or end a fellowship early',
  params: submission,
  body: fellowshipChangeInputSchema,
  ...answers,
});

export const layOutStipend = defineRoute({
  ...change,
  method: 'POST',
  path: `${base}/stipend`,
  summary: "Add equal stipend instalments to the award's payment schedule",
  params: submission,
  body: stipendInputSchema,
  ...answers,
});

/**
 * What the fellow sees: who hosts and supports them, their dates, when they
 * are next reviewed and how each past review came out. Staff's notes and the
 * reason for a change stay with staff.
 */
export const ownFellowshipSchema = z.object({
  title: z.string(),
  host: z.string().nullable(),
  startsOn: day,
  endsOn: day,
  firstEndsOn: day,
  timePercent: z.int(),
  cohort: z.string(),
  standing: fellowshipStandingSchema,
  expectedBackOn: day.nullable(),
  people: z.array(z.object({ name: z.string(), role: z.string() })),
  reviews: z.array(
    z.object({
      title: z.string(),
      dueOn: day,
      heldOn: day.nullable(),
      outcome: z.string().nullable(),
      calledOff: z.boolean(),
    }),
  ),
  /** The last change to its dates, without the reason, which stays with staff. */
  latestChange: z
    .object({
      kind: fellowshipChangeKindSchema,
      effectiveOn: day,
      expectedBackOn: day.nullable(),
      endsOnBefore: day,
      endsOnAfter: day,
    })
    .nullable(),
});
export type OwnFellowship = z.infer<typeof ownFellowshipSchema>;

export const getOwnFellowship = defineRoute({
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
  method: 'GET',
  path: '/portal/applications/:applicationId/fellowship',
  summary: 'Show the fellow their own fellowship, or nothing where the award is not one',
  params: z.strictObject({ applicationId: idSchema }),
  responses: { 200: z.object({ fellowship: ownFellowshipSchema.nullable() }) },
});

export const fellowshipRoutes = {
  listFellowships,
  getFellowship,
  setFellowship,
  addFellowshipPerson,
  changeFellowshipPerson,
  removeFellowshipPerson,
  planFellowshipReviews,
  recordFellowshipReview,
  removeFellowshipReview,
  changeFellowship,
  layOutStipend,
  getOwnFellowship,
} as const;
