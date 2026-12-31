// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Round and programme dashboards on live data (#178). Each is read from the
// grants records as they stand, in one request, by staff who can read
// submissions. Figures are counts, amounts in minor units and days: no answer,
// name or personal detail is in them, so they are internal. Equality
// monitoring is not here: its figures go through Reporting's disclosure
// control (ADR 0032), never a dashboard that shows small numbers.
//
// - A round: how many applications were started, sent and withdrawn, how
//   many passed eligibility and reached each stage, what was asked for (the
//   amount each application gives, or its budget where it gives none, less
//   those withdrawn) against the round's budget,
//   what was awarded, applications sent on each day the round was open (in
//   the round's own time zone), and the countries the work is in.
// - A programme: each round side by side in the order they opened, and what
//   was awarded (by the year of the decision) and paid (by the year of the
//   payment) each year.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

const count = z.int().nonnegative();
const minor = z.int().nonnegative();
const day = z.iso.date();

/**
 * How long decisions take, in whole days from when an application was sent.
 * One the applicant withdrew is left out: nobody was deciding it. Days are
 * what the applicant waited, weekends and holidays included.
 */
export const decisionTimesSchema = z.object({
  /** Applications sent and decided, which the days below are of. */
  decided: count,
  /** Half were decided within this many days; null when none is decided. */
  medianDays: count.nullable(),
  /** Nine in ten were decided within this many days; null for fewer than ten, which it would mislead about. */
  mostDays: count.nullable(),
  /** The longest any of them took. */
  longestDays: count.nullable(),
  /** How many have been told. Fewer than `decided` while a decision waits to be sent. */
  told: count,
  /** Half were told the decision within this many days; null when nobody has been told. */
  toldMedianDays: count.nullable(),
  /** Sent, not withdrawn and not decided yet. */
  waiting: count,
  /** How long the one waiting longest has waited so far. */
  longestWaitDays: count.nullable(),
  /** The decided ones by how long they took. `weeks` is the most each band covers, or null for longer than the rest. */
  bands: z.array(z.object({ weeks: count.nullable(), decided: count })),
});

export type DecisionTimes = z.infer<typeof decisionTimesSchema>;

export const roundDashboardSchema = z.object({
  round: z.object({
    id: idSchema,
    title: z.string(),
    programme: z.object({ id: idSchema, title: z.string() }),
    opensAt: z.iso.datetime(),
    closesAt: z.iso.datetime(),
    timezone: z.string(),
    budgetMinor: minor,
  }),
  /** The round's own currency, which every amount is in (#354). */
  currency: currencySchema,
  figures: z.object({
    started: count,
    submitted: count,
    withdrawn: count,
    eligible: count,
    /** False where the round's forms ask no eligibility questions, so `eligible` says nothing. An older server leaves it out. */
    asksEligibility: z.boolean().optional(),
    decided: count,
    awarded: count,
    askedMinor: minor,
    /** Applications that ask for an amount or give a budget, which is what `askedMinor` adds up. */
    asking: count,
    /** What their budgets come to, how many have one, and how many of those differ from the amount asked for. */
    budgetsMinor: minor.optional(),
    budgets: count.optional(),
    budgetsDiffer: count.optional(),
    awardedMinor: minor,
  }),
  decisionTimes: decisionTimesSchema,
  /** Every stage in order, with the sent applications that have reached it or gone past it. */
  stages: z.array(z.object({ id: idSchema, name: z.string(), reached: count })),
  /** Each day from opening to closing, with the applications sent that day. Late ones count on their own day. */
  days: z.array(z.object({ day, sent: count })),
  /** Countries named on sent applications, most first, with how many applications name each. */
  countries: z.array(z.object({ code: z.string().length(2), applications: count })),
});

export type RoundDashboard = z.infer<typeof roundDashboardSchema>;

export const programmeDashboardSchema = z.object({
  programme: z.object({ id: idSchema, title: z.string() }),
  /** The funder's base currency: each round's amounts are turned into it at today's rate (#354). */
  currency: currencySchema,
  /** Currencies with no rate recorded yet: their rounds' amounts are left out. */
  missingRates: z.array(currencySchema),
  rounds: z.array(
    z.object({
      id: idSchema,
      title: z.string(),
      opensAt: z.iso.datetime(),
      closesAt: z.iso.datetime(),
      budgetMinor: minor,
      submitted: count,
      awarded: count,
      askedMinor: minor,
      awardedMinor: minor,
      /** Half its applications were decided within this many days of being sent; null when none is decided. */
      medianDays: count.nullable(),
    }),
  ),
  /** Across every round of the programme. */
  decisionTimes: decisionTimesSchema,
  /**
   * Each of the funder's financial years with an award or a payment, oldest
   * first (#349): `year` is the calendar year it starts in, `name` how the
   * accounts name it, "2025/26", or "2026" for a year from January.
   */
  years: z.array(
    z.object({
      year: z.int(),
      name: z.string(),
      awarded: count,
      awardedMinor: minor,
      paidMinor: minor,
    }),
  ),
});

export type ProgrammeDashboard = z.infer<typeof programmeDashboardSchema>;

export const getRoundDashboard = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/rounds/:roundId/dashboard',
  summary: "A round's figures: applications by day, the stages reached, asked against budget",
  params: z.strictObject({ roundId: idSchema }),
  responses: { 200: roundDashboardSchema },
});

export const getProgrammeDashboard = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/programmes/:programmeId/dashboard',
  summary: "A programme's rounds compared, and what it awarded and paid each year",
  params: z.strictObject({ programmeId: idSchema }),
  responses: { 200: programmeDashboardSchema },
});
