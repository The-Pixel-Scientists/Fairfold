// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Letting trustees into the portal (#394, ADR 0069), and whose pages they
// are. Staff invite a person who holds an open seat. The invitation goes to
// one address and its token is kept only as a hash. Whoever takes it up
// must be signed in to the portal with that address; their account is then
// tied to the person on the shared record and given the trustee role. A
// person whose record already has an account here needs no invitation.
//
// Every trustee page finds the person through this access, then the groups
// they hold an open seat on. With no access, or no seat, a page reads as
// missing, whatever the account's roles say.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { addMonths, governanceMessages, governanceRefusals } from '../contracts/index.ts';
import type {
  JoinBoard,
  TrusteeAccessList,
  TrusteeAccessStatus,
  TrusteeInvite,
} from '../contracts/index.ts';
import {
  fieldProblem,
  governanceDb,
  isTaken,
  todayFor,
  type Args,
  type GovernanceDependencies,
  type PersonalContext,
  type Tx,
} from './context.ts';
import { readSettings } from './settings.ts';

/** A stored time as text, or null where there is none. */
const when = (time: Date | null | undefined): string | null => time?.toISOString() ?? null;

const { crypto } = globalThis;

export interface PersonalArgs<I> extends Args<I> {
  readonly context: PersonalContext;
}

export interface AccessParams {
  readonly params: { readonly accessId: string };
}

/** The token is 256 random bits, so a slow hash would add nothing. */
async function hashOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Buffer.from(digest).toString('hex');
}

const newToken = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

/** Open seats today, or one person's. */
export async function openSeats(tx: Tx, today: string, personId?: string) {
  const query = governanceDb(tx)
    .selectFrom('governance.board_member as s')
    .innerJoin('governance.board as b', 'b.id', 's.board_id')
    .select((eb) => [
      's.board_id',
      's.person_id',
      's.role',
      eb.cast<string | null>('s.started_on', 'text').as('started_on'),
      eb.cast<string | null>('s.term_ends_on', 'text').as('term_ends_on'),
      'b.name',
      'b.kind',
      'b.description',
    ])
    .where('b.archived_at', 'is', null)
    .where((eb) => eb.or([eb('s.started_on', 'is', null), eb('s.started_on', '<=', today)]))
    .where((eb) => eb.or([eb('s.ended_on', 'is', null), eb('s.ended_on', '>', today)]))
    .orderBy('b.name')
    .orderBy('s.id');
  return (personId === undefined ? query : query.where('s.person_id', '=', personId)).execute();
}

/** When each person last confirmed their declarations. */
export async function confirmations(
  tx: Tx,
  personIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (personIds.length === 0) return new Map();
  const rows = await governanceDb(tx)
    .selectFrom('governance.interest_confirmation')
    .select((eb) => [
      'person_id',
      eb.cast<string>(eb.fn.max('confirmed_on'), 'text').as('confirmed_on'),
    ])
    .where('person_id', 'in', [...new Set(personIds)])
    .groupBy('person_id')
    .execute();
  return new Map(rows.map((row) => [row.person_id, row.confirmed_on]));
}

/** The date to confirm again by, or null for someone who never has. */
export const confirmAgainOn = (confirmedOn: string | null, months: number): string | null =>
  confirmedOn === null ? null : addMonths(confirmedOn, months);

export interface Trustee {
  readonly personId: string;
  readonly today: string;
  readonly seats: Awaited<ReturnType<typeof openSeats>>;
}

const activeAccess = (tx: Tx, membershipId: string) =>
  governanceDb(tx)
    .selectFrom('governance.trustee_access')
    .select('person_id')
    .where('membership_id', '=', membershipId)
    .where('status', '=', 'active')
    .executeTakeFirst();

/** Whether the account has been let into the trustees' pages, whatever roles it holds. */
export const isTrustee = async (tx: Tx, membershipId: string): Promise<boolean> =>
  (await activeAccess(tx, membershipId)) !== undefined;

/** Who the caller is, and their open seats. Refused where they have neither. */
export async function trusteeOf(
  deps: GovernanceDependencies,
  tx: Tx,
  membershipId: string,
): Promise<Trustee> {
  const access = await activeAccess(tx, membershipId);
  if (access === undefined) throw deps.refuse(409, governanceRefusals.notTrustee);
  const today = await todayFor(deps, tx);
  const seats = await openSeats(tx, today, access.person_id);
  if (seats.length === 0) throw deps.refuse(409, governanceRefusals.notTrustee);
  return { personId: access.person_id, today, seats };
}

export function trusteeAccessHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function readAccess(tx: Tx): Promise<TrusteeAccessList> {
    const [today, settings] = await Promise.all([todayFor(deps, tx), readSettings(tx)]);
    const seats = await openSeats(tx, today);
    const access = await governanceDb(tx)
      .selectFrom('governance.trustee_access')
      .select((eb) => [
        'id',
        'person_id',
        'status',
        'email',
        'expires_at',
        'accepted_at',
        eb('expires_at', '<=', eb.fn<Date>('now')).as('expired'),
      ])
      .where('status', '<>', 'ended')
      .execute();
    // Someone whose last seat has ended stays on the list while they have access, so it can be ended.
    const personIds = [
      ...new Set([...seats.map((seat) => seat.person_id), ...access.map((row) => row.person_id)]),
    ];
    const [people, emails, confirmed, interests] = await Promise.all([
      deps.people(tx, personIds),
      deps.trustees.emails(tx, personIds),
      confirmations(tx, personIds),
      personIds.length === 0
        ? []
        : governanceDb(tx)
            .selectFrom('governance.declared_interest')
            .select((eb) => ['person_id', eb.fn.countAll<string>().as('count')])
            .where('person_id', 'in', personIds)
            .where((eb) => eb.or([eb('ended_on', 'is', null), eb('ended_on', '>', today)]))
            .groupBy('person_id')
            .execute(),
    ]);
    const accessOf = new Map(access.map((row) => [row.person_id, row]));
    const counts = new Map(interests.map((row) => [row.person_id, Number(row.count)]));
    const statusOf = (row: (typeof access)[number] | undefined): TrusteeAccessStatus => {
      if (row === undefined) return 'none';
      if (row.status === 'active') return 'active';
      return row.expired === true ? 'expired' : 'invited';
    };
    return {
      today,
      people: personIds
        .map((personId) => {
          const row = accessOf.get(personId);
          const confirmedOn = confirmed.get(personId) ?? null;
          const due = confirmAgainOn(confirmedOn, settings.interestsMonths);
          return {
            personId,
            name: people.get(personId)?.name ?? null,
            boards: seats
              .filter((seat) => seat.person_id === personId)
              .map((seat) => ({ id: seat.board_id, name: seat.name })),
            accessId: row?.id ?? null,
            status: statusOf(row),
            email: row?.email ?? emails.get(personId) ?? null,
            expiresAt: when(row?.expires_at),
            since: when(row?.accepted_at),
            interests: counts.get(personId) ?? 0,
            confirmedOn,
            confirmationDue: due === null || due <= today,
          };
        })
        .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', LANGUAGE)),
    };
  }

  const listTrusteeAccess = ({ tx }: Args<unknown>): Promise<TrusteeAccessList> => readAccess(tx);

  async function end(tx: Tx, accessId: string, actor: string): Promise<void> {
    await governanceDb(tx)
      .updateTable('governance.trustee_access')
      .set({ status: 'ended', updated_by: actor })
      .where('id', '=', accessId)
      .execute();
  }

  async function inviteTrustee({
    tx,
    context,
    input,
  }: PersonalArgs<{ body: TrusteeInvite }>): Promise<TrusteeAccessList> {
    const { personId, email } = input.body;
    const actor = context.membership.id;
    const person = (await deps.people(tx, [personId])).get(personId);
    if (person === undefined) throw field('personId', governanceMessages.person);
    if (!person.current) throw deps.refuse(409, governanceRefusals.personGone);
    if ((await openSeats(tx, await todayFor(deps, tx), personId)).length === 0) {
      throw deps.refuse(409, governanceRefusals.noSeat);
    }
    const db = governanceDb(tx);
    const waiting = await db
      .selectFrom('governance.trustee_access')
      .select((eb) => ['id', 'status', eb('expires_at', '<=', eb.fn<Date>('now')).as('expired')])
      .where('person_id', '=', personId)
      .where('status', '<>', 'ended')
      .forUpdate()
      .executeTakeFirst();
    if (waiting !== undefined) {
      if (waiting.status === 'active' || waiting.expired !== true) {
        throw deps.refuse(409, governanceRefusals.hasAccess);
      }
      await end(tx, waiting.id, actor);
    }
    const token = newToken();
    let accessId: string;
    try {
      const token_hash = await hashOf(token);
      ({ id: accessId } = await db
        .insertInto('governance.trustee_access')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          person_id: personId,
          email,
          token_hash,
          created_by: actor,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (isTaken(error)) throw deps.refuse(409, governanceRefusals.hasAccess);
      throw error;
    }
    const membershipId = await deps.trustees.membershipOf(tx, personId);
    if (membershipId === null) {
      await context.audit.record({
        action: 'governance.trustee_access.invited',
        entityId: accessId,
        changes: { 'governance.trustee_access.email': {} },
      });
      await deps.trustees.invite(tx, context, email, token);
    } else {
      await activate(tx, context, accessId, membershipId);
    }
    return readAccess(tx);
  }

  /** Tie the account to the access and give it the role. */
  async function activate(
    tx: Tx,
    context: PersonalContext,
    accessId: string,
    membershipId: string,
  ): Promise<void> {
    try {
      await governanceDb(tx)
        .updateTable('governance.trustee_access')
        .set({
          status: 'active',
          membership_id: membershipId,
          updated_by: context.membership.id,
        })
        .where('id', '=', accessId)
        .execute();
    } catch (error) {
      // One account is one person: it already opens someone else's pages.
      if (isTaken(error)) throw deps.refuse(409, governanceRefusals.invitation);
      throw error;
    }
    await deps.trustees.setRole(tx, context, membershipId, true);
    await context.audit.record({
      action: 'governance.trustee_access.accepted',
      entityId: accessId,
      changes: { 'governance.trustee_access.membership_id': { after: membershipId } },
    });
  }

  async function endTrusteeAccess({
    tx,
    context,
    input,
  }: PersonalArgs<AccessParams>): Promise<TrusteeAccessList> {
    const { accessId } = input.params;
    const found = await governanceDb(tx)
      .selectFrom('governance.trustee_access')
      .select(['status', 'membership_id'])
      .where('id', '=', accessId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.status === 'ended') throw deps.refuse(409, governanceRefusals.accessEnded);
    await end(tx, accessId, context.membership.id);
    if (found.membership_id !== null) {
      await deps.trustees.setRole(tx, context, found.membership_id, false);
    }
    await context.audit.record({
      action: 'governance.trustee_access.ended',
      entityId: accessId,
      changes: { 'governance.trustee_access.status': { before: found.status, after: 'ended' } },
    });
    return readAccess(tx);
  }

  /** One refusal for every reason, so a link says nothing about who it was for. */
  async function joinBoard({
    tx,
    context,
    input,
  }: PersonalArgs<{ body: JoinBoard }>): Promise<{ joined: true }> {
    const refused = () => deps.refuse(409, governanceRefusals.invitation);
    const [token_hash, email] = await Promise.all([
      hashOf(input.body.token),
      context.session.email(),
    ]);
    const invitation = await governanceDb(tx)
      .selectFrom('governance.trustee_access')
      .select(['id', 'person_id'])
      .where('token_hash', '=', token_hash)
      .where('email', '=', email.trim().toLowerCase())
      .where('status', '=', 'invited')
      .where((eb) => eb('expires_at', '>', eb.fn<Date>('now')))
      .forUpdate()
      .executeTakeFirst();
    if (invitation === undefined) throw refused();
    const person = (await deps.people(tx, [invitation.person_id])).get(invitation.person_id);
    if (person?.current !== true) throw refused();
    await activate(tx, context, invitation.id, context.membership.id);
    return { joined: true };
  }

  return { listTrusteeAccess, inviteTrustee, endTrusteeAccess, joinBoard };
}
