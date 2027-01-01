// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who may enter a round (#194, migration 0287), matched with its contracts
// in apps/api/src/modules.ts, and the checks the portal runs with it. A round
// with no entry row is open to all. An invited round takes an organisation
// that holds a standing invitation, or whose expression of interest in the
// round that feeds it was accepted and released. A round that sets months
// to wait refuses an organisation whose application in the same programme
// was declined, and released, more recently than that. The audit records
// ids, the access, the feeding round and the months, never an invitation's
// note.

import type { DB } from '@pixel-scientists/db/generated/grants';
import { organisationNames, partiesGone } from '@pixel-scientists/party/server';

import { applicantNames } from '../applicants.ts';
import type {
  RoundHost,
  EntryLinks,
  InvitationInput,
  RoundEntry,
  RoundEntryInput,
} from '../../contracts/index.ts';
import { entryMessages, invitationInputSchema } from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import type { MessageDependencies } from '../messages/context.ts';
import type { NoteArgs } from '../notes/context.ts';
import { partChanged } from './changed.ts';
import type { Tx } from './tables.ts';

type EntryTables = Pick<
  DB,
  | 'grants.round_entry'
  | 'grants.round_invitation'
  | 'grants.round'
  | 'grants.application'
  | 'grants.decision'
>;

const entryDb = (tx: Tx) => tx.$extendTables<EntryTables>();

// The audited fields, by their classified column ids.
const ACCESS = 'grants.round_entry.access';
const INTEREST = 'grants.round_entry.interest_round_id';
const MONTHS = 'grants.round_entry.reapply_after_months';
const INVITATION = 'grants.round_invitation.id';
const ORGANISATION = 'grants.round_invitation.organisation_id';

type OneRound = { params: { roundId: string } };
type OneInvitation = { params: { roundId: string; invitationId: string } };

const iso = (value: Date | string) => new Date(value).toISOString();

/** The round's entry rules, or the open defaults when it has none. */
export async function entryOf(tx: Tx, roundId: string) {
  const row = await entryDb(tx)
    .selectFrom('grants.round_entry')
    .select([
      'access',
      'interest_round_id',
      'reapply_after_months',
      'applicants',
      'host',
      'referees_wanted',
    ])
    .where('round_id', '=', roundId)
    .executeTakeFirst();
  return {
    access: row?.access === 'invited' ? ('invited' as const) : ('open' as const),
    interestRoundId: row?.interest_round_id ?? null,
    reapplyAfterMonths: row?.reapply_after_months ?? null,
    applicants:
      row?.applicants === 'individuals' ? ('individuals' as const) : ('organisations' as const),
    host: (row?.host ?? 'none') as RoundHost,
    refereesWanted: row?.referees_wanted ?? 0,
  };
}

/** Organisations whose expression of interest in `interestRoundId` was accepted and released, with it. */
async function acceptedInterest(tx: Tx, interestRoundId: string, organisationIds?: string[]) {
  let query = entryDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.decision as d', 'd.application_id', 'a.id')
    // The applicant party: the organisation, or the person for an individual's application (#209).
    .select((eb) => [
      'a.id',
      eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').$notNull().as('organisation_id'),
    ])
    .where('a.round_id', '=', interestRoundId)
    .where('d.outcome', '=', 'accepted')
    .where('d.released_at', 'is not', null)
    .orderBy('a.submitted_at')
    .orderBy('a.id');
  if (organisationIds !== undefined) {
    if (organisationIds.length === 0) return [];
    query = query.where(
      (eb) => eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id'),
      'in',
      organisationIds,
    );
  }
  return query.execute();
}

/** Of `organisationIds`, those the round lets in: all for an open round. */
export async function invitedOf(
  tx: Tx,
  roundId: string,
  organisationIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const entry = await entryOf(tx, roundId);
  if (entry.access === 'open') return new Set(organisationIds);
  if (organisationIds.length === 0) return new Set();
  const invited = await entryDb(tx)
    .selectFrom('grants.round_invitation')
    .select('organisation_id')
    .where('round_id', '=', roundId)
    .where('revoked_at', 'is', null)
    .where('organisation_id', 'in', [...organisationIds])
    .execute();
  const fromInterest =
    entry.interestRoundId === null
      ? []
      : await acceptedInterest(tx, entry.interestRoundId, [...organisationIds]);
  return new Set([
    ...invited.map((row) => row.organisation_id),
    ...fromInterest.map((row) => row.organisation_id),
  ]);
}

/** Rounds of `roundIds` that only some organisations may enter, of which none of `organisationIds` is let in. */
export async function closedTo(
  tx: Tx,
  roundIds: readonly string[],
  organisationIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (roundIds.length === 0) return new Set();
  const invitedRounds = await entryDb(tx)
    .selectFrom('grants.round_entry')
    .select('round_id')
    .where('round_id', 'in', [...roundIds])
    .where('access', '=', 'invited')
    .execute();
  const closed = new Set<string>();
  for (const { round_id } of invitedRounds) {
    if ((await invitedOf(tx, round_id, organisationIds)).size === 0) closed.add(round_id);
  }
  return closed;
}

/**
 * The day an applicant (an organisation, or a person applying as themselves)
 * may apply to the round again, when a declined application in the same
 * programme makes it wait; null when it need not.
 */
export async function waitUntil(
  tx: Tx,
  roundId: string,
  applicantId: string,
): Promise<string | null> {
  const { reapplyAfterMonths } = await entryOf(tx, roundId);
  if (reapplyAfterMonths === null) return null;
  const latest = await entryDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.decision as d', 'd.application_id', 'a.id')
    .select('d.released_at')
    .where((eb) =>
      eb.or([
        eb('a.organisation_id', '=', applicantId),
        eb.and([
          eb('a.organisation_id', 'is', null),
          eb('a.applicant_person_id', '=', applicantId),
        ]),
      ]),
    )
    .where('a.round_id', '<>', roundId)
    .where('d.outcome', '=', 'declined')
    .where('d.released_at', 'is not', null)
    .where(
      'r.programme_id',
      '=',
      entryDb(tx).selectFrom('grants.round').select('programme_id').where('id', '=', roundId),
    )
    .orderBy('d.released_at', 'desc')
    .executeTakeFirst();
  if (latest?.released_at === null || latest?.released_at === undefined) return null;
  const until = new Date(latest.released_at);
  until.setUTCMonth(until.getUTCMonth() + reapplyAfterMonths);
  return until.getTime() > Date.now() ? until.toISOString().slice(0, 10) : null;
}

export function entryHandlers(deps: Pick<MessageDependencies, 'notFound' | 'refuse'>) {
  async function roundOf(tx: Tx, roundId: string, lock = false) {
    let query = entryDb(tx)
      .selectFrom('grants.round')
      .select(['id', 'programme_id', 'title'])
      .where('id', '=', roundId);
    if (lock) query = query.forNoKeyUpdate();
    const round = await query.executeTakeFirst();
    if (round === undefined) throw deps.notFound();
    return round;
  }

  async function view(tx: Tx, round: { id: string; programme_id: string }): Promise<RoundEntry> {
    const db = entryDb(tx);
    const entry = await entryOf(tx, round.id);
    const [siblings, invitations, fromInterest, feeds, started] = await Promise.all([
      db
        .selectFrom('grants.round')
        .select(['id', 'title'])
        .where('programme_id', '=', round.programme_id)
        .where('id', '<>', round.id)
        .orderBy('opens_at', 'desc')
        .orderBy('id')
        .execute(),
      db
        .selectFrom('grants.round_invitation')
        .select(['id', 'organisation_id', 'note', 'invited_at', 'invited_by', 'revoked_at'])
        .where('round_id', '=', round.id)
        .orderBy('invited_at', 'desc')
        .orderBy('id')
        .execute(),
      entry.interestRoundId === null ? [] : acceptedInterest(tx, entry.interestRoundId),
      db
        .selectFrom('grants.round_entry as e')
        .innerJoin('grants.round as r', 'r.id', 'e.round_id')
        .select(['r.id', 'r.title'])
        .where('e.interest_round_id', '=', round.id)
        .orderBy('r.opens_at', 'desc')
        .execute(),
      db
        .selectFrom('grants.application')
        .select((eb) =>
          eb.fn.coalesce('organisation_id', 'applicant_person_id').$notNull().as('organisation_id'),
        )
        .where('round_id', '=', round.id)
        .where('status', '<>', 'withdrawn')
        .execute(),
    ]);
    const organisationIds = [
      ...invitations.map((row) => row.organisation_id),
      ...fromInterest.map((row) => row.organisation_id),
    ];
    const [names, gone, members] = await Promise.all([
      applicantNames(tx, organisationIds),
      partiesGone(tx, organisationIds),
      namesOf(
        tx,
        invitations.map((row) => row.invited_by),
      ),
    ]);
    const applied = new Set(started.map((row) => row.organisation_id));
    const organisation = (id: string) => ({
      id,
      name: names.get(id) ?? '',
      current: !gone.has(id),
    });
    const interestRound =
      entry.interestRoundId === null
        ? null
        : (siblings.find(({ id }) => id === entry.interestRoundId) ??
          (await db
            .selectFrom('grants.round')
            .select(['id', 'title'])
            .where('id', '=', entry.interestRoundId)
            .executeTakeFirst()) ??
          null);
    return {
      roundId: round.id,
      updatedAt: (await partChanged(tx, 'grants.round_entry', round.id))?.toISOString(),
      access: entry.access,
      applicants: entry.applicants,
      host: entry.host,
      refereesWanted: entry.refereesWanted,
      interestRound,
      reapplyAfterMonths: entry.reapplyAfterMonths,
      invitations: invitations.map((row) => ({
        id: row.id,
        organisation: organisation(row.organisation_id),
        note: row.note,
        invitedAt: iso(row.invited_at),
        invitedBy: { membershipId: row.invited_by, name: members.get(row.invited_by) ?? null },
        revokedAt: row.revoked_at === null ? null : iso(row.revoked_at),
        applied: applied.has(row.organisation_id),
      })),
      fromInterest: fromInterest.map((row) => ({
        organisation: organisation(row.organisation_id),
        submissionId: row.id,
        applied: applied.has(row.organisation_id),
      })),
      roundChoices: siblings,
      feeds,
    };
  }

  const refuse = (field: string, message: string, status: 400 | 409 = 400) =>
    deps.refuse(status, message, [{ field, message }]);

  async function getRoundEntry({ tx, input }: NoteArgs<OneRound>): Promise<RoundEntry> {
    return view(tx, await roundOf(tx, input.params.roundId));
  }

  async function setRoundEntry({
    tx,
    context,
    input,
  }: NoteArgs<OneRound & { body: RoundEntryInput }>): Promise<RoundEntry> {
    const round = await roundOf(tx, input.params.roundId, true);
    const { access, interestRoundId, reapplyAfterMonths } = input.body;
    const applicants = input.body.applicants ?? 'organisations';
    const refereesWanted = input.body.refereesWanted ?? 0;
    const host = applicants === 'individuals' ? (input.body.host ?? 'none') : 'none';
    if (interestRoundId !== null) {
      const sibling = await entryDb(tx)
        .selectFrom('grants.round')
        .select('id')
        .where('id', '=', interestRoundId)
        .where('programme_id', '=', round.programme_id)
        .where('id', '<>', round.id)
        .executeTakeFirst();
      if (sibling === undefined) throw refuse('body.interestRoundId', entryMessages.interestRound);
    }
    const before = await entryOf(tx, round.id);
    const db = entryDb(tx);
    if (applicants !== before.applicants) {
      const started = await db
        .selectFrom('grants.application')
        .select('id')
        .where('round_id', '=', round.id)
        .limit(1)
        .executeTakeFirst();
      if (started !== undefined) throw deps.refuse(409, entryMessages.applicantsFixed);
    }
    const exists = await db
      .selectFrom('grants.round_entry')
      .select('id')
      .where('round_id', '=', round.id)
      .executeTakeFirst();
    const values = {
      access,
      interest_round_id: interestRoundId,
      reapply_after_months: reapplyAfterMonths,
      applicants,
      host,
      referees_wanted: refereesWanted,
      updated_by: context.membership.id,
    };
    if (exists === undefined) {
      await db
        .insertInto('grants.round_entry')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          round_id: round.id,
          ...values,
          created_by: context.membership.id,
        }))
        .execute();
    } else {
      await db.updateTable('grants.round_entry').set(values).where('id', '=', exists.id).execute();
    }
    await context.audit.record({
      action: 'grants.round.entry_changed',
      entityId: round.id,
      changes: {
        [ACCESS]: { before: before.access, after: access },
        [INTEREST]: { before: before.interestRoundId, after: interestRoundId },
        [MONTHS]: { before: before.reapplyAfterMonths, after: reapplyAfterMonths },
        ...(before.applicants === applicants
          ? {}
          : { 'grants.round_entry.applicants': { before: before.applicants, after: applicants } }),
        ...(before.host === host
          ? {}
          : { 'grants.round_entry.host': { before: before.host, after: host } }),
        ...(before.refereesWanted === refereesWanted
          ? {}
          : {
              'grants.round_entry.referees_wanted': {
                before: before.refereesWanted,
                after: refereesWanted,
              },
            }),
      },
    });
    return view(tx, round);
  }

  async function inviteToRound({
    tx,
    context,
    input,
  }: NoteArgs<OneRound & { body: InvitationInput }>): Promise<RoundEntry> {
    const round = await roundOf(tx, input.params.roundId, true);
    const { organisationId, note } = invitationInputSchema.parse(input.body);
    if (!(await organisationNames(tx, [organisationId])).has(organisationId)) {
      throw refuse('body.organisationId', entryMessages.organisation);
    }
    if ((await partiesGone(tx, [organisationId])).has(organisationId)) {
      throw refuse('body.organisationId', entryMessages.erased);
    }
    const db = entryDb(tx);
    const standing = await db
      .selectFrom('grants.round_invitation')
      .select('id')
      .where('round_id', '=', round.id)
      .where('organisation_id', '=', organisationId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    if (standing !== undefined) {
      throw refuse('body.organisationId', entryMessages.invitedAlready, 409);
    }
    const { id } = await db
      .insertInto('grants.round_invitation')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        round_id: round.id,
        organisation_id: organisationId,
        note,
        invited_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.round.organisation_invited',
      entityId: round.id,
      changes: { [INVITATION]: { after: id }, [ORGANISATION]: { after: organisationId } },
    });
    return view(tx, round);
  }

  async function revokeInvitation({ tx, context, input }: NoteArgs<OneInvitation>) {
    const round = await roundOf(tx, input.params.roundId, true);
    const db = entryDb(tx);
    const invitation = await db
      .selectFrom('grants.round_invitation')
      .select(['id', 'organisation_id', 'revoked_at'])
      .where('id', '=', input.params.invitationId)
      .where('round_id', '=', round.id)
      .forUpdate()
      .executeTakeFirst();
    if (invitation === undefined) throw deps.notFound();
    if (invitation.revoked_at !== null) throw deps.refuse(409, entryMessages.revoked);
    await db
      .updateTable('grants.round_invitation')
      .set((eb) => ({ revoked_at: eb.fn<Date>('now', []), revoked_by: context.membership.id }))
      .where('id', '=', invitation.id)
      .execute();
    await context.audit.record({
      action: 'grants.round.invitation_revoked',
      entityId: round.id,
      changes: {
        [INVITATION]: { before: invitation.id },
        [ORGANISATION]: { before: invitation.organisation_id },
      },
    });
    return view(tx, round);
  }

  /** The organisation's submitted applications in the programme, newest first. */
  async function programmeApplications(tx: Tx, programmeId: string, organisationId: string) {
    return entryDb(tx)
      .selectFrom('grants.application as a')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .leftJoin('grants.decision as d', (join) =>
        join.onRef('d.application_id', '=', 'a.id').on('d.released_at', 'is not', null),
      )
      .select([
        'a.id',
        'a.status',
        'a.submitted_at',
        'a.created_at',
        'r.id as round_id',
        'r.title as round_title',
        'd.outcome',
      ])
      .where('r.programme_id', '=', programmeId)
      .where(
        (eb) => eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id'),
        '=',
        organisationId,
      )
      .where('a.status', '<>', 'draft')
      .orderBy('a.created_at', 'desc')
      .orderBy('a.id')
      .execute();
  }

  async function getEntryLinks({
    tx,
    input,
  }: NoteArgs<{ params: { submissionId: string } }>): Promise<EntryLinks> {
    const application = await entryDb(tx)
      .selectFrom('grants.application as a')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .select((eb) => [
        'a.id',
        'a.round_id',
        eb.fn
          .coalesce('a.organisation_id', 'a.applicant_person_id')
          .$notNull()
          .as('organisation_id'),
        'a.created_at',
        'r.programme_id',
      ])
      .where('a.id', '=', input.params.submissionId)
      .where('a.status', '<>', 'draft')
      .executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    const others = (
      await programmeApplications(tx, application.programme_id, application.organisation_id)
    ).filter((other) => other.id !== application.id);
    const linked = (row: (typeof others)[number] | undefined) =>
      row === undefined
        ? null
        : {
            id: row.id,
            round: { id: row.round_id, title: row.round_title },
            status: row.status,
            outcome: row.outcome,
            submittedAt: row.submitted_at === null ? null : iso(row.submitted_at),
          };
    const { interestRoundId } = await entryOf(tx, application.round_id);
    const interest =
      interestRoundId === null
        ? undefined
        : others.find(
            (other) => other.round_id === interestRoundId && other.outcome === 'accepted',
          );
    const fed = await entryDb(tx)
      .selectFrom('grants.round_entry')
      .select('round_id')
      .where('interest_round_id', '=', application.round_id)
      .execute();
    const fedIds = new Set(fed.map((row) => row.round_id));
    const followedBy = others.find(
      (other) => fedIds.has(other.round_id) && other.created_at > application.created_at,
    );
    const resubmissionOf = others.find(
      (other) =>
        other.created_at < application.created_at &&
        other.id !== interest?.id &&
        (other.outcome === 'declined' || other.status === 'withdrawn'),
    );
    return {
      interest: linked(interest),
      followedBy: linked(followedBy),
      resubmissionOf: linked(resubmissionOf),
    };
  }

  return { getRoundEntry, setRoundEntry, inviteToRound, revokeInvitation, getEntryLinks };
}
