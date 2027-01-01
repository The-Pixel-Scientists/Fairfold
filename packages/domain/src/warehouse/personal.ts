// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Personal data in a funder's own warehouse (#368, ADR 0016): off until the
// funder chooses it, and then two tables, of people's names and contact
// details and of organisations' addresses. They are kept apart from the
// shared model on purpose: a data contract cannot name them, a report cannot
// read them, and no version of them is kept. Each send replaces them whole
// from what Fairfold holds at that moment, so a person erased here is gone
// from the warehouse at the next one, and so is everybody once the funder
// turns it off. Special category data has no table and is refused by name.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import { idSchema } from '../id.ts';
import { column, nullable, type WarehouseColumn, type WarehouseTable } from './model.ts';
import type { StarColumn } from './star.ts';
import { sourceLevel, type ClassificationLookup } from './tables.ts';

export const personalTables = {
  person_details: {
    module: 'party',
    rows: 'Every person who has not been erased or merged into another: names, email address and phone number.',
    key: 'person_id',
    columns: {
      person_id: column('uuid', 'party.person.id'),
      given_name: nullable('text', 'party.person.given_name'),
      family_name: nullable('text', 'party.person.family_name'),
      email: nullable('text', 'party.person.email'),
      phone: nullable('text', 'party.person.phone'),
    },
  },
  organisation_address: {
    module: 'party',
    rows: 'The address of every organisation that has not been erased or merged into another. A small group’s is often somebody’s home.',
    key: 'organisation_id',
    columns: {
      organisation_id: column('uuid', 'party.organisation.id'),
      address_line1: column('text', 'party.organisation.address_line1'),
      address_line2: nullable('text', 'party.organisation.address_line2'),
      town: column('text', 'party.organisation.address_town'),
      postcode: column('text', 'party.organisation.address_postcode'),
      country_code: column('text', 'party.organisation.address_country_code'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;

export type PersonalTableName = keyof typeof personalTables;

export const personalTableNames = Object.keys(personalTables) as PersonalTableName[];

/** Its published name: `dim_person_details`, which joins to `dim_person` on `person_id`. */
export const personalTableLabel = (table: PersonalTableName): string => `dim_${table}`;

/** A row of a personal table, as the module that holds it yields it. */
export type PersonalRow<T extends PersonalTableName> = {
  readonly [K in keyof (typeof personalTables)[T]['columns']]:
    string | ((typeof personalTables)[T]['columns'][K] extends { nullable: true } ? null : never);
};

/** A reader for each personal table, run only while the funder has chosen to send them. */
export type PersonalContribution<Tx> = {
  readonly [T in PersonalTableName]: (tx: Tx) => Promise<readonly PersonalRow<T>[]>;
};

const sendable: ReadonlySet<string | undefined> = new Set(['public', 'internal', 'personal']);

/** A personal table's columns, in order. Throws if any source is special category or not classified. */
export function personalColumns(
  table: PersonalTableName,
  classification: ClassificationLookup,
): StarColumn[] {
  const columns: Readonly<Record<string, WarehouseColumn>> = personalTables[table].columns;
  return Object.entries(columns).map(([name, value]) => {
    for (const source of value.from === 'module' ? [] : value.from) {
      if (!sendable.has(sourceLevel(source, value, classification))) {
        throw new Error(`${table}.${name} comes from ${source}, which may never leave.`);
      }
    }
    const { type, nullable: optional } = value;
    return { name, type, nullable: optional, source: { kind: 'column', column: name } };
  });
}

export const personalDataSchema = z.strictObject({
  allowed: z.boolean(),
  /** When the choice was last made (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
  /** The latest choices, newest first; empty while nobody has made one. */
  choices: z.array(
    z.strictObject({
      id: idSchema,
      allowed: z.boolean(),
      /** Null for a member with no name on record. */
      by: z.string().nullable(),
      at: z.iso.datetime(),
    }),
  ),
});

export type WarehousePersonalData = z.infer<typeof personalDataSchema>;

export const personalDataMessages = {
  understood: 'Tick the box to say you have read what this does.',
  same: 'Somebody has already made this choice. Reload the page to see who.',
} as const;

/** Saying yes takes having read the warning; saying no takes nothing. */
export const personalDataInputSchema = z.discriminatedUnion('allowed', [
  z.strictObject({ allowed: z.literal(true), understood: z.literal(true) }),
  z.strictObject({ allowed: z.literal(false) }),
]);

const manage = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.warehouse_feeds.manage',
  scope: 'tenant',
} as const;

export const getWarehousePersonalData = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/warehouse/personal-data',
  summary: "Whether the funder's warehouse gets personal data, and who chose so",
  responses: { 200: personalDataSchema },
});

export const chooseWarehousePersonalData = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  stepUp: true,
  path: '/console/warehouse/personal-data',
  summary: "Send personal data to the funder's warehouse, or stop and take it out",
  body: personalDataInputSchema,
  responses: { 200: personalDataSchema },
});

export const warehousePersonalRoutes = {
  getWarehousePersonalData,
  chooseWarehousePersonalData,
} as const;
