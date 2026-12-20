// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own consent purposes (migration 0362), read in the request's
// tenant. A tenant that has saved none has the default. Every write of a
// consent row checks its key here first: the database checks only its shape.

import {
  readConsentPurposes,
  type ConsentPurposeDefinition,
} from '@pixel-scientists/domain/platform';

import type { Tx } from './tables.ts';

type PurposeTables = { 'app.tenant': { id: string; consent_purposes: unknown } };

/** The tenant's purposes, archived ones included, in the order people see them. */
export async function consentPurposesIn(tx: Tx): Promise<ConsentPurposeDefinition[]> {
  const row = await tx
    .$extendTables<PurposeTables>()
    .selectFrom('app.tenant')
    .select('consent_purposes')
    .where((eb) => eb('id', '=', eb.fn<string>('app.current_tenant_id', [])))
    .executeTakeFirst();
  return readConsentPurposes(row?.consent_purposes);
}

/**
 * Whether a consent change may be recorded for the key: any of the tenant's
 * purposes may be withdrawn, and only one in use may be given.
 */
export function purposeAllows(
  purposes: readonly ConsentPurposeDefinition[],
  purpose: string,
  state: 'given' | 'withdrawn',
): boolean {
  const found = purposes.find(({ key }) => key === purpose);
  return found !== undefined && (state === 'withdrawn' || !found.archived);
}
