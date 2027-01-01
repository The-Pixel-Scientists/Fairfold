// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own side, on the portal, under one permission through
// `own_person`: joining, what they owe and have paid, renewing, leaving,
// events, their professional development, and their line in the directory.
// Someone may hold a membership of their own and look after an
// organisation's; every read starts from the session's person, and never
// from an id alone. Nobody here sees staff's notes or another member's
// record beyond what that member put in the directory.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { attendanceStatuses } from '@pixel-scientists/engage/contracts';
import { z } from 'zod';

import {
  activityInputSchema,
  developmentYearQuerySchema,
  developmentYearSchema,
  evidenceSchema,
  goalInputSchema,
  planInputSchema,
  reviewStatuses,
} from './development.ts';
import {
  directoryEntryInputSchema,
  directoryPageSchema,
  directoryQuerySchema,
} from './directory.ts';
import {
  applicationKinds,
  applicationStatuses,
  leavingSchema,
  MAX_MESSAGE,
  partyKinds,
  standings,
  termSchema,
} from './members.ts';
import { chargeSummarySchema } from './money.ts';
import { countSchema, daySchema, namedSchema, paragraphs, timestampSchema } from './schemas.ts';
import { directoryKinds } from './settings.ts';

/** A grade someone may apply for, and what it costs them. */
export const gradeOnOfferSchema = z.object({
  id: idSchema,
  name: z.string(),
  who: z.enum(['person', 'organisation', 'either']),
  summary: z.string(),
  criteria: z.string(),
  postNominals: z.string(),
  priceMinor: countSchema,
  joiningMinor: countSchema,
  months: z.int().nullable(),
});

export type GradeOnOffer = z.infer<typeof gradeOnOfferSchema>;

const myChargeSchema = chargeSummarySchema.omit({ member: true });

export type MyCharge = z.infer<typeof myChargeSchema>;

const myApplicationSchema = z.object({
  id: idSchema,
  kind: z.enum(applicationKinds),
  grade: z.string(),
  status: z.enum(applicationStatuses),
  sentAt: timestampSchema,
  decidedAt: timestampSchema.nullable(),
  words: z.string(),
});

/** One membership the caller holds or looks after. */
export const myMembershipSchema = z.object({
  id: idSchema,
  kind: z.enum(partyKinds),
  name: z.string().nullable(),
  number: z.string().nullable(),
  standing: z.enum(standings),
  grade: namedSchema,
  postNominals: z.string(),
  joinedOn: daySchema.nullable(),
  endsOn: daySchema.nullable(),
  forLife: z.boolean(),
  /** The last day they keep what members get, once their term has ended. */
  graceUntil: daySchema.nullable(),
  /** Whether they can renew now, and what it costs. Null while there is nothing to renew. */
  renewal: z.object({ priceMinor: countSchema }).nullable(),
  /** Their latest application, while it is waiting or was answered in the last three months. */
  application: myApplicationSchema.nullable(),
  /** What is still to pay, soonest due first, and the last two years of what was settled. */
  owed: z.array(myChargeSchema),
  settled: z.array(myChargeSchema),
  terms: z.array(termSchema),
  canChangeGrade: z.boolean(),
  canLeave: z.boolean(),
  leaving: leavingSchema,
  /** Whether they can download a certificate now. */
  certificate: z.boolean(),
  /** Their line in the directory, or null where the organisation has none. */
  directory: z
    .strictObject({
      ...directoryEntryInputSchema.shape,
      /** When it last changed (ADR 0089), or null before they have saved one. */
      updatedAt: timestampSchema.nullable(),
    })
    .nullable(),
});

export type MyMembership = z.infer<typeof myMembershipSchema>;

export const myMembershipsSchema = z.object({
  setUp: z.boolean(),
  intro: z.string(),
  payWords: z.string(),
  currency: z.string(),
  today: daySchema,
  memberships: z.array(myMembershipSchema),
  directoryFor: z.enum(directoryKinds),
  /** Whether the caller may look through the members' directory. */
  canSearchDirectory: z.boolean(),
  interests: z.array(namedSchema),
  leavingReasons: z.array(namedSchema),
  /** Whether they can log professional development, and a review waiting for them. */
  development: z.boolean(),
  review: z
    .object({
      id: idSchema,
      title: z.string(),
      words: z.string(),
      replyBy: daySchema,
      status: z.enum(reviewStatuses),
      answer: z.string(),
      year: z.int(),
    })
    .nullable(),
});

export type MyMemberships = z.infer<typeof myMembershipsSchema>;

/** Who the caller could join as, and what a grade asks for first. */
export const joinStateSchema = z.object({
  currency: z.string(),
  intro: z.string(),
  grades: z.array(gradeOnOfferSchema),
  /** The caller, then each organisation the shared record says they are a contact of. */
  parties: z.array(
    z.object({
      kind: z.enum(partyKinds),
      /** Null for the caller themselves. */
      organisationId: idSchema.nullable(),
      name: z.string().nullable(),
      /** Why they cannot apply now: they are waiting for an answer, or hold a grade already. */
      state: z.enum(['free', 'waiting', 'member']),
      gradeId: idSchema.nullable(),
    }),
  ),
});

export type JoinState = z.infer<typeof joinStateSchema>;

/** One grade's own form: which to answer, and whether the caller has. */
export const gradeStateSchema = z.object({
  grade: gradeOnOfferSchema,
  formId: idSchema.nullable(),
  answered: z.boolean(),
});

export type GradeState = z.infer<typeof gradeStateSchema>;

export const joinInputSchema = z.strictObject({
  gradeId: idSchema,
  /** Null to join as themselves. */
  organisationId: idSchema.nullable(),
  message: paragraphs(MAX_MESSAGE),
});

export type JoinInput = z.infer<typeof joinInputSchema>;

export const leaveMineSchema = z.strictObject({ reasonId: idSchema.nullable() });

export type LeaveMine = z.infer<typeof leaveMineSchema>;

const myPlaceSchema = z.object({
  bookingId: idSchema,
  memberId: idSchema,
  /** The organisation it was booked through, or null for their own membership. */
  organisation: z.string().nullable(),
  attendance: z.enum(attendanceStatuses).nullable(),
  charge: myChargeSchema.nullable(),
  canCancel: z.boolean(),
  /** Whether it is in their development record already, and whether it can be added. */
  logged: z.boolean(),
  canLog: z.boolean(),
});

export type MyPlace = z.infer<typeof myPlaceSchema>;

export const myEventSchema = z.object({
  id: idSchema,
  title: z.string(),
  kind: z.string(),
  startsOn: daySchema,
  endsOn: daySchema.nullable(),
  startsTime: z.string().nullable(),
  endsTime: z.string().nullable(),
  place: z.string(),
  description: z.string(),
  closesOn: daySchema.nullable(),
  cancelled: z.boolean(),
  over: z.boolean(),
  /** How many places are left, or null for no limit. */
  placesLeft: countSchema.nullable(),
  /** What it costs each membership the caller could book through. Empty when they cannot. */
  bookAs: z.array(
    z.object({ memberId: idSchema, name: z.string().nullable(), priceMinor: countSchema }),
  ),
  mine: myPlaceSchema.nullable(),
  /** What someone with a place reads. Empty for anyone else. */
  joiningWords: z.string(),
});

export type MyEvent = z.infer<typeof myEventSchema>;

export const myEventsSchema = z.object({
  currency: z.string(),
  coming: z.array(myEventSchema),
  past: z.array(myEventSchema),
});

export type MyEvents = z.infer<typeof myEventsSchema>;

export const bookMineSchema = z.strictObject({ memberId: idSchema });

export type BookMine = z.infer<typeof bookMineSchema>;

export const myDevelopmentSchema = z.object({
  year: developmentYearSchema,
  /** Every year they can read, newest first, by the year it starts in. */
  years: z.array(z.int()),
  yearNow: z.int(),
  kinds: z.array(namedSchema),
  today: daySchema,
  /** Whether they may still change this year's record. */
  open: z.boolean(),
});

export type MyDevelopment = z.infer<typeof myDevelopmentSchema>;

const own = {
  audience: 'portal',
  module: 'membership',
  permission: 'membership.own.manage',
  scope: 'own_person',
} as const;
const mine = { params: z.strictObject({ memberId: idSchema }) } as const;
const event = { params: z.strictObject({ eventId: idSchema }) } as const;
const goal = { params: z.strictObject({ goalId: idSchema }) } as const;
const activity = { params: z.strictObject({ activityId: idSchema }) } as const;
const file = { params: z.strictObject({ activityId: idSchema, fileId: idSchema }) } as const;
const year = { query: developmentYearQuerySchema } as const;

export const getMyMemberships = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/membership',
  summary: "Read the caller's own membership, and those of organisations they look after",
  responses: { 200: myMembershipsSchema },
});

export const getJoinState = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/membership/joining',
  summary: 'Read the grades on offer and who the caller could join as',
  responses: { 200: joinStateSchema },
});

export const getGradeState = defineRoute({
  ...own,
  params: z.strictObject({ gradeId: idSchema }),
  method: 'GET',
  path: '/portal/membership/grades/:gradeId',
  summary: 'Read what a grade asks for before the caller applies',
  responses: { 200: gradeStateSchema },
});

export const applyForMembership = defineRoute({
  ...own,
  method: 'POST',
  path: '/portal/membership/applications',
  summary: 'Apply to join, or to change grade, with the answers already sent to its form',
  body: joinInputSchema,
  responses: { 200: myMembershipsSchema },
});

export const withdrawMyMembershipApplication = defineRoute({
  ...own,
  ...mine,
  method: 'DELETE',
  path: '/portal/membership/:memberId/application',
  summary: 'Withdraw an application that is waiting for an answer',
  responses: { 200: myMembershipsSchema },
});

export const renewMyMembership = defineRoute({
  ...own,
  ...mine,
  method: 'POST',
  path: '/portal/membership/:memberId/renewal',
  summary: 'Renew for another term, which asks for its price if it has one',
  responses: { 200: myMembershipsSchema },
});

export const leaveMyMembership = defineRoute({
  ...own,
  ...mine,
  method: 'POST',
  path: '/portal/membership/:memberId/leaving',
  summary: 'Leave',
  body: leaveMineSchema,
  responses: { 200: myMembershipsSchema },
});

export const downloadMyCertificate = defineRoute({
  ...own,
  ...mine,
  method: 'GET',
  path: '/portal/membership/:memberId/certificate',
  summary: 'Download a certificate of membership, made as the record stands',
  responses: { 200: { raw: ['application/pdf'] } },
});

export const saveMyDirectoryEntry = defineRoute({
  ...own,
  ...mine,
  method: 'PUT',
  refusesStale: true,
  path: '/portal/membership/:memberId/directory',
  summary: 'Change what the directory says, or come out of it',
  body: directoryEntryInputSchema,
  responses: { 200: myMembershipsSchema },
});

export const searchMembersDirectory = defineRoute({
  ...own,
  method: 'POST',
  path: '/portal/membership/directory/search',
  summary: 'Look through the members who chose to be found, the search in the body',
  body: directoryQuerySchema,
  responses: { 200: directoryPageSchema },
});

export const listMyEvents = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/membership/events',
  summary: "List members' events to come, and those the caller has been to",
  responses: { 200: myEventsSchema },
});

export const bookMyPlace = defineRoute({
  ...own,
  ...event,
  method: 'POST',
  path: '/portal/membership/events/:eventId/place',
  summary: 'Take a place at an event',
  body: bookMineSchema,
  responses: { 200: myEventsSchema },
});

export const cancelMyPlace = defineRoute({
  ...own,
  ...event,
  method: 'DELETE',
  path: '/portal/membership/events/:eventId/place',
  summary: 'Give up a place at an event',
  responses: { 200: myEventsSchema },
});

export const getMyDevelopment = defineRoute({
  ...own,
  ...year,
  method: 'GET',
  path: '/portal/membership/development',
  summary: "Read the caller's own plan and activity for a year",
  responses: { 200: myDevelopmentSchema },
});

export const saveMyPlan = defineRoute({
  ...own,
  ...year,
  method: 'PUT',
  refusesStale: true,
  path: '/portal/membership/development/plan',
  summary: "Change the caller's plan for a year",
  body: planInputSchema,
  responses: { 200: myDevelopmentSchema },
});

export const addMyGoal = defineRoute({
  ...own,
  ...year,
  method: 'POST',
  path: '/portal/membership/development/goals',
  summary: "Add a goal to the caller's plan for a year",
  body: goalInputSchema,
  responses: { 200: myDevelopmentSchema },
});

export const saveMyGoal = defineRoute({
  ...own,
  ...goal,
  method: 'PUT',
  refusesStale: true,
  path: '/portal/membership/development/goals/:goalId',
  summary: 'Change a goal, or say it is done',
  body: goalInputSchema,
  responses: { 200: myDevelopmentSchema },
});

export const removeMyGoal = defineRoute({
  ...own,
  ...goal,
  method: 'DELETE',
  path: '/portal/membership/development/goals/:goalId',
  summary: 'Remove a goal',
  responses: { 200: myDevelopmentSchema },
});

export const logMyActivity = defineRoute({
  ...own,
  method: 'POST',
  path: '/portal/membership/development/activities',
  summary: 'Log something the caller did to develop',
  body: activityInputSchema,
  responses: { 200: myDevelopmentSchema },
});

export const saveMyActivity = defineRoute({
  ...own,
  ...activity,
  method: 'PUT',
  refusesStale: true,
  path: '/portal/membership/development/activities/:activityId',
  summary: 'Change an activity',
  body: activityInputSchema,
  responses: { 200: myDevelopmentSchema },
});

export const removeMyActivity = defineRoute({
  ...own,
  ...activity,
  method: 'DELETE',
  path: '/portal/membership/development/activities/:activityId',
  summary: 'Remove an activity and its evidence',
  responses: { 200: myDevelopmentSchema },
});

export const addMyEvidence = defineRoute({
  ...own,
  ...activity,
  method: 'POST',
  idempotent: true,
  path: '/portal/membership/development/activities/:activityId/files',
  summary: 'Add evidence to an activity, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: evidenceSchema },
});

export const getMyEvidence = defineRoute({
  ...own,
  ...file,
  method: 'GET',
  path: '/portal/membership/development/activities/:activityId/files/:fileId',
  summary: "Download the caller's own evidence",
  responses: { 200: { raw: fileTypes } },
});

export const removeMyEvidence = defineRoute({
  ...own,
  ...file,
  method: 'DELETE',
  path: '/portal/membership/development/activities/:activityId/files/:fileId',
  summary: 'Remove evidence from an activity',
  responses: { 204: null },
});

export const sendMyReview = defineRoute({
  ...own,
  params: z.strictObject({ reviewId: idSchema }),
  method: 'POST',
  path: '/portal/membership/development/reviews/:reviewId',
  summary: "Send the year's record for a review the caller was picked for",
  responses: { 200: myMembershipsSchema },
});

export const portalMembershipRoutes = {
  getMyMemberships,
  getJoinState,
  getGradeState,
  applyForMembership,
  withdrawMyMembershipApplication,
  renewMyMembership,
  leaveMyMembership,
  downloadMyCertificate,
  saveMyDirectoryEntry,
  searchMembersDirectory,
  listMyEvents,
  bookMyPlace,
  cancelMyPlace,
  getMyDevelopment,
  saveMyPlan,
  addMyGoal,
  saveMyGoal,
  removeMyGoal,
  logMyActivity,
  saveMyActivity,
  removeMyActivity,
  addMyEvidence,
  getMyEvidence,
  removeMyEvidence,
  sendMyReview,
} as const;
