// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party routes' handlers (ADR 0017). The platform has already checked the
// session, the permission and the scope rule. The acting person is always the
// session's account, never a value from the request, and an audit event
// names ids and field ids, never personal values.

import type { AuditChanges } from '@pixel-scientists/db';
import type { Id } from '@pixel-scientists/domain';

import {
  partyRoutes,
  type Consent,
  type ConsentChange,
  type ConsoleOrganisation,
  type ConsolePerson,
  type OrganisationInput,
  type OrganisationPage,
  type OrganisationQuery,
  type PartyAuditAction,
  type PortalOrganisation,
  type PortalOrganisationList,
  type Profile,
  type ProfileInput,
  type SamePersonRecords,
  changeRequestMessages,
  partyMessages,
} from '../contracts/index.ts';
import { fieldChanges, writeHistory } from './history.ts';
import { partChanged } from './last-changes.ts';
import {
  consoleOrganisation,
  createOrganisation as insertOrganisation,
  listOrganisations as findOrganisations,
  organisationColumns,
  survivorOf,
  organisationsOfContact,
  portalOrganisation,
  updateOrganisation,
} from './organisations.ts';
import {
  currentConsents,
  ensurePersonForUser,
  isCurrentContact,
  personIdForUser,
} from './people.ts';
import { changesNeedApproval } from './change-requests.ts';
import { consentPurposesIn, purposeAllows } from './purposes.ts';
import { orgIdForm } from './records.ts';
import { samePersonRecords } from './same-person.ts';
import { partyDb, type Tx } from './tables.ts';

/** What the platform gives a handler for audit, bound to the request's transaction and actor. */
export interface PartyAudit {
  record(event: {
    readonly action: PartyAuditAction;
    readonly entityId: string;
    readonly changes?: AuditChanges;
    /** What personal or free text said before, by field id (ADR 0141). */
    readonly earlier?: Readonly<Record<string, string | null>>;
  }): Promise<void>;
  read(entity: { readonly action: PartyAuditAction; readonly entityId: string }): Promise<void>;
}

/** What a handler reads from the request context. */
export interface PartyContext {
  readonly audit: PartyAudit;
  readonly session: { readonly userId: string; readonly email: () => Promise<string> };
  readonly membership: { readonly id: string };
}

/** What the platform passes in: a failure that reads exactly as a missing record does. */
export interface PartyDependencies {
  readonly notFound: () => Error;
  /** A request the caller can fix; without it, a refusal reads as a missing record. */
  readonly refuse?: (status: 400 | 409, detail: string) => Error;
}

interface Args<I> {
  readonly tx: Tx;
  readonly context: PartyContext;
  readonly input: I;
}

/** The field ids a change touched, with no values. */
function fieldIds(table: string, columns: readonly string[]): AuditChanges {
  return Object.fromEntries(columns.map((column) => [`${table}.${column}`, {}]));
}

const ORGANISATION_FIELDS = [
  'name',
  'legal_form',
  'address_line1',
  'address_line2',
  'address_town',
  'address_postcode',
  'address_country_code',
  'website',
] as const;

function organisationChanges(input: OrganisationInput): AuditChanges {
  return {
    ...fieldIds('party.organisation', ORGANISATION_FIELDS),
    ...(input.identifiers.length === 0
      ? {}
      : fieldIds('party.organisation_identifier', ['scheme', 'identifier'])),
  };
}

export function partyHandlers({ notFound, refuse }: PartyDependencies) {
  /** The caller's person, made from their account on the first request. */
  async function ownPerson(tx: Tx, context: PartyContext): Promise<Id> {
    const { userId, email } = context.session;
    const found = await personIdForUser(tx, userId);
    if (found !== null) return found;
    const { personId, created } = await ensurePersonForUser(tx, { userId, email: await email() });
    if (created) {
      await context.audit.record({
        action: 'party.person.created',
        entityId: personId,
        changes: fieldIds('party.person', ['email', 'user_id']),
      });
    }
    return personId;
  }

  async function profile(tx: Tx, personId: Id): Promise<Profile> {
    const db = partyDb(tx);
    const person = await db
      .selectFrom('party.person')
      .select(['given_name', 'family_name', 'email', 'phone'])
      .where('id', '=', personId)
      .executeTakeFirstOrThrow();
    return {
      givenName: person.given_name,
      familyName: person.family_name,
      // Somebody with an account always has one (migration 0463).
      email: person.email ?? '',
      phone: person.phone,
      consents: await currentConsents(db, personId),
      updatedAt: (await partChanged(tx, { id: personId, kind: 'person' }, 'details')).toISOString(),
    };
  }

  async function ownOrganisation(tx: Tx, organisationId: string): Promise<PortalOrganisation> {
    return (await portalOrganisation(tx, organisationId)) ?? Promise.reject(notFound());
  }

  async function getProfile({ tx, context }: Args<unknown>): Promise<Profile> {
    return profile(tx, await ownPerson(tx, context));
  }

  async function updateProfile({
    tx,
    context,
    input,
  }: Args<{ body: ProfileInput }>): Promise<Profile> {
    const personId = await ownPerson(tx, context);
    const { givenName, familyName, phone } = input.body;
    const db = partyDb(tx);
    const next = {
      given_name: givenName,
      family_name: familyName,
      phone: phone === undefined || phone === '' ? null : phone,
    };
    const current = await db
      .selectFrom('party.person')
      .select(['given_name', 'family_name', 'phone'])
      .where('id', '=', personId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    await db
      .updateTable('party.person')
      .set({ ...next, updated_by: context.membership.id })
      .where('id', '=', personId)
      .execute();
    await writeHistory(
      db,
      { id: personId, kind: 'person' },
      context.membership.id,
      fieldChanges('person', current, next),
    );
    await context.audit.record({
      action: 'party.person.updated',
      entityId: personId,
      changes: fieldIds('party.person', ['given_name', 'family_name', 'phone']),
    });
    return profile(tx, personId);
  }

  async function recordConsent({
    tx,
    context,
    input,
  }: Args<{ body: ConsentChange }>): Promise<Consent> {
    const personId = await ownPerson(tx, context);
    const { purpose, channel, state, privacyNoticeVersion } = input.body;
    if (!purposeAllows(await consentPurposesIn(tx), purpose, state)) {
      throw refuse?.(400, partyMessages.purposeNotOffered) ?? notFound();
    }
    const row = await partyDb(tx)
      .insertInto('party.consent')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        person_id: personId,
        purpose,
        channel,
        state,
        privacy_notice_version: privacyNoticeVersion,
        source: 'portal',
        recorded_by: context.membership.id,
      }))
      .returning(['id', 'recorded_at'])
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'party.consent.recorded',
      entityId: row.id,
      changes: fieldIds('party.consent', ['purpose', 'channel', 'state', 'privacy_notice_version']),
    });
    return {
      purpose,
      channel,
      state,
      privacyNoticeVersion,
      recordedAt: row.recorded_at.toISOString(),
    };
  }

  async function listMyOrganisations({
    tx,
    context,
  }: Args<unknown>): Promise<PortalOrganisationList> {
    const personId = await ownPerson(tx, context);
    return { organisations: await organisationsOfContact(tx, personId) };
  }

  async function createOrganisation({
    tx,
    context,
    input,
  }: Args<{ body: OrganisationInput }>): Promise<PortalOrganisation> {
    const personId = await ownPerson(tx, context);
    const { organisationId, relationshipId } = await insertOrganisation(
      tx,
      { membershipId: context.membership.id },
      personId,
      input.body,
    );
    await context.audit.record({
      action: 'party.organisation.created',
      entityId: organisationId,
      changes: organisationChanges(input.body),
    });
    await context.audit.record({
      action: 'party.relationship.created',
      entityId: relationshipId,
      changes: fieldIds('party.relationship', ['type', 'subject_id', 'object_id']),
    });
    return ownOrganisation(tx, organisationId);
  }

  function getMyOrganisation({
    tx,
    input,
  }: Args<{ params: { organisationId: string } }>): Promise<PortalOrganisation> {
    return ownOrganisation(tx, input.params.organisationId);
  }

  async function updateMyOrganisation({
    tx,
    context,
    input,
  }: Args<{
    params: { organisationId: string };
    body: OrganisationInput;
  }>): Promise<PortalOrganisation> {
    const { organisationId } = input.params;
    if (await changesNeedApproval(tx, organisationId)) {
      throw refuse?.(409, changeRequestMessages.needsApproval) ?? notFound();
    }
    const before = await ownOrganisation(tx, organisationId);
    const found = await updateOrganisation(
      tx,
      { membershipId: context.membership.id },
      organisationId,
      input.body,
    );
    if (!found) throw notFound();
    const held = new Map(before.identifiers.map((one) => [one.scheme, one.identifier]));
    await writeHistory(
      partyDb(tx),
      { id: organisationId, kind: 'organisation' },
      context.membership.id,
      [
        ...fieldChanges(
          'organisation',
          organisationColumns({
            ...before,
            registeredAddress: {
              ...before.registeredAddress,
              line2: before.registeredAddress.line2 ?? '',
            },
            website: before.website ?? '',
          }),
          organisationColumns(input.body),
        ),
        ...input.body.identifiers
          .filter(({ scheme, identifier }) => held.get(scheme) !== identifier)
          .map(({ scheme, identifier }) => {
            const old = held.get(scheme);
            return {
              field: 'organisation.identifier' as const,
              before: old === undefined ? null : orgIdForm(scheme, old),
              after: orgIdForm(scheme, identifier),
            };
          }),
      ],
    );
    await context.audit.record({
      action: 'party.organisation.updated',
      entityId: organisationId,
      changes: organisationChanges(input.body),
    });
    return ownOrganisation(tx, organisationId);
  }

  async function listOrganisations({
    tx,
    input,
  }: Args<{ query: OrganisationQuery }>): Promise<OrganisationPage> {
    return (await findOrganisations(tx, input.query)) ?? Promise.reject(notFound());
  }

  async function getOrganisation({
    tx,
    context,
    input,
  }: Args<{ params: { organisationId: string } }>): Promise<ConsoleOrganisation> {
    const { organisationId } = input.params;
    const found = await consoleOrganisation(tx, organisationId);
    if (found === null) throw notFound();
    await context.audit.read({ action: 'party.organisation.viewed', entityId: organisationId });
    return found;
  }

  async function getPerson({
    tx,
    context,
    input,
  }: Args<{ params: { personId: string } }>): Promise<ConsolePerson> {
    const { personId } = input.params;
    const db = partyDb(tx);
    const person = await db
      .selectFrom('party.person')
      .select(['id', 'given_name', 'family_name', 'email', 'phone', 'updated_at', 'user_id'])
      .where('id', '=', personId)
      .executeTakeFirst();
    if (person === undefined) throw notFound();
    const mergedInto = await survivorOf(db, personId);
    await context.audit.read({ action: 'party.person.viewed', entityId: personId });
    return {
      id: person.id,
      givenName: person.given_name,
      familyName: person.family_name,
      email: person.email,
      phone: person.phone,
      hasAccount: person.user_id !== null,
      organisations: (await organisationsOfContact(tx, personId)).map(({ id, name }) => ({
        id,
        name,
      })),
      consents: await currentConsents(db, personId),
      updatedAt: person.updated_at.toISOString(),
      ...(mergedInto === null ? {} : { mergedInto }),
    };
  }

  /** Each person named is a sensitive read, as in the list of possible duplicates. */
  async function listSamePersonRecords({
    tx,
    context,
    input,
  }: Args<{ params: { personId: string } }>): Promise<SamePersonRecords> {
    const found = await samePersonRecords(tx, input.params.personId);
    if (found === null) throw notFound();
    for (const { id } of found.records) {
      await context.audit.read({ action: 'party.person.viewed', entityId: id });
    }
    return found;
  }

  return {
    getProfile,
    updateProfile,
    recordConsent,
    listMyOrganisations,
    createOrganisation,
    getMyOrganisation,
    updateMyOrganisation,
    listOrganisations,
    getOrganisation,
    getPerson,
    listSamePersonRecords,
  };
}

/** Scope rules for the portal routes (ADR 0004). */
export const partyResolvers = {
  /**
   * The caller's own person, which every `own_person` route finds or creates
   * from the session and never takes from the request. No person exists
   * before the first visit, so there is nothing to refuse here.
   */
  own_person: (): Promise<boolean> => Promise.resolve(true),

  /** An organisation the session's person is a current contact for. */
  own_organisation: async ({
    tx,
    userId,
    input,
  }: {
    readonly tx: Tx;
    readonly userId: string;
    readonly input: { readonly params: unknown };
  }): Promise<boolean> => {
    const params = partyRoutes.getMyOrganisation.params.safeParse(input.params);
    if (!params.success) return false;
    const personId = await personIdForUser(tx, userId);
    return personId !== null && isCurrentContact(tx, personId, params.data.organisationId);
  },
};
