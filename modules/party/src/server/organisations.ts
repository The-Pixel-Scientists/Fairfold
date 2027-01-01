// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Organisations and the people who are their contacts. An identifier an
// applicant types is only a claim (ADR 0017): creating an organisation always
// makes a new record, and nothing here looks one up by identifier except
// staff search.

import { searchPattern } from '@pixel-scientists/domain/platform';
import type { Id } from '@pixel-scientists/domain';

import {
  identifierSchemeIds,
  normaliseIdentifier,
  type ConsoleOrganisation,
  type IdentifierInput,
  type OrganisationDetailsInput,
  type OrganisationInput,
  type OrganisationPage,
  type OrganisationQuery,
  type OrganisationSnapshot,
  type OrganisationSummary,
  type PortalOrganisation,
} from '../contracts/index.ts';
import { partChanged } from './last-changes.ts';
import { nameKeyOf, namesFound, namesWanted } from './name-key.ts';
import { partyDb, type PartyDb, type Tx } from './tables.ts';

const PAGE_SIZE = 25;

/** Who acts: a membership of this tenant. */
interface Actor {
  readonly membershipId: string;
}

const blankAsNull = (value: string | undefined): string | null =>
  value === undefined || value === '' ? null : value;

/** The columns an organisation's details are stored in. */
export function organisationColumns(input: OrganisationDetailsInput) {
  const address = input.registeredAddress;
  return {
    name: input.name,
    legal_form: input.legalForm,
    address_line1: address.line1,
    address_line2: blankAsNull(address.line2),
    address_town: address.town,
    address_postcode: address.postcode,
    address_country_code: address.countryCode,
    website: blankAsNull(input.website),
  };
}

/** Add an organisation, with its identifiers as unverified claims and the person as its contact. */
export async function createOrganisation(
  tx: Tx,
  actor: Actor,
  personId: string,
  input: OrganisationInput,
): Promise<{ readonly organisationId: Id; readonly relationshipId: Id }> {
  const db = partyDb(tx);
  const by = { created_by: actor.membershipId, updated_by: actor.membershipId };
  const party = await db
    .insertInto('party.party')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      kind: 'organisation',
      ...by,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('party.organisation')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      id: party.id,
      ...organisationColumns(input),
      ...by,
    }))
    .execute();
  for (const identifier of input.identifiers) {
    await addIdentifier(db, actor, party.id, identifier);
  }
  const link = await db
    .insertInto('party.relationship')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      type: 'contact_for',
      subject_id: personId,
      subject_kind: 'person',
      object_id: party.id,
      object_kind: 'organisation',
      ...by,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  return { organisationId: party.id, relationshipId: link.id };
}

/**
 * Replace an organisation's details. An identifier of a type the organisation
 * already has is changed, which drops any verification; one of a new type is
 * added. A type left out is kept, since no app role may delete a row.
 * Returns false if the organisation does not exist.
 */
export async function updateOrganisation(
  tx: Tx,
  actor: Actor,
  organisationId: string,
  input: OrganisationInput,
): Promise<boolean> {
  const db = partyDb(tx);
  const updated = await db
    .updateTable('party.organisation')
    .set({ ...organisationColumns(input), updated_by: actor.membershipId })
    .where('id', '=', organisationId)
    .executeTakeFirst();
  if (updated.numUpdatedRows === 0n) return false;

  const held = new Map(
    (
      await db
        .selectFrom('party.organisation_identifier')
        .select(['id', 'scheme', 'identifier'])
        .where('organisation_id', '=', organisationId)
        .execute()
    ).map((row) => [row.scheme, row]),
  );
  for (const next of input.identifiers) {
    const current = held.get(next.scheme);
    if (current === undefined) {
      await addIdentifier(db, actor, organisationId, next);
    } else if (current.identifier !== next.identifier) {
      await db
        .updateTable('party.organisation_identifier')
        .set({ identifier: next.identifier, updated_by: actor.membershipId })
        .where('id', '=', current.id)
        .execute();
    }
  }
  return true;
}

async function addIdentifier(
  db: PartyDb,
  actor: Actor,
  organisationId: string,
  { scheme, identifier }: IdentifierInput,
): Promise<void> {
  await db
    .insertInto('party.organisation_identifier')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      organisation_id: organisationId,
      scheme,
      identifier,
      created_by: actor.membershipId,
      updated_by: actor.membershipId,
    }))
    .execute();
}

interface SummaryRow {
  readonly id: string;
  readonly name: string;
  readonly legal_form: OrganisationSummary['legalForm'];
}

/** Rows with their identifiers, verified or not, in the rows' order. */
async function withIdentifiers(
  db: PartyDb,
  rows: readonly SummaryRow[],
): Promise<OrganisationSummary[]> {
  if (rows.length === 0) return [];
  const identifiers = await db
    .selectFrom('party.organisation_identifier')
    .select(['organisation_id', 'scheme', 'identifier', 'verified_at'])
    .where(
      'organisation_id',
      'in',
      rows.map((row) => row.id),
    )
    .orderBy('scheme')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    legalForm: row.legal_form,
    identifiers: identifiers
      .filter((item) => item.organisation_id === row.id)
      .map((item) => ({
        scheme: item.scheme,
        identifier: item.identifier,
        verified: item.verified_at !== null,
      })),
  }));
}

/** Name, legal form and identifiers with their verification, in the order of `ids`. Unknown ids are left out. */
export async function organisationSummaries(
  tx: Tx,
  ids: readonly string[],
): Promise<OrganisationSummary[]> {
  if (ids.length === 0) return [];
  const db = partyDb(tx);
  const rows = await db
    .selectFrom('party.organisation')
    .select(['id', 'name', 'legal_form'])
    .where('id', 'in', [...ids])
    .execute();
  const byId = new Map((await withIdentifiers(db, rows)).map((summary) => [summary.id, summary]));
  return [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
}

/** Two organisations' records with one registered number, checked or not. */
export interface SharedNumber {
  /** One of the organisations asked about. */
  readonly organisation: string;
  readonly other: string;
  readonly identifier: string;
}

/** Every other organisation with a number one of these has. A merged or erased record is left out. */
export async function organisationsSharingNumbers(
  tx: Tx,
  ids: readonly string[],
): Promise<SharedNumber[]> {
  if (ids.length === 0) return [];
  return partyDb(tx)
    .selectFrom('party.organisation_identifier as a')
    .innerJoin('party.organisation_identifier as b', (join) =>
      join
        .onRef('b.scheme', '=', 'a.scheme')
        .onRef('b.identifier', '=', 'a.identifier')
        .onRef('b.organisation_id', '<>', 'a.organisation_id'),
    )
    .innerJoin('party.party as p', 'p.id', 'b.organisation_id')
    .select(['a.organisation_id as organisation', 'b.organisation_id as other', 'b.identifier'])
    .where('a.organisation_id', 'in', [...new Set(ids)])
    .where('p.status', 'not in', ['merged', 'erased'])
    .orderBy('b.organisation_id')
    .orderBy('b.scheme')
    .execute();
}

/** Organisations' names by id, for a list or a file that shows only the name; an unknown id is left out. */
export async function organisationNames(
  tx: Tx,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.organisation')
    .select(['id', 'name'])
    .where('id', 'in', [...new Set(ids)])
    .execute();
  return new Map(rows.map(({ id, name }) => [id, name]));
}

/** Organisations' postcodes by id, for a read that only wants to know which part of the country; an unknown id is left out. */
export async function organisationPostcodes(
  tx: Tx,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.organisation')
    .select(['id', 'address_postcode'])
    .where('id', 'in', [...new Set(ids)])
    .execute();
  return new Map(rows.map(({ id, address_postcode }) => [id, address_postcode]));
}

/**
 * The id of every organisation on record, for a read of the whole tenant,
 * such as the warehouse's, that must tell an organisation's id from a
 * person's. A party that is not here is a person.
 */
export async function organisationIds(tx: Tx): Promise<ReadonlySet<string>> {
  const rows = await partyDb(tx).selectFrom('party.organisation').select('id').execute();
  return new Set(rows.map(({ id }) => id));
}

/** A Fairfold id: a UUID. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Organisations by a reference another system holds: a Fairfold id, or a
 * registered identifier as its scheme, a hyphen and the identifier, as
 * 360Giving writes one (GB-CHC-1234567), in any case. A reference that
 * names no organisation is left out; one that names two takes the first.
 */
export async function organisationsByReference(
  tx: Tx,
  references: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const found = new Map<string, string>();
  const ids = [...new Set(references.filter((reference) => UUID.test(reference)))];
  if (ids.length > 0) {
    const rows = await partyDb(tx)
      .selectFrom('party.organisation')
      .select('id')
      .where(
        'id',
        'in',
        ids.map((id) => id.toLowerCase()),
      )
      .execute();
    const known = new Set(rows.map((row) => row.id));
    for (const id of ids) if (known.has(id.toLowerCase())) found.set(id, id.toLowerCase());
  }
  const others = [...new Set(references.filter((reference) => !UUID.test(reference)))];
  if (others.length > 0) {
    const rows = await partyDb(tx)
      .selectFrom('party.organisation_identifier')
      .select((eb) => [
        'organisation_id',
        eb
          .fn<string>('upper', [eb.fn('concat_ws', [eb.val('-'), 'scheme', 'identifier'])])
          .as('reference'),
      ])
      .where(
        (eb) => eb.fn('upper', [eb.fn('concat_ws', [eb.val('-'), 'scheme', 'identifier'])]),
        'in',
        others.map((reference) => reference.toUpperCase()),
      )
      .orderBy('id')
      .execute();
    const byReference = new Map<string, string>();
    for (const row of rows) {
      if (!byReference.has(row.reference)) byReference.set(row.reference, row.organisation_id);
    }
    for (const reference of others) {
      const id = byReference.get(reference.toUpperCase());
      if (id !== undefined) found.set(reference, id);
    }
  }
  return found;
}

/** An organisation's name alone, for callers that fill a message with it; null if there is no such organisation. */
export async function organisationName(tx: Tx, id: string): Promise<string | null> {
  const row = await partyDb(tx)
    .selectFrom('party.organisation')
    .select('name')
    .where('id', '=', id)
    .executeTakeFirst();
  return row?.name ?? null;
}

const address = (row: {
  address_line1: string;
  address_line2: string | null;
  address_town: string;
  address_postcode: string;
  address_country_code: string;
}) => ({
  line1: row.address_line1,
  line2: row.address_line2,
  town: row.address_town,
  postcode: row.address_postcode,
  countryCode: row.address_country_code,
});

const ORGANISATION_COLUMNS = [
  'id',
  'name',
  'legal_form',
  'address_line1',
  'address_line2',
  'address_town',
  'address_postcode',
  'address_country_code',
  'website',
  'updated_at',
] as const;

/** One organisation as its contact sees it: no verification, no other contacts. */
export async function portalOrganisation(
  tx: Tx,
  organisationId: string,
): Promise<PortalOrganisation | null> {
  const db = partyDb(tx);
  const row = await db
    .selectFrom('party.organisation')
    .select(ORGANISATION_COLUMNS)
    .where('id', '=', organisationId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const [summary] = await withIdentifiers(db, [row]);
  return {
    id: row.id,
    name: row.name,
    legalForm: row.legal_form,
    identifiers: (summary?.identifiers ?? []).map(({ scheme, identifier }) => ({
      scheme,
      identifier,
    })),
    registeredAddress: address(row),
    website: row.website,
    updatedAt: (
      await partChanged(tx, { id: organisationId, kind: 'organisation' }, 'details')
    ).toISOString(),
  };
}

/** One organisation as staff see it, with the people who can act for it now. */
export async function consoleOrganisation(
  tx: Tx,
  organisationId: string,
): Promise<ConsoleOrganisation | null> {
  const db = partyDb(tx);
  const row = await db
    .selectFrom('party.organisation')
    .select(ORGANISATION_COLUMNS)
    .where('id', '=', organisationId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const mergedInto = await survivorOf(db, organisationId);
  const identifiers = await db
    .selectFrom('party.organisation_identifier')
    .select(['id', 'scheme', 'identifier', 'verified_at', 'updated_at'])
    .where('organisation_id', '=', organisationId)
    .orderBy('scheme')
    .execute();
  const contacts = await db
    .selectFrom('party.relationship')
    .innerJoin('party.person', 'party.person.id', 'party.relationship.subject_id')
    .innerJoin('party.party', 'party.party.id', 'party.person.id')
    .select([
      'party.person.id as person_id',
      'party.person.given_name',
      'party.person.family_name',
      'party.person.email',
      'party.relationship.id as relationship_id',
      (eb) => eb.cast<string | null>('party.relationship.starts_on', 'text').as('starts_on'),
    ])
    .where('party.relationship.type', '=', 'contact_for')
    .where('party.relationship.object_id', '=', organisationId)
    .where('party.relationship.ends_on', 'is', null)
    // An erased person acts for nobody, and has only a made-up address left to show.
    .where('party.party.status', '<>', 'erased')
    .orderBy('party.person.email')
    .execute();
  return {
    id: row.id,
    name: row.name,
    legalForm: row.legal_form,
    identifiers: identifiers.map((item) => ({
      id: item.id,
      scheme: item.scheme,
      identifier: item.identifier,
      verified: item.verified_at !== null,
      updatedAt: item.updated_at.toISOString(),
    })),
    registeredAddress: address(row),
    website: row.website,
    contacts: contacts.map((contact) => ({
      personId: contact.person_id,
      givenName: contact.given_name,
      familyName: contact.family_name,
      email: contact.email,
      relationshipId: contact.relationship_id,
      startsOn: contact.starts_on,
    })),
    updatedAt: row.updated_at.toISOString(),
    ...(mergedInto === null ? {} : { mergedInto }),
  };
}

/** The record a party was merged into, or null for one that stands. */
export async function survivorOf(db: PartyDb, partyId: string): Promise<string | null> {
  const party = await db
    .selectFrom('party.party')
    .select('merged_into')
    .where('id', '=', partyId)
    .executeTakeFirst();
  return party?.merged_into ?? null;
}

/** The details a snapshot holds, which is what an organisation's record is compared with. */
export type OrganisationDetails = Pick<
  OrganisationSnapshot,
  'name' | 'legalForm' | 'registeredAddress' | 'website' | 'identifiers'
>;

/** An organisation's record now, as a snapshot would hold it; null if there is no such organisation. */
export async function organisationDetails(
  tx: Tx,
  organisationId: string,
): Promise<OrganisationDetails | null> {
  const db = partyDb(tx);
  const row = await db
    .selectFrom('party.organisation')
    .select(ORGANISATION_COLUMNS)
    .where('id', '=', organisationId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const identifiers = await db
    .selectFrom('party.organisation_identifier')
    .select(['scheme', 'identifier', 'verified_at'])
    .where('organisation_id', '=', organisationId)
    .orderBy('scheme')
    .orderBy('identifier')
    .execute();
  return {
    name: row.name,
    legalForm: row.legal_form,
    registeredAddress: address(row),
    website: row.website,
    identifiers: identifiers.map((item) => ({
      scheme: item.scheme,
      identifier: item.identifier,
      verifiedAt: item.verified_at?.toISOString() ?? null,
    })),
  };
}

/** The organisations a person is a current contact for, by name. */
export async function organisationsOfContact(
  tx: Tx,
  personId: string,
): Promise<{ id: Id; name: string; legalForm: OrganisationSummary['legalForm'] }[]> {
  const rows = await partyDb(tx)
    .selectFrom('party.relationship')
    .innerJoin('party.organisation', 'party.organisation.id', 'party.relationship.object_id')
    .select(['party.organisation.id', 'party.organisation.name', 'party.organisation.legal_form'])
    .where('party.relationship.type', '=', 'contact_for')
    .where('party.relationship.subject_id', '=', personId)
    .where('party.relationship.ends_on', 'is', null)
    .orderBy('party.organisation.name')
    .orderBy('party.organisation.id')
    .execute();
  return rows.map((row) => ({ id: row.id, name: row.name, legalForm: row.legal_form }));
}

/** The values an identifier search could mean, as each register writes them. */
function identifierCandidates(search: string): string[] {
  const compact = search
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/^GB-[A-Z]{2,3}-/, '');
  return [...new Set(identifierSchemeIds.map((scheme) => normaliseIdentifier(scheme, compact)))];
}

export const encodeCursor = (id: string): string =>
  Buffer.from(id.replaceAll('-', ''), 'hex').toString('base64url');

export function decodeCursor(cursor: string): string | null {
  const hex = Buffer.from(cursor, 'base64url').toString('hex');
  return hex.length === 32 && encodeCursor(hex) === cursor
    ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    : null;
}

/** The most applicants a search of names returns, enough for any list filter. */
export const MAX_NAMED_APPLICANTS = 2000;

/**
 * Organisations' ids and names, and people's ids with the name a list shows
 * for them, as queries another tool's list can order by without reading
 * party's tables. They stay two queries: look each up by id, because a
 * union of them is read whole for every row of the list.
 */
export function applicantNameRows(tx: Tx) {
  const db = partyDb(tx);
  return {
    organisations: db.selectFrom('party.organisation as o').select(['o.id', 'o.name']),
    people: db
      .selectFrom('party.person as r')
      .select((eb) => [
        'r.id',
        eb.fn<string>('concat_ws', [eb.val(' '), 'r.given_name', 'r.family_name']).as('name'),
      ]),
  };
}

/**
 * Organisations whose name holds the words, or with an identifier that is
 * them (a charity number, say), and people whose name holds them, for
 * another tool's list to filter on. Merged and erased records are left out.
 */
export async function applicantsMatching(tx: Tx, search: string): Promise<readonly string[]> {
  const words = search.trim();
  if (words === '') return [];
  const pattern = searchPattern(words);
  const db = partyDb(tx);
  const organisations = await db
    .selectFrom('party.organisation as o')
    .innerJoin('party.party as p', 'p.id', 'o.id')
    .select('o.id')
    .where('p.status', 'not in', ['merged', 'erased'])
    .where((eb) =>
      eb.or([
        eb('o.name', '~*', pattern),
        eb.exists(
          eb
            .selectFrom('party.organisation_identifier as i')
            .select('i.id')
            .whereRef('i.organisation_id', '=', 'o.id')
            .where('i.identifier', 'in', identifierCandidates(words)),
        ),
      ]),
    )
    .orderBy('o.id')
    .limit(MAX_NAMED_APPLICANTS)
    .execute();
  return [...organisations.map((row) => row.id), ...(await peopleMatching(tx, words))];
}

/** People whose name holds the words, for another tool's list to filter on. */
export async function peopleMatching(tx: Tx, search: string): Promise<readonly string[]> {
  const words = search.trim();
  if (words === '') return [];
  const people = await partyDb(tx)
    .selectFrom('party.person as r')
    .innerJoin('party.party as p', 'p.id', 'r.id')
    .select('r.id')
    .where('p.status', 'not in', ['merged', 'erased'])
    .where((eb) =>
      eb(
        eb.fn('concat_ws', [eb.val(' '), 'r.given_name', 'r.family_name']),
        '~*',
        searchPattern(words),
      ),
    )
    .orderBy('r.id')
    .limit(MAX_NAMED_APPLICANTS)
    .execute();
  return people.map((row) => row.id);
}

/**
 * A page of organisations by name, searched by name or identifier. A record
 * merged into another is left out: the one it was merged into is listed.
 * Returns null if the cursor does not name an organisation in this tenant.
 */
export async function listOrganisations(
  tx: Tx,
  query: OrganisationQuery,
): Promise<OrganisationPage | null> {
  const db = partyDb(tx);
  let select = db
    .selectFrom('party.organisation')
    .select(['id', 'name', 'legal_form'])
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('party.party')
            .select('party.party.id')
            .whereRef('party.party.id', '=', 'party.organisation.id')
            .where('party.party.status', '=', 'merged'),
        ),
      ),
    )
    .orderBy('name')
    .orderBy('id')
    .limit(PAGE_SIZE + 1);

  const { search, cursor } = query;
  if (search !== undefined) {
    const candidates = identifierCandidates(search);
    select = select.where((eb) =>
      eb.or([
        eb('name', '~*', searchPattern(search)),
        eb.exists(
          eb
            .selectFrom('party.organisation_identifier')
            .select('id')
            .whereRef('party.organisation_identifier.organisation_id', '=', 'party.organisation.id')
            .where('identifier', 'in', candidates),
        ),
      ]),
    );
  }
  if (cursor !== undefined) {
    const id = decodeCursor(cursor);
    const after =
      id === null
        ? undefined
        : await db
            .selectFrom('party.organisation')
            .select(['id', 'name'])
            .where('id', '=', id)
            .executeTakeFirst();
    if (after === undefined) return null;
    select = select.where((eb) =>
      eb(eb.refTuple('name', 'id'), '>', eb.tuple(after.name, after.id)),
    );
  }

  const rows = await select.execute();
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    organisations: await withIdentifiers(db, page),
    nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor(last.id) : null,
  };
}

/**
 * Which of these parties are merged into another record or erased, for
 * another module that shows a link to a party it no longer leads to; an
 * unknown id is left out.
 */
export async function partiesGone(tx: Tx, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const rows = await partyDb(tx)
    .selectFrom('party.party')
    .select('id')
    .where('id', 'in', [...new Set(ids)])
    .where('status', 'in', ['merged', 'erased'])
    .execute();
  return new Set(rows.map(({ id }) => id));
}

/**
 * Organisations by name, matched as `nameKey` folds a name: each name, as it
 * was asked for in lower case, to every live organisation that has it, so a
 * caller can tell one from many. For grants' history import (#215).
 */
export async function organisationsByName(
  tx: Tx,
  names: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  const wanted = namesWanted(names);
  if (wanted.size === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.organisation as o')
    .innerJoin('party.party as p', 'p.id', 'o.id')
    .select((eb) => ['o.id', nameKeyOf(eb, eb.ref('o.name')).as('name')])
    .where((eb) => nameKeyOf(eb, eb.ref('o.name')), 'in', [...wanted.keys()])
    .where('p.status', 'not in', ['merged', 'erased'])
    .orderBy('o.id')
    .execute();
  return namesFound(wanted, rows);
}
