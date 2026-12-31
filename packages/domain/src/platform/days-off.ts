// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's days off (migration 0382): bank holidays and any other day it
// is closed, as calendar dates in its own time zone. A deadline counted in
// working days moves past them as it moves past a weekend. The funder keeps
// the list itself, so no country's holidays are built in.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';

/** The most days off a funder keeps: a few years of bank holidays and closures. */
export const MAX_DAYS_OFF = 400;

export const daysOffSchema = z.strictObject({
  /** `YYYY-MM-DD`, in date order. */
  dates: z.array(z.string()).max(MAX_DAYS_OFF),
  /** When any of the organisation's own settings last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type DaysOff = z.infer<typeof daysOffSchema>;

export const daysOffInputSchema = z.strictObject({
  dates: z
    .array(z.iso.date())
    .max(MAX_DAYS_OFF)
    // Each date once: the console never sends one twice.
    .refine((dates) => new Set(dates).size === dates.length),
});

export type DaysOffInput = z.infer<typeof daysOffInputSchema>;

const settings = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.settings.manage',
  scope: 'tenant',
} as const;

export const getDaysOff = defineRoute({
  ...settings,
  method: 'GET',
  path: '/console/settings/days-off',
  summary: 'Read the bank holidays and other days the funder is closed',
  responses: { 200: daysOffSchema },
});

export const updateDaysOff = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: '/console/settings/days-off',
  summary: 'Replace the bank holidays and other days the funder is closed',
  body: daysOffInputSchema,
  responses: { 200: daysOffSchema },
});

export const daysOffRoutes = { getDaysOff, updateDaysOff } as const;
