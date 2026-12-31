// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records staff add that do not exist yet, for crm's import and by hand (ADR 0025): the
// duplicate check for such a record and the staff create, in the caller's
// request or job transaction, so row-level security keeps both inside the
// tenant. Both re-validate the record with the contract's schema. The check
// stores, links and flags nothing, and reads only what the worker may read
// (a verified identifier by its time, not its verifier). The create runs as
// the named member, whom the database is asked about again: a member who is
// no longer active, or who lost the permission the caller checked
// (`crm.imports.run` for an import, `crm.records.manage` by hand), creates nothing. It
// writes no audit event; the caller writes party's created action.

import type { Id } from '@pixel-scientists/domain';
import { tenantRoleRows } from '@pixel-scientists/db';
import { funderRolesFrom, permissionsFor } from '@pixel-scientists/domain/platform';

import {
  duplicateThresholds,
  newPartyPermissions,
  newPartySchema,
  newPartyTerms,
  type NewParty,
  type NewPartyPermission,
  type PartyNewRecords,
  type StaffPersonInput,
} from '../contracts/index.ts';
import { namesakes, NOT_GONE, rankMatches, type Match } from './duplicates.ts';
import { markImport } from './history.ts';
import { organisationColumns } from './organisations.ts';
import { addIdentifier } from './records.ts';
import { partyDb, type PartyDb, type Tx } from './tables.ts';

/** What the platform passes in: failures that read as the platform's own refusals. */
export interface NewRecordDependencies {
  readonly forbidden: () => Error;
  /** The record does not match party's schema. Say nothing of its values. */
  readonly invalid: () => Error;
}

type Organisation = Extract<NewParty, { kind: 'organisation' }>['input'];

async function organisationMatches(db: PartyDb, input: Organisation): Promise<Match[]> {
  const matches: Match[] = [];
  for (const { scheme, identifier } of input.identifiers) {
    const found = await db
      .selectFrom('party.organisation_identifier as i')
      .innerJoin('party.party as p', 'p.id', 'i.organisation_id')
      .select(['i.organisation_id as id', 'i.verified_at'])
      .where('i.scheme', '=', scheme)
      .where('i.identifier', '=', identifier)
      .where('p.status', 'not in', NOT_GONE)
      .execute();
    for (const { id, verified_at } of found) {
      matches.push([id, verified_at === null ? 'claimed_identifier' : 'verified_identifier']);
    }
  }

  // The lower threshold selects; the name signal then needs the higher one.
  const names = await db
    .selectFrom('party.organisation as o')
    .innerJoin('party.party as p', 'p.id', 'o.id')
    .select((eb) => [
      'o.id',
      'o.address_postcode',
      eb.fn<number>('ext.similarity', [eb.ref('o.name'), eb.val(input.name)]).as('score'),
    ])
    .where('p.status', 'not in', NOT_GONE)
    .where((eb) =>
      eb(
        eb.fn<number>('ext.similarity', [eb.ref('o.name'), eb.val(input.name)]),
        '>=',
        duplicateThresholds.nameAndPostcode,
      ),
    )
    .execute();
  for (const { id, address_postcode, score } of names) {
    if (score >= duplicateThresholds.name) matches.push([id, 'name', score]);
    if (address_postcode === input.registeredAddress.postcode)
      matches.push([id, 'name_and_postcode', score]);
  }
  return matches;
}

async function personMatches(db: PartyDb, input: StaffPersonInput): Promise<Match[]> {
  const { email, givenName, familyName } = input;
  const names = await namesakes(db, { name: `${givenName} ${familyName}`, email });
  if (email === null) return names;
  const found = await db
    .selectFrom('party.person as o')
    .innerJoin('party.party as p', 'p.id', 'o.id')
    .select('o.id')
    .where('o.email', '=', email)
    .where('p.status', 'not in', NOT_GONE)
    .execute();
  return [...found.map(({ id }): Match => [id, 'email']), ...names];
}

function checked(party: unknown, { invalid }: NewRecordDependencies): NewParty {
  const parsed = newPartySchema.safeParse(party);
  if (!parsed.success) throw invalid();
  return parsed.data;
}

/** Whether the member is active and holds the permission, as the database knows them now. */
export async function mayCreate(
  db: PartyDb,
  membershipId: string,
  permission: NewPartyPermission,
): Promise<boolean> {
  const member = await db
    .selectFrom('app.membership')
    .select(['status', 'roles'])
    .where('id', '=', membershipId)
    .executeTakeFirst();
  return (
    member?.status === 'active' &&
    newPartyPermissions.includes(permission) &&
    permissionsFor(member.roles, 'console', funderRolesFrom(await tenantRoleRows(db))).includes(
      permission,
    )
  );
}

const blankAsNull = (value: string | undefined): string | null =>
  value === undefined || value === '' ? null : value;

export function partyNewRecords(deps: NewRecordDependencies): PartyNewRecords<Tx> {
  return {
    async duplicates(tx, party) {
      const record = checked(party, deps);
      const db = partyDb(tx);
      return rankMatches(
        record.kind === 'organisation'
          ? await organisationMatches(db, record.input)
          : await personMatches(db, record.input),
      );
    },

    async create(tx, party, by) {
      const record = checked(party, deps);
      const db = partyDb(tx);
      const permission = by.permission ?? newPartyTerms.create.permission;
      // A client holds its permissions itself, and the policy has checked them for this request (ADR 0066).
      if (by.clientId === undefined && !(await mayCreate(db, by.membershipId, permission))) {
        throw deps.forbidden();
      }

      const actor = { created_by: by.membershipId, updated_by: by.membershipId };
      const row = await db
        .insertInto('party.party')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          kind: record.kind,
          ...actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      const id: Id = row.id;
      if (record.kind === 'person') {
        const { givenName, familyName, phone, email } = record.input;
        await db
          .insertInto('party.person')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            id,
            given_name: givenName,
            family_name: familyName,
            email,
            phone: blankAsNull(phone),
            ...actor,
          }))
          .execute();
        return id;
      }
      await db
        .insertInto('party.organisation')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          id,
          ...organisationColumns(record.input),
          ...actor,
        }))
        .execute();
      const importing = permission === 'crm.imports.run';
      if (importing) await markImport(tx, true);
      for (const identifier of record.input.identifiers) {
        await addIdentifier(tx, by.membershipId, id, identifier);
      }
      if (importing) await markImport(tx, false);
      return id;
    },
  };
}
