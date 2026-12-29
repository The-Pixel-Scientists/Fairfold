// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people and teams on a case, and taking a case in (ADR 0037, ADR 0081).
// A case is added unrestricted, its people named and only then restricted,
// in one transaction, because the database lets nobody add a case they could
// not then have opened. Every change to who is on one goes through here, so
// each leaves its audit event and, for a caseload, the event the figures
// are made of.

import { funderToday } from '@pixel-scientists/db';

import {
  caseMessages,
  caseRefusals,
  type Case,
  type CaseInput,
  type ClientInput,
  type OnCaseInput,
  type RestrictionInput,
} from '../contracts/index.ts';
import {
  casesDb,
  isRefusedState,
  isTaken,
  tenantId,
  type Args,
  type CaseContext,
  type CaseDependencies,
  type OfCase,
  type Tx,
} from './context.ts';
import { takesIn } from './intake.ts';
import type { readHandlers } from './read.ts';
import { casesFrom, within } from './rows.ts';
import { offered, readLists, readService, type ServiceRow } from './settings.ts';

/** Letters and digits that are not read for one another. 32 of them, so a random byte picks fairly. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A new reference, `K7F-2QM`. Random, so that a gap in them never shows a hidden case. */
export function newReference(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
  const letters = Array.from(bytes, (byte) => LETTERS[byte % LETTERS.length] ?? '').join('');
  return `${letters.slice(0, 3)}-${letters.slice(3)}`;
}

/** The case's row, locked until the request ends, for a member who reaches it to change it. */
export async function lockCase(tx: Tx, caseId: string) {
  return casesDb(tx)
    .selectFrom('cases.case')
    .selectAll()
    .select((eb) => [
      eb.cast<string>('referred_on', 'text').as('referred'),
      eb.cast<string | null>('opened_on', 'text').as('opened'),
      eb.cast<string | null>('closed_on', 'text').as('closed'),
      eb.cast<string | null>('review_on', 'text').as('review'),
    ])
    .where('id', '=', caseId)
    .forNoKeyUpdate()
    .executeTakeFirst();
}

export type LockedCase = NonNullable<Awaited<ReturnType<typeof lockCase>>>;

type Who = { readonly membershipId: string | null; readonly teamId: string | null };

export function accessHandlers<Context extends CaseContext>(
  deps: CaseDependencies<Context>,
  read: ReturnType<typeof readHandlers<Context>>,
) {
  const { notFound, refuse } = deps;

  /** A case that can still be changed: erased ones keep only what the figures need. */
  async function changing(tx: Tx, caseId: string): Promise<LockedCase> {
    const row = await lockCase(tx, caseId);
    if (row === undefined) throw notFound();
    if (row.erased_at !== null) throw refuse(409, caseRefusals.erased);
    return row;
  }

  const entry = (tx: Tx, caseId: string, { membershipId, teamId }: Who) => {
    const query = casesDb(tx)
      .selectFrom('cases.case_access')
      .select(['id', 'kind', 'membership_id', 'team_id'])
      .where('case_id', '=', caseId)
      .where('kind', '<>', 'break_glass');
    return (
      membershipId === null
        ? query.where('team_id', '=', teamId)
        : query.where('membership_id', '=', membershipId)
    ).executeTakeFirst();
  };

  /** What the figures read: a case came into, or left, a caseload today. */
  async function caseloadEvent(
    tx: Tx,
    context: Context,
    of: { readonly id: string; readonly service_id: string },
    kind: 'assigned' | 'unassigned',
    { membershipId, teamId }: Who,
    on?: string,
  ) {
    const day = on ?? (await funderToday(tx));
    await casesDb(tx)
      .insertInto('cases.case_event')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: of.id,
        kind,
        service_id: of.service_id,
        membership_id: membershipId,
        team_id: teamId,
        happened_on: day,
        created_by: context.membership.id,
      }))
      .execute();
  }

  /** Puts someone on a case, or changes how they are on it. False when nothing changed. */
  async function putOn(
    tx: Tx,
    context: Context,
    of: { readonly id: string; readonly service_id: string },
    kind: 'assigned' | 'named',
    who: Who,
  ): Promise<boolean> {
    const before = await entry(tx, of.id, who);
    if (before?.kind === kind) return false;
    if (before === undefined) {
      await casesDb(tx)
        .insertInto('cases.case_access')
        .values((eb) => ({
          tenant_id: tenantId(eb),
          case_id: of.id,
          kind,
          membership_id: who.membershipId,
          team_id: who.teamId,
          created_by: context.membership.id,
        }))
        .execute();
    } else {
      await casesDb(tx)
        .updateTable('cases.case_access')
        .set({ kind })
        .where('id', '=', before.id)
        .execute();
    }
    if (kind === 'assigned') await caseloadEvent(tx, context, of, 'assigned', who);
    if (before?.kind === 'assigned') await caseloadEvent(tx, context, of, 'unassigned', who);
    await context.audit.record({
      action: 'cases.case.person_added',
      entityId: of.id,
      changes: {
        ...(who.membershipId === null
          ? { 'cases.case_access.team_id': { after: who.teamId } }
          : { 'cases.case_access.membership_id': { after: who.membershipId } }),
        'cases.case_access.kind': { before: before?.kind ?? null, after: kind },
      },
    });
    return true;
  }

  /** Whoever keeps a case to its people has to be one of them, or the case would leave their sight as they did it. */
  async function keepCallerOn(tx: Tx, context: Context, of: LockedCase) {
    const { id } = context.membership;
    if ((await entry(tx, of.id, { membershipId: id, teamId: null })) !== undefined) return;
    const teams = (await deps.teams(tx)).filter(
      ({ inUse, members }) => inUse && members.includes(id),
    );
    for (const team of teams) {
      if ((await entry(tx, of.id, { membershipId: null, teamId: team.id })) !== undefined) return;
    }
    await putOn(tx, context, of, 'named', { membershipId: id, teamId: null });
  }

  /** The team that takes in a service's cases, which must have somebody in it. */
  async function intakeTeam(tx: Tx, service: ServiceRow): Promise<string | null> {
    if (service.intake_team_id === null) return null;
    const team = (await deps.teams(tx)).find(({ id }) => id === service.intake_team_id);
    const staffed = team?.inUse === true && team.members.length > 0;
    if (!staffed && service.opens_to === 'people_on_it') throw refuse(409, caseRefusals.teamEmpty);
    return staffed ? team.id : null;
  }

  async function usable(tx: Tx, serviceId: string): Promise<ServiceRow> {
    const service = await readService(tx, serviceId);
    if (service?.archived_at !== null) throw refuse(409, caseRefusals.serviceGone);
    return service;
  }

  /** The CRM person or organisation given, refused unless the member can read CRM and it is there. */
  async function linked(
    tx: Tx,
    context: Context,
    kind: 'people' | 'organisations',
    id: string | null,
  ): Promise<string | null> {
    if (id === null) return null;
    if (!context.membership.permissions.has('crm.records.read')) throw notFound();
    if (!(await deps[kind](tx, [id])).has(id)) throw notFound();
    return id;
  }

  const clientValues = (client: ClientInput) => ({
    given_name: client.givenName,
    family_name: client.familyName,
    known_as: client.knownAs,
    pronouns: client.pronouns,
    born_on: client.bornOn,
    email: client.email,
    email_reminders: client.emailReminders,
    phone: client.phone,
    address: client.address,
    language: client.language,
    contact_advice: client.contactAdvice,
    emergency_contact: client.emergencyContact,
  });

  /** A date of birth is a day in living memory. */
  function checkBorn(bornOn: string | null, today: string, field: string): void {
    if (bornOn !== null && (bornOn > today || bornOn < '1890-01-01')) {
      throw refuse(400, caseRefusals.tooLate, [{ field, message: caseMessages.bornOn }]);
    }
  }

  // --------------------------------------------------------------- the routes

  async function createCase({ tx, context, input }: Args<Context, { body: CaseInput }>) {
    const { body } = input;
    const by = context.membership.id;
    const db = casesDb(tx);
    const today = await funderToday(tx);
    if (body.referredOn > today) {
      throw refuse(400, caseRefusals.tooLate, [
        { field: 'body.referredOn', message: caseRefusals.tooLate },
      ]);
    }
    const service = await usable(tx, body.serviceId);
    const { lists } = await readLists(tx);
    if (!offered(lists, 'priorities', body.priority) || !offered(lists, 'sources', body.source)) {
      throw refuse(409, caseRefusals.listGone);
    }
    const team = await intakeTeam(tx, service);
    const partner = await linked(tx, context, 'organisations', body.referrerOrganisationId ?? null);

    if (body.formResponseId !== null) {
      if (!takesIn(context, service, await deps.teams(tx))) {
        throw refuse(409, caseRefusals.formNoAccess);
      }
      const response = await deps.response(tx, body.formResponseId);
      if (response === null || response.formId !== service.form_id) throw notFound();
      await db
        .insertInto('cases.taken_response')
        .values((eb) => ({ tenant_id: tenantId(eb), form_response_id: response.id }))
        .execute()
        .catch((error: unknown) => {
          throw isTaken(error) ? refuse(409, caseRefusals.takenIn) : error;
        });
    }

    let clientId = body.clientId;
    if (clientId !== null) {
      const known = await within(casesFrom(tx), deps.reach(context, 'reachable'))
        .select('cases.client.id')
        .where('cases.client.id', '=', clientId)
        .where('cases.client.erased_at', 'is', null)
        .executeTakeFirst();
      if (known === undefined) throw notFound();
    } else {
      const { client } = body;
      if (client === null) throw notFound();
      checkBorn(client.bornOn, today, 'body.client.bornOn');
      const personId = await linked(tx, context, 'people', client.personId ?? null);
      // Made here and not read back: nobody can read a client until one of their cases lets them.
      const newId = globalThis.crypto.randomUUID();
      clientId = newId;
      await db
        .insertInto('cases.client')
        .values((eb) => ({
          tenant_id: tenantId(eb),
          id: newId,
          ...clientValues(client),
          person_id: personId,
          created_by: by,
          updated_by: by,
        }))
        .execute();
    }

    const client = clientId;
    let id: string | undefined;
    for (let tries = 0; id === undefined && tries < 5; tries += 1) {
      const made = await db
        .insertInto('cases.case')
        .values((eb) => ({
          tenant_id: tenantId(eb),
          reference: newReference(),
          client_id: client,
          service_id: service.id,
          state: 'referred',
          priority: body.priority,
          referral_reason: body.reason,
          referral_source: body.source,
          referred_on: body.referredOn,
          referrer: body.referrer,
          referrer_contact: body.referrerContact,
          referrer_organisation_id: partner,
          form_response_id: body.formResponseId,
          created_by: by,
          updated_by: by,
        }))
        // A reference already used, perhaps by a case the member cannot see: try another.
        .onConflict((oc) => oc.constraint('case_reference_unique').doNothing())
        .returning('id')
        .executeTakeFirst();
      id = made?.id;
    }
    if (id === undefined) throw new Error('No free reference was found for the case.');

    const added = { id, service_id: service.id };
    await db
      .insertInto('cases.case_event')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: added.id,
        kind: 'state',
        to_state: 'referred',
        service_id: service.id,
        happened_on: body.referredOn,
        created_by: by,
      }))
      .execute();
    await context.audit.record({
      action: 'cases.case.created',
      entityId: id,
      changes: {
        'cases.case.reference': {},
        'cases.case.service_id': { after: service.id },
        'cases.case.referred_on': { after: body.referredOn },
      },
    });
    if (team !== null)
      await putOn(tx, context, added, 'named', { membershipId: null, teamId: team });
    await putOn(tx, context, added, 'named', { membershipId: by, teamId: null });
    if (service.opens_to === 'people_on_it') await setRestricted(tx, context, id, true, null);
    return read.readCase(tx, context, id);
  }

  async function setRestricted(
    tx: Tx,
    context: Context,
    caseId: string,
    restricted: boolean,
    reason: string | null,
  ) {
    await casesDb(tx)
      .updateTable('cases.case')
      .set({ restricted, restriction_reason: reason, updated_by: context.membership.id })
      .where('id', '=', caseId)
      .execute();
    await context.audit.record({
      action: restricted ? 'cases.case.restricted' : 'cases.case.restriction_lifted',
      entityId: caseId,
      changes: {
        'cases.case.restricted': { before: !restricted, after: restricted },
        ...(reason === null ? {} : { 'cases.case.restriction_reason': { after: reason } }),
      },
    });
  }

  async function updateCaseClient({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: ClientInput }>): Promise<Case> {
    const { caseId } = input.params;
    const { body } = input;
    const row = await changing(tx, caseId);
    checkBorn(body.bornOn, await funderToday(tx), 'body.bornOn');
    const db = casesDb(tx);
    const before = await db
      .selectFrom('cases.client')
      .selectAll()
      .select((eb) => eb.cast<string | null>('born_on', 'text').as('born'))
      .where('id', '=', row.client_id)
      .forUpdate()
      .executeTakeFirst();
    if (before === undefined) throw notFound();
    const values: Record<string, string | boolean | null> = clientValues(body);
    if (body.personId !== undefined && body.personId !== before.person_id) {
      values['person_id'] = await linked(tx, context, 'people', body.personId);
    }
    const was: Record<string, unknown> = { ...before, born_on: before.born };
    const changed = Object.keys(values).filter((column) => was[column] !== values[column]);
    if (changed.length === 0) return read.readCase(tx, context, caseId);
    await db
      .updateTable('cases.client')
      .set({
        ...values,
        ...(changed.includes('person_id') ? { merged_from: [] } : {}),
        updated_by: context.membership.id,
      })
      .where('id', '=', row.client_id)
      .execute();
    await context.audit.record({
      action: 'cases.case.client_updated',
      entityId: caseId,
      changes: Object.fromEntries(changed.map((column) => [`cases.client.${column}`, {}])),
    });
    return read.readCase(tx, context, caseId);
  }

  async function addToCase({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: OnCaseInput }>): Promise<Case> {
    const { caseId } = input.params;
    const { kind, memberId, teamId } = input.body;
    const row = await changing(tx, caseId);
    if (memberId !== null) {
      // Someone who could not open it anyway would only look as if they were looking after it.
      if (!(await deps.membersWith(tx, 'cases.cases.read')).includes(memberId)) {
        throw refuse(409, caseRefusals.notMember);
      }
    } else if (!(await deps.teams(tx)).some(({ id, inUse }) => id === teamId && inUse)) {
      throw refuse(409, caseRefusals.noTeam);
    }
    if (!(await putOn(tx, context, row, kind, { membershipId: memberId, teamId }))) {
      throw refuse(409, caseRefusals.alreadyOn);
    }
    return read.readCase(tx, context, caseId);
  }

  async function removeFromCase({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { accessId: string } }>): Promise<undefined> {
    const { caseId, accessId } = input.params;
    const row = await changing(tx, caseId);
    const db = casesDb(tx);
    const people = await db
      .selectFrom('cases.case_access')
      .select(['id', 'kind', 'membership_id', 'team_id'])
      .where('case_id', '=', caseId)
      .where('kind', '<>', 'break_glass')
      .execute();
    const leaving = people.find(({ id }) => id === accessId);
    if (leaving === undefined) throw notFound();
    if (row.restricted && people.length === 1) throw refuse(409, caseRefusals.lastPerson);
    const who = { membershipId: leaving.membership_id, teamId: leaving.team_id };
    // Written first: whoever takes themselves off a case can write nothing about it afterwards.
    if (leaving.kind === 'assigned') await caseloadEvent(tx, context, row, 'unassigned', who);
    await context.audit.record({
      action: 'cases.case.person_removed',
      entityId: caseId,
      changes:
        who.membershipId === null
          ? { 'cases.case_access.team_id': { before: who.teamId } }
          : { 'cases.case_access.membership_id': { before: who.membershipId } },
    });
    await db
      .deleteFrom('cases.case_access')
      .where('id', '=', accessId)
      .execute()
      .catch((error: unknown) => {
        throw isRefusedState(error) ? refuse(409, caseRefusals.lastPerson) : error;
      });
    return undefined;
  }

  async function restrictCase({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: RestrictionInput }>): Promise<Case> {
    const { caseId } = input.params;
    const { restricted, reason } = input.body;
    const row = await changing(tx, caseId);
    if (!restricted && !row.restricted) throw refuse(409, caseRefusals.notRestricted);
    if (restricted && row.restricted && row.restriction_reason === reason) {
      return read.readCase(tx, context, caseId);
    }
    if (restricted && !row.restricted) await keepCallerOn(tx, context, row);
    await setRestricted(tx, context, caseId, restricted, restricted ? reason : null);
    return read.readCase(tx, context, caseId);
  }

  return {
    changing,
    intakeTeam,
    usable,
    linked,
    putOn,
    keepCallerOn,
    setRestricted,
    createCase,
    updateCaseClient,
    addToCase,
    removeFromCase,
    restrictCase,
  };
}
