// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records an import finds again (contracts/import-records.ts, ADR 0067):
// read for a comparison, by the worker or a request, and changed by the
// member who confirms the import. A change goes through the same functions as
// a staff change by hand, so it checks the record can change, locks it
// against a merge and keeps the value history.

import { markPartyImport } from '@pixel-scientists/db';
import { readCustomValues } from '@pixel-scientists/domain/platform';

import {
  newPartyTerms,
  organisationDetailsInputSchema,
  personChangeSchema,
  type ExistingParty,
  type PartyImportRecords,
  type PartyKind,
} from '../contracts/index.ts';
import { changePartyFields } from './fields.ts';
import { changedByHand } from './history.ts';
import { mayCreate, type NewRecordDependencies } from './new-records.ts';
import { addIdentifier, changeOrganisation, changePerson, partyState } from './records.ts';
import { partyDb, type PartyDb, type Tx } from './tables.ts';

type OwnValues = {
  'party.organisation': { custom: unknown };
  'party.person': { custom: unknown };
};

const own = (db: PartyDb) => db.$extendTables<OwnValues>();

async function organisations(db: PartyDb, ids: readonly string[]): Promise<ExistingParty[]> {
  const rows = await own(db)
    .selectFrom('party.organisation as o')
    .innerJoin('party.party as p', 'p.id', 'o.id')
    .select(['o.id', 'p.status', 'o.name', 'o.legal_form', 'o.address_line1', 'o.address_line2'])
    .select(['o.address_town', 'o.address_postcode', 'o.address_country_code', 'o.website'])
    .select('o.custom')
    .where('o.id', 'in', ids)
    .execute();
  const identifiers = await db
    .selectFrom('party.organisation_identifier')
    .select(['organisation_id', 'scheme', 'identifier'])
    .where('organisation_id', 'in', ids)
    .orderBy('scheme')
    .execute();
  return rows.map((row) => ({
    kind: 'organisation',
    id: row.id,
    open: row.status !== 'merged' && row.status !== 'erased',
    details: {
      name: row.name,
      legalForm: row.legal_form,
      registeredAddress: {
        line1: row.address_line1,
        line2: row.address_line2 ?? '',
        town: row.address_town,
        postcode: row.address_postcode,
        countryCode: row.address_country_code,
      },
      website: row.website ?? '',
    },
    identifiers: identifiers
      .filter((item) => item.organisation_id === row.id)
      .map(({ scheme, identifier }) => ({ scheme, identifier })),
    own: readCustomValues(row.custom),
  }));
}

async function people(db: PartyDb, ids: readonly string[]): Promise<ExistingParty[]> {
  const rows = await own(db)
    .selectFrom('party.person as o')
    .innerJoin('party.party as p', 'p.id', 'o.id')
    .select(['o.id', 'p.status', 'o.given_name', 'o.family_name', 'o.email', 'o.phone', 'o.custom'])
    .where('o.id', 'in', ids)
    .execute();
  return rows.map((row) => ({
    kind: 'person',
    id: row.id,
    open: row.status !== 'merged' && row.status !== 'erased',
    details: {
      givenName: row.given_name ?? '',
      familyName: row.family_name ?? '',
      email: row.email,
      phone: row.phone ?? '',
    },
    own: readCustomValues(row.custom),
  }));
}

const read = (db: PartyDb, kind: PartyKind, ids: readonly string[]) =>
  kind === 'organisation' ? organisations(db, ids) : people(db, ids);

export function partyImportRecords(deps: NewRecordDependencies): PartyImportRecords<Tx> {
  return {
    async existing(tx, kind, ids) {
      if (ids.length === 0) return [];
      return read(partyDb(tx), kind, ids);
    },

    async changedByHand(tx, kind, ids) {
      const found = await changedByHand(tx, ids);
      return new Map(
        [...found].map(([id, fields]) => [
          id,
          new Map(
            [...fields].map(([field, at]) => [field.slice(kind.length + 1), at.toISOString()]),
          ),
        ]),
      );
    },

    async held(tx, kind, id) {
      const db = partyDb(tx);
      // The party first and then its details, the order every other change takes them in.
      await partyState(db, id, kind);
      await db
        .selectFrom(kind === 'organisation' ? 'party.organisation' : 'party.person')
        .select('id')
        .where('id', '=', id)
        .forUpdate()
        .execute();
      // Read after the lock, so a change that was waited for is seen.
      return (await read(db, kind, [id]))[0];
    },

    async change(tx, change, by) {
      const db = partyDb(tx);
      if (!(await mayCreate(db, by.membershipId, newPartyTerms.create.permission))) {
        throw deps.forbidden();
      }
      if ((await partyState(db, change.id, change.kind)) !== 'open') return 'closed';
      await markPartyImport(tx, true);
      const updated: string[] = [];
      let identifierAdded = false;
      if (change.kind === 'organisation') {
        if (change.details !== undefined) {
          const details = organisationDetailsInputSchema.safeParse(change.details);
          if (!details.success) throw deps.invalid();
          const changes = await changeOrganisation(tx, by.membershipId, change.id, details.data);
          updated.push(...changes.map(({ field }) => field));
        }
        if (change.identifier !== undefined) {
          identifierAdded =
            (await addIdentifier(tx, by.membershipId, change.id, change.identifier)) !== null;
        }
      } else if (change.details !== undefined) {
        const details = personChangeSchema.safeParse(change.details);
        if (!details.success) throw deps.invalid();
        const changes = await changePerson(tx, by.membershipId, change.id, details.data);
        if (changes === null) throw deps.invalid();
        updated.push(...changes.map(({ field }) => field));
      }
      if (change.own !== undefined && Object.keys(change.own).length > 0) {
        const outcome = await changePartyFields(
          tx,
          change.kind,
          change.id,
          change.own,
          by.membershipId,
        );
        if (outcome?.changed === true) updated.push(`${change.kind}.custom`);
      }
      await markPartyImport(tx, false);
      return { updated, identifierAdded };
    },
  };
}
