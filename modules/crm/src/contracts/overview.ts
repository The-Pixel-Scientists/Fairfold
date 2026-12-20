// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The records at a glance (#243): what CRM opens on before anyone searches.
// How many organisations and people the funder holds, the records this
// member opened last, the organisations changed most recently, and the
// lists and segments this member made. Changes waiting and possible
// duplicates have their own pages and permissions.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { partyKindSchema } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

import { timestampSchema } from './schemas.ts';

/** How many records or collections each part of the overview lists. */
export const OVERVIEW_SIZE = 6;

const collectionSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  updatedAt: timestampSchema,
});

export const crmOverviewSchema = z.strictObject({
  /** Active records only. */
  organisations: z.int().min(0),
  people: z.int().min(0),
  /** Records this member opened, the latest first; merged, erased and archived ones left out. */
  recentlyOpened: z
    .array(
      z.strictObject({
        id: idSchema,
        kind: partyKindSchema,
        label: z.string(),
        openedAt: timestampSchema,
      }),
    )
    .max(OVERVIEW_SIZE),
  /** Active organisations whose record changed last, newest first. */
  recentlyChanged: z
    .array(z.strictObject({ id: idSchema, name: z.string(), changedAt: timestampSchema }))
    .max(OVERVIEW_SIZE),
  /** Lists and segments this member made that are not archived, last changed first. */
  myLists: z.array(collectionSchema).max(OVERVIEW_SIZE),
  mySegments: z.array(collectionSchema).max(OVERVIEW_SIZE),
});

export type CrmOverview = z.infer<typeof crmOverviewSchema>;

export const getCrmOverview = defineRoute({
  audience: 'console',
  module: 'crm',
  permission: 'crm.records.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/crm/overview',
  summary: 'Read the record counts, the records you opened last and your lists and segments',
  responses: { 200: crmOverviewSchema },
});
