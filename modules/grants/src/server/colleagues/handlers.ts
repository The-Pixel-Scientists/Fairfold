// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Colleagues on an application, and handing one over (#242, migration 0381),
// matched with their contracts in apps/api/src/modules.ts. The applicant
// invites a colleague by email; whoever signs in to the portal with that
// address accepts or declines. The acting person always comes from the
// session. Each change locks the application's row first, so two changes to
// who works on it take turns. Audit events hold ids and states, never an
// address. An invitation's email is sent in the request, best effort: the
// invitation also waits under Your applications for whoever signs in with
// that address.

import type { DB } from '@pixel-scientists/db/generated/grants';
import {
  contactDetails,
  ensurePersonForUser,
  organisationNames,
  peopleByIds,
  personIdForUser,
} from '@pixel-scientists/party/server';

import {
  colleagueMessages,
  standingRefusals,
  MAX_COLLEAGUES,
  type AnswerInvitation,
  type ApplicationColleagues,
  type ChangeColleague,
  type Colleague,
  type ColleagueInvitationList,
  type DecideHandover,
  type HandOver,
  type HandoverQueue,
  type HandoverState,
  type SubmissionColleagues,
} from '../../contracts/index.ts';
import { inviteColleagueSchema } from '../../contracts/index.ts';
import type { ApplicationContext } from '../applications/context.ts';
import { signatureWanted } from '../award/signers.ts';
import type { MailSender } from '../decisions/context.ts';
import { applicationsLink } from '../portal-link.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { mailboxOf } from '../references/tables.ts';
import { fullName, peopleByMembership } from '../submissions/read.ts';
import { standingOf, type Standing } from './standing.ts';

export interface ColleagueDependencies extends Pick<GrantsDependencies, 'notFound' | 'refuse'> {
  readonly sender: MailSender;
  readonly portalOrigin: string;
}

type Tables = Pick<
  DB,
  | 'grants.application'
  | 'grants.application_colleague'
  | 'grants.application_handover'
  | 'grants.round'
  | 'grants.programme'
>;

const colleagueDb = (tx: Tx) => tx.$extendTables<Tables>();

const UNIQUE_VIOLATION = '23505';
const isDuplicate = (error: unknown) => (error as { code?: unknown }).code === UNIQUE_VIOLATION;

type Context = ApplicationContext;

export interface ColleagueArgs<I> {
  readonly tx: Tx;
  readonly context: Context;
  readonly input: I;
}

type Mine = { params: { applicationId: string } };
type OneColleague = { params: { applicationId: string; colleagueId: string } };
type Submission = { params: { submissionId: string } };

interface LockedApplication {
  readonly id: string;
  readonly status: string;
  readonly applicantPersonId: string;
  readonly organisationId: string | null;
}

/** The application's row, locked until the request ends; null where there is none. */
async function lockApplication(
  tx: Tx,
  applicationId: string,
  options: { submitted?: boolean } = {},
): Promise<LockedApplication | null> {
  let query = colleagueDb(tx)
    .selectFrom('grants.application')
    .select(['id', 'status', 'applicant_person_id', 'organisation_id'])
    .where('id', '=', applicationId);
  if (options.submitted === true) query = query.where('status', '<>', 'draft');
  const row = await query.forNoKeyUpdate().executeTakeFirst();
  return row === undefined
    ? null
    : {
        id: row.id,
        status: row.status,
        applicantPersonId: row.applicant_person_id,
        organisationId: row.organisation_id,
      };
}

/** The colleagues still on an application, invitations waiting included, oldest first. */
async function currentColleagues(tx: Tx, applicationId: string) {
  return colleagueDb(tx)
    .selectFrom('grants.application_colleague')
    .select(['id', 'email', 'may_submit', 'person_id', 'invited_at', 'accepted_at', 'updated_at'])
    .where('application_id', '=', applicationId)
    .where('ending', 'is', null)
    .orderBy('invited_at')
    .orderBy('id')
    .execute();
}

const iso = (value: Date | string) => new Date(value).toISOString();

/** A person's name, or null where they have none or are gone. */
const nameOf = (
  names: ReadonlyMap<string, { name: string | null; current: boolean }>,
  personId: string | null,
) => (personId === null ? null : (names.get(personId)?.name ?? null));

export function colleagueHandlers(deps: ColleagueDependencies) {
  /** Nothing that names an erased person changes (ADR 0027), so it is refused before the database does. */
  async function refuseErasedApplicant(tx: Tx, { applicantPersonId }: LockedApplication) {
    const applicant = (await peopleByIds(tx, [applicantPersonId])).get(applicantPersonId);
    if (applicant?.current !== true) throw deps.refuse(409, colleagueMessages.applicantErased);
  }

  /** The session's person and how they stand on the application; a 404 where they do not work on it. */
  async function caller(tx: Tx, context: Context, applicationId: string) {
    const personId = await personIdForUser(tx, context.session.userId);
    const standing = personId === null ? null : await standingOf(tx, applicationId, personId);
    if (personId === null || standing === null) throw deps.notFound();
    return { personId, standing };
  }

  async function readColleagues(
    tx: Tx,
    applicationId: string,
    personId: string,
    standing: Standing,
  ): Promise<ApplicationColleagues> {
    const db = colleagueDb(tx);
    const application = await db
      .selectFrom('grants.application')
      .select(['applicant_person_id', 'organisation_id', 'status'])
      .where('id', '=', applicationId)
      .executeTakeFirstOrThrow();
    const rows = await currentColleagues(tx, applicationId);
    const handover = await db
      .selectFrom('grants.application_handover as h')
      .innerJoin('grants.application_colleague as c', 'c.id', 'h.colleague_id')
      .select(['h.id', 'h.requested_at', 'c.person_id'])
      .where('h.application_id', '=', applicationId)
      .where('h.state', '=', 'waiting')
      .executeTakeFirst();
    const names = await peopleByIds(tx, [
      application.applicant_person_id,
      ...rows.flatMap((row) => (row.person_id === null ? [] : [row.person_id])),
    ]);
    const colleagues: Colleague[] = rows.map((row) => ({
      id: row.id,
      state: row.person_id === null ? 'invited' : 'working',
      name: nameOf(names, row.person_id),
      email: row.email,
      maySubmit: row.may_submit,
      invitedAt: iso(row.invited_at),
      acceptedAt: row.accepted_at === null ? null : iso(row.accepted_at),
      you: row.person_id === personId,
      updatedAt: iso(row.updated_at),
    }));
    return {
      open: application.organisation_id !== null && application.status !== 'withdrawn',
      you: { part: standing.part, maySubmit: standing.maySubmit },
      applicant: {
        name: nameOf(names, application.applicant_person_id),
        you: application.applicant_person_id === personId,
      },
      colleagues,
      handover:
        handover === undefined
          ? null
          : {
              id: handover.id,
              by: nameOf(names, handover.person_id),
              byYou: handover.person_id === personId,
              requestedAt: iso(handover.requested_at),
            },
    };
  }

  /**
   * Makes the colleague the applicant. Their place ends as taken over, and the last applicant
   * stays on as a colleague who may submit. Any ask to take it over that still waits is
   * settled: approved where it was this colleague's, withdrawn where it was another's.
   */
  async function moveApplicant(
    tx: Tx,
    context: Context,
    application: LockedApplication,
    colleague: { id: string; personId: string },
    handover: { by: 'applicant' } | { by: 'staff'; approving: string | null },
  ): Promise<void> {
    await refuseErasedApplicant(tx, application);
    const db = colleagueDb(tx);
    await db
      .updateTable('grants.application')
      .set({ applicant_person_id: colleague.personId })
      .where('id', '=', application.id)
      .execute();
    await db
      .updateTable('grants.application_colleague')
      .set({ ending: 'took_over', ended_by: context.membership.id })
      .where('id', '=', colleague.id)
      .execute();
    const stayed = await db
      .insertInto('grants.application_colleague')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        person_id: application.applicantPersonId,
        may_submit: true,
        invited_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const approving = handover.by === 'staff' ? handover.approving : null;
    const waiting = await db
      .selectFrom('grants.application_handover')
      .select(['id', 'colleague_id'])
      .where('application_id', '=', application.id)
      .where('state', '=', 'waiting')
      .executeTakeFirst();
    if (waiting !== undefined && waiting.id !== approving) {
      await db
        .updateTable('grants.application_handover')
        .set({ state: 'withdrawn' })
        .where('id', '=', waiting.id)
        .execute();
      await context.audit.record({
        action: 'grants.application.handover_withdrawn',
        entityId: application.id,
        changes: {
          'grants.application_handover.id': { after: waiting.id },
          'grants.application_handover.state': { before: 'waiting', after: 'withdrawn' },
        },
      });
    }
    if (handover.by === 'staff' && handover.approving === null) {
      await db
        .insertInto('grants.application_handover')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: application.id,
          colleague_id: colleague.id,
          state: 'moved',
          requested_by: null,
          decided_by: context.membership.id,
        }))
        .execute();
    }
    await context.audit.record({
      action: 'grants.application.applicant_moved',
      entityId: application.id,
      changes: {
        'grants.application_colleague.id': { before: colleague.id, after: stayed.id },
      },
    });
  }

  /** A colleague who accepted and is still on the application, or a refusal that says why. */
  async function workingColleague(tx: Tx, applicationId: string, colleagueId: string) {
    const row = await colleagueDb(tx)
      .selectFrom('grants.application_colleague')
      .select(['id', 'person_id', 'ending'])
      .where('id', '=', colleagueId)
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
    if (row === undefined || row.ending !== null) {
      throw deps.refuse(409, colleagueMessages.gone);
    }
    if (row.person_id === null) throw deps.refuse(409, colleagueMessages.notWorking);
    return { id: row.id, personId: row.person_id };
  }

  /** Locks the application and checks the caller is its applicant. */
  async function asApplicant(tx: Tx, context: Context, applicationId: string) {
    const application = await lockApplication(tx, applicationId);
    if (application === null) throw deps.notFound();
    const { personId, standing } = await caller(tx, context, applicationId);
    if (standing.part !== 'applicant') throw deps.refuse(409, standingRefusals.notApplicant);
    return { application, personId, standing };
  }

  async function getApplicationColleagues({
    tx,
    context,
    input,
  }: ColleagueArgs<Mine>): Promise<ApplicationColleagues> {
    const { applicationId } = input.params;
    const { personId, standing } = await caller(tx, context, applicationId);
    return readColleagues(tx, applicationId, personId, standing);
  }

  /** What the application is called in an email: its programme and round, and whose it is. */
  async function calledOn(tx: Tx, application: LockedApplication) {
    const about = await colleagueDb(tx)
      .selectFrom('grants.application as a')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select(['p.title as programme', 'r.title as round'])
      .where('a.id', '=', application.id)
      .executeTakeFirstOrThrow();
    const organisation =
      application.organisationId === null
        ? undefined
        : (await organisationNames(tx, [application.organisationId])).get(
            application.organisationId,
          );
    const whose = organisation === undefined ? 'an application' : `${organisation}’s application`;
    return {
      programme: about.programme,
      called: `${whose} to ${about.programme} (${about.round})`,
    };
  }

  /**
   * Tells the people an application is changing hands between, so that
   * nobody loses one without knowing. Best effort: the application's own
   * page says it whether or not the email goes.
   */
  async function tell(
    tx: Tx,
    context: Context,
    application: LockedApplication,
    letters: readonly {
      readonly personId: string;
      readonly subject: string;
      readonly says: (called: string) => readonly string[];
    }[],
  ): Promise<void> {
    const { called } = await calledOn(tx, application);
    const link = await applicationsLink(tx, deps.portalOrigin);
    for (const { personId, subject, says } of letters) {
      const to = (await contactDetails(tx, personId))?.email;
      if (to === undefined) continue;
      const text = [
        'Hello,',
        '',
        ...says(called).flatMap((paragraph) => [paragraph, '']),
        `To see the application, sign in and open Your applications: ${link}`,
      ].join('\n');
      await deps.sender.send({ to, subject, text, requestId: context.requestId });
    }
  }

  const nameIn = async (tx: Tx, personId: string) =>
    nameOf(await peopleByIds(tx, [personId]), personId) ?? 'A colleague';

  /** Once an application has a new applicant, tells them and the last one, but for whoever moved it. */
  async function tellMoved(
    tx: Tx,
    context: Context,
    application: LockedApplication,
    newApplicantId: string,
    by: 'applicant' | 'staff',
  ): Promise<void> {
    const name = await nameIn(tx, newApplicantId);
    await tell(tx, context, application, [
      ...(by === 'applicant'
        ? []
        : [
            {
              personId: application.applicantPersonId,
              subject: 'You are no longer the applicant on an application',
              says: (called: string) => [
                `${name} is now the applicant for ${called}. The funder made the change.`,
                'You can still work on it as a colleague. If you did not expect this, tell the funder straight away.',
              ],
            },
          ]),
      {
        personId: newApplicantId,
        subject: 'You are now the applicant on an application',
        says: (called: string) => [
          `You are now the applicant for ${called}. The funder writes to you about it from now on, and you decide who works on it.`,
        ],
      },
    ]);
  }

  async function sendInvitation(
    tx: Tx,
    context: Context,
    application: LockedApplication,
    email: string,
    maySubmit: boolean,
  ): Promise<void> {
    const { programme, called } = await calledOn(tx, application);
    const link = await applicationsLink(tx, deps.portalOrigin);
    const text = [
      'Hello,',
      '',
      `You have been invited to work on ${called}.`,
      '',
      ...((await signatureWanted(tx, application.id, maySubmit))
        ? [
            'Its grant agreement is waiting for signatures, and yours can be one of them. Once you accept the invitation, open the application and choose Grant agreement to read it and sign.',
            '',
          ]
        : []),
      `To accept, sign in or create an account with this email address, then open Your applications: ${link}`,
      '',
      'If you were not expecting this, you can ignore this email, or decline the invitation once you sign in.',
    ].join('\n');
    // Best effort: the invitation waits in the portal whether or not the email goes.
    await deps.sender.send({
      to: email,
      subject: `You are invited to work on an application to ${programme}`,
      text,
      requestId: context.requestId,
    });
  }

  async function inviteColleague({
    tx,
    context,
    input,
  }: ColleagueArgs<Mine & { body: unknown }>): Promise<ApplicationColleagues> {
    const { applicationId } = input.params;
    const { email, maySubmit } = inviteColleagueSchema.parse(input.body);
    const { application, personId, standing } = await asApplicant(tx, context, applicationId);
    if (application.organisationId === null) throw deps.refuse(409, colleagueMessages.individual);
    if (application.status === 'withdrawn') throw deps.refuse(409, colleagueMessages.withdrawn);
    const db = colleagueDb(tx);
    const rows = await currentColleagues(tx, applicationId);
    if (rows.length >= MAX_COLLEAGUES) throw deps.refuse(409, colleagueMessages.tooMany);
    const people = [personId, ...rows.flatMap((row) => row.person_id ?? [])];
    const emailOf = new Map(
      await Promise.all(
        people.map(async (id) => {
          const address = (await contactDetails(tx, id))?.email;
          return [id, address === undefined ? undefined : mailboxOf(address)] as const;
        }),
      ),
    );
    // One mailbox is one person, however its address is written, so nobody invites themselves.
    const own = mailboxOf((await context.session.email()).trim());
    const invited = mailboxOf(email);
    if (emailOf.get(personId) === invited || own === invited) {
      throw deps.refuse(409, colleagueMessages.yourself);
    }
    if (
      rows.some(
        (row) =>
          (row.email !== null && mailboxOf(row.email) === invited) ||
          (row.person_id !== null && emailOf.get(row.person_id) === invited),
      )
    ) {
      throw deps.refuse(409, colleagueMessages.already);
    }
    let id: string;
    try {
      ({ id } = await db
        .insertInto('grants.application_colleague')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: applicationId,
          email,
          may_submit: maySubmit,
          invited_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (isDuplicate(error)) throw deps.refuse(409, colleagueMessages.already);
      throw error;
    }
    await context.audit.record({
      action: 'grants.application.colleague_invited',
      entityId: applicationId,
      changes: {
        'grants.application_colleague.id': { after: id },
        'grants.application_colleague.may_submit': { after: maySubmit },
      },
    });
    await sendInvitation(tx, context, application, email, maySubmit);
    return readColleagues(tx, applicationId, personId, standing);
  }

  async function changeColleague({
    tx,
    context,
    input,
  }: ColleagueArgs<OneColleague & { body: ChangeColleague }>): Promise<ApplicationColleagues> {
    const { applicationId, colleagueId } = input.params;
    const { personId, standing } = await asApplicant(tx, context, applicationId);
    const db = colleagueDb(tx);
    const row = await db
      .selectFrom('grants.application_colleague')
      .select(['id', 'may_submit'])
      .where('id', '=', colleagueId)
      .where('application_id', '=', applicationId)
      .where('ending', 'is', null)
      .executeTakeFirst();
    if (row === undefined) throw deps.refuse(409, colleagueMessages.gone);
    const { maySubmit } = input.body;
    if (row.may_submit !== maySubmit) {
      await db
        .updateTable('grants.application_colleague')
        .set({ may_submit: maySubmit })
        .where('id', '=', row.id)
        .execute();
      await context.audit.record({
        action: 'grants.application.colleague_changed',
        entityId: applicationId,
        changes: {
          'grants.application_colleague.id': { after: row.id },
          'grants.application_colleague.may_submit': { before: row.may_submit, after: maySubmit },
        },
      });
    }
    return readColleagues(tx, applicationId, personId, standing);
  }

  /** Withdraws the colleague's ask to take the application over, if one waits. */
  async function withdrawAskOf(
    tx: Tx,
    context: Context,
    applicationId: string,
    colleagueId: string,
  ) {
    const db = colleagueDb(tx);
    const waiting = await db
      .updateTable('grants.application_handover')
      .set({ state: 'withdrawn' })
      .where('application_id', '=', applicationId)
      .where('colleague_id', '=', colleagueId)
      .where('state', '=', 'waiting')
      .returning('id')
      .executeTakeFirst();
    if (waiting !== undefined) {
      await context.audit.record({
        action: 'grants.application.handover_withdrawn',
        entityId: applicationId,
        changes: {
          'grants.application_handover.id': { after: waiting.id },
          'grants.application_handover.state': { before: 'waiting', after: 'withdrawn' },
        },
      });
    }
  }

  async function removeColleague({
    tx,
    context,
    input,
  }: ColleagueArgs<OneColleague>): Promise<ApplicationColleagues> {
    const { applicationId, colleagueId } = input.params;
    const application = await lockApplication(tx, applicationId);
    if (application === null) throw deps.notFound();
    const { personId, standing } = await caller(tx, context, applicationId);
    const db = colleagueDb(tx);
    const row = await db
      .selectFrom('grants.application_colleague')
      .select(['id', 'person_id'])
      .where('id', '=', colleagueId)
      .where('application_id', '=', applicationId)
      .where('ending', 'is', null)
      .executeTakeFirst();
    if (row === undefined) throw deps.refuse(409, colleagueMessages.gone);
    const leaving = row.person_id === personId;
    if (!leaving && standing.part !== 'applicant') {
      throw deps.refuse(409, standingRefusals.notApplicant);
    }
    const ending = leaving ? 'left' : row.person_id === null ? 'withdrawn' : 'removed';
    await withdrawAskOf(tx, context, applicationId, row.id);
    await db
      .updateTable('grants.application_colleague')
      .set({ ending, ended_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: leaving
        ? 'grants.application.colleague_left'
        : 'grants.application.colleague_removed',
      entityId: applicationId,
      changes: {
        'grants.application_colleague.id': { after: row.id },
        'grants.application_colleague.ending': { before: null, after: ending },
      },
    });
    // Someone who left no longer reads the application.
    return readColleagues(
      tx,
      applicationId,
      personId,
      leaving ? { part: 'colleague', maySubmit: false } : standing,
    );
  }

  async function handOverApplication({
    tx,
    context,
    input,
  }: ColleagueArgs<Mine & { body: HandOver }>): Promise<ApplicationColleagues> {
    const { applicationId } = input.params;
    const { application, personId } = await asApplicant(tx, context, applicationId);
    if (application.status === 'withdrawn') throw deps.refuse(409, colleagueMessages.withdrawn);
    const colleague = await workingColleague(tx, applicationId, input.body.colleagueId);
    await moveApplicant(tx, context, application, colleague, { by: 'applicant' });
    await tellMoved(tx, context, application, colleague.personId, 'applicant');
    return readColleagues(tx, applicationId, personId, { part: 'colleague', maySubmit: true });
  }

  /** The caller's own place on the application, as a colleague who accepted. */
  async function ownPlace(tx: Tx, applicationId: string, personId: string) {
    const row = await colleagueDb(tx)
      .selectFrom('grants.application_colleague')
      .select('id')
      .where('application_id', '=', applicationId)
      .where('person_id', '=', personId)
      .where('ending', 'is', null)
      .executeTakeFirst();
    if (row === undefined) throw deps.refuse(409, colleagueMessages.yourself);
    return row.id;
  }

  async function askToTakeOver({
    tx,
    context,
    input,
  }: ColleagueArgs<Mine>): Promise<ApplicationColleagues> {
    const { applicationId } = input.params;
    const application = await lockApplication(tx, applicationId);
    if (application === null) throw deps.notFound();
    const { personId, standing } = await caller(tx, context, applicationId);
    if (standing.part === 'applicant') throw deps.refuse(409, colleagueMessages.yourself);
    if (application.status === 'withdrawn') throw deps.refuse(409, colleagueMessages.withdrawn);
    await refuseErasedApplicant(tx, application);
    const colleagueId = await ownPlace(tx, applicationId, personId);
    let id: string;
    try {
      ({ id } = await colleagueDb(tx)
        .insertInto('grants.application_handover')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: applicationId,
          colleague_id: colleagueId,
          requested_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (isDuplicate(error)) throw deps.refuse(409, colleagueMessages.handoverWaiting);
      throw error;
    }
    await context.audit.record({
      action: 'grants.application.handover_asked',
      entityId: applicationId,
      changes: {
        'grants.application_handover.id': { after: id },
        'grants.application_handover.state': { after: 'waiting' },
      },
    });
    const name = await nameIn(tx, personId);
    await tell(tx, context, application, [
      {
        personId: application.applicantPersonId,
        subject: 'Somebody has asked to take over your application',
        says: (called) => [
          `${name} has asked the funder to make them the applicant for ${called}, in place of you.`,
          'The funder decides. If you do not agree, tell the funder, or remove them from the application.',
        ],
      },
    ]);
    return readColleagues(tx, applicationId, personId, standing);
  }

  async function withdrawTakeOver({
    tx,
    context,
    input,
  }: ColleagueArgs<Mine>): Promise<ApplicationColleagues> {
    const { applicationId } = input.params;
    const application = await lockApplication(tx, applicationId);
    if (application === null) throw deps.notFound();
    const { personId, standing } = await caller(tx, context, applicationId);
    const waiting = await colleagueDb(tx)
      .selectFrom('grants.application_handover as h')
      .innerJoin('grants.application_colleague as c', 'c.id', 'h.colleague_id')
      .select('h.colleague_id')
      .where('h.application_id', '=', applicationId)
      .where('h.state', '=', 'waiting')
      .where('c.person_id', '=', personId)
      .executeTakeFirst();
    if (waiting === undefined) throw deps.refuse(409, colleagueMessages.noHandover);
    await withdrawAskOf(tx, context, applicationId, waiting.colleague_id);
    return readColleagues(tx, applicationId, personId, standing);
  }

  async function readInvitations(tx: Tx, context: Context): Promise<ColleagueInvitationList> {
    const email = (await context.session.email()).trim().toLowerCase();
    const rows = await colleagueDb(tx)
      .selectFrom('grants.application_colleague as c')
      .innerJoin('grants.application as a', 'a.id', 'c.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select([
        'c.id',
        'c.application_id',
        'c.may_submit',
        'c.invited_by',
        'c.invited_at',
        'a.organisation_id',
        'r.title as round',
        'p.title as programme',
      ])
      .where('c.email', '=', email)
      .where('c.ending', 'is', null)
      .where('c.person_id', 'is', null)
      .where('a.status', '<>', 'withdrawn')
      .orderBy('c.invited_at', 'desc')
      .orderBy('c.id')
      .execute();
    const organisations = await organisationNames(
      tx,
      rows.flatMap((row) => row.organisation_id ?? []),
    );
    const inviters = await peopleByMembership(
      tx,
      rows.map((row) => row.invited_by),
    );
    return {
      invitations: rows.map((row) => ({
        id: row.id,
        applicationId: row.application_id,
        organisation:
          row.organisation_id === null ? '' : (organisations.get(row.organisation_id) ?? ''),
        round: row.round,
        programme: row.programme,
        invitedBy: fullName(inviters.get(row.invited_by)),
        invitedAt: iso(row.invited_at),
        maySubmit: row.may_submit,
      })),
    };
  }

  async function listColleagueInvitations({
    tx,
    context,
  }: ColleagueArgs<unknown>): Promise<ColleagueInvitationList> {
    return readInvitations(tx, context);
  }

  /** Whether somebody already working on the application reads mail at the same address. */
  async function sameMailboxOn(tx: Tx, application: LockedApplication, email: string) {
    const rows = await currentColleagues(tx, application.id);
    const people = [application.applicantPersonId, ...rows.flatMap((row) => row.person_id ?? [])];
    const details = await Promise.all(people.map((id) => contactDetails(tx, id)));
    return details.some((one) => one !== null && mailboxOf(one.email) === mailboxOf(email));
  }

  async function answerColleagueInvitation({
    tx,
    context,
    input,
  }: ColleagueArgs<{ body: AnswerInvitation }>): Promise<ColleagueInvitationList> {
    const { invitationId, accept } = input.body;
    const email = (await context.session.email()).trim().toLowerCase();
    const db = colleagueDb(tx);
    const found = await db
      .selectFrom('grants.application_colleague')
      .select('application_id')
      .where('id', '=', invitationId)
      .where('email', '=', email)
      .executeTakeFirst();
    if (found === undefined) throw deps.refuse(409, colleagueMessages.invitationGone);
    const application = await lockApplication(tx, found.application_id);
    const row = await db
      .selectFrom('grants.application_colleague')
      .select(['id', 'application_id'])
      .where('id', '=', invitationId)
      .where('email', '=', email)
      .where('ending', 'is', null)
      .where('person_id', 'is', null)
      .executeTakeFirst();
    if (row === undefined || application === null || application.status === 'withdrawn') {
      throw deps.refuse(409, colleagueMessages.invitationGone);
    }
    if (accept) {
      const { personId, created } = await ensurePersonForUser(tx, {
        userId: context.session.userId,
        email,
      });
      if (created) {
        await context.audit.record({
          action: 'party.person.created',
          entityId: personId,
          changes: { 'party.person.email': {}, 'party.person.user_id': {} },
        });
      }
      if (
        (await standingOf(tx, row.application_id, personId)) !== null ||
        (await sameMailboxOn(tx, application, email))
      ) {
        throw deps.refuse(409, colleagueMessages.already);
      }
      await db
        .updateTable('grants.application_colleague')
        .set({ person_id: personId })
        .where('id', '=', row.id)
        .execute();
      await context.audit.record({
        action: 'grants.application.colleague_joined',
        entityId: row.application_id,
        changes: { 'grants.application_colleague.id': { after: row.id } },
      });
    } else {
      await db
        .updateTable('grants.application_colleague')
        .set({ ending: 'declined', ended_by: context.membership.id })
        .where('id', '=', row.id)
        .execute();
      await context.audit.record({
        action: 'grants.application.colleague_declined',
        entityId: row.application_id,
        changes: {
          'grants.application_colleague.id': { after: row.id },
          'grants.application_colleague.ending': { before: null, after: 'declined' },
        },
      });
    }
    return readInvitations(tx, context);
  }

  async function readSubmissionColleagues(
    tx: Tx,
    application: {
      id: string;
      applicantPersonId: string;
      organisationId: string | null;
      status: string;
    },
  ): Promise<SubmissionColleagues> {
    const db = colleagueDb(tx);
    const rows = await currentColleagues(tx, application.id);
    const handovers = await db
      .selectFrom('grants.application_handover as h')
      .innerJoin('grants.application_colleague as c', 'c.id', 'h.colleague_id')
      .select(['h.id', 'h.state', 'h.requested_at', 'h.decided_at', 'h.decided_by', 'c.person_id'])
      .where('h.application_id', '=', application.id)
      .orderBy('h.requested_at', 'desc')
      .orderBy('h.id')
      .execute();
    const names = await peopleByIds(tx, [
      application.applicantPersonId,
      ...rows.flatMap((row) => row.person_id ?? []),
      ...handovers.flatMap((row) => row.person_id ?? []),
    ]);
    const deciders = await peopleByMembership(
      tx,
      handovers.flatMap((row) => row.decided_by ?? []),
    );
    const person = (personId: string | null) => ({ personId, name: nameOf(names, personId) });
    return {
      open:
        application.organisationId !== null &&
        application.status !== 'withdrawn' &&
        names.get(application.applicantPersonId)?.current === true,
      applicant: person(application.applicantPersonId),
      colleagues: rows.map((row) => ({
        id: row.id,
        state: row.person_id === null ? 'invited' : 'working',
        name: nameOf(names, row.person_id),
        email: row.email,
        maySubmit: row.may_submit,
        invitedAt: iso(row.invited_at),
        acceptedAt: row.accepted_at === null ? null : iso(row.accepted_at),
        personId: row.person_id,
      })),
      handovers: handovers.map((row) => ({
        id: row.id,
        state: row.state as HandoverState,
        to: person(row.person_id),
        requestedAt: iso(row.requested_at),
        decidedAt: row.decided_at === null ? null : iso(row.decided_at),
        decidedBy: row.decided_by === null ? null : fullName(deciders.get(row.decided_by)),
      })),
    };
  }

  async function getSubmissionColleagues({
    tx,
    input,
  }: ColleagueArgs<Submission>): Promise<SubmissionColleagues> {
    const application = await colleagueDb(tx)
      .selectFrom('grants.application')
      .select(['id', 'status', 'applicant_person_id', 'organisation_id'])
      .where('id', '=', input.params.submissionId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    return readSubmissionColleagues(tx, {
      id: application.id,
      status: application.status,
      applicantPersonId: application.applicant_person_id,
      organisationId: application.organisation_id,
    });
  }

  async function moveApplication({
    tx,
    context,
    input,
  }: ColleagueArgs<Submission & { body: HandOver }>): Promise<SubmissionColleagues> {
    const application = await lockApplication(tx, input.params.submissionId, { submitted: true });
    if (application === null) throw deps.notFound();
    if (application.status === 'withdrawn') throw deps.refuse(409, colleagueMessages.withdrawn);
    const colleague = await workingColleague(tx, application.id, input.body.colleagueId);
    const asked = await colleagueDb(tx)
      .selectFrom('grants.application_handover')
      .select('id')
      .where('application_id', '=', application.id)
      .where('colleague_id', '=', colleague.id)
      .where('state', '=', 'waiting')
      .executeTakeFirst();
    if (asked !== undefined)
      await settleHandover(tx, context, application.id, asked.id, 'approved');
    await moveApplicant(tx, context, application, colleague, {
      by: 'staff',
      approving: asked?.id ?? null,
    });
    await tellMoved(tx, context, application, colleague.personId, 'staff');
    const moved = await lockApplication(tx, application.id);
    if (moved === null) throw deps.notFound();
    return readSubmissionColleagues(tx, moved);
  }

  async function settleHandover(
    tx: Tx,
    context: Context,
    applicationId: string,
    handoverId: string,
    state: 'approved' | 'declined',
  ): Promise<void> {
    await colleagueDb(tx)
      .updateTable('grants.application_handover')
      .set({ state, decided_by: context.membership.id })
      .where('id', '=', handoverId)
      .execute();
    await context.audit.record({
      action:
        state === 'approved'
          ? 'grants.application.handover_approved'
          : 'grants.application.handover_declined',
      entityId: applicationId,
      changes: {
        'grants.application_handover.id': { after: handoverId },
        'grants.application_handover.state': { before: 'waiting', after: state },
      },
    });
  }

  async function readQueue(tx: Tx): Promise<HandoverQueue> {
    const rows = await colleagueDb(tx)
      .selectFrom('grants.application_handover as h')
      .innerJoin('grants.application_colleague as c', 'c.id', 'h.colleague_id')
      .innerJoin('grants.application as a', 'a.id', 'h.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .select([
        'h.id',
        'h.application_id',
        'h.requested_at',
        'c.person_id',
        'a.status',
        'a.applicant_person_id',
        'a.organisation_id',
        'r.title as round',
      ])
      .where('h.state', '=', 'waiting')
      .orderBy('h.requested_at')
      .orderBy('h.id')
      .execute();
    const names = await peopleByIds(tx, [
      ...rows.map((row) => row.applicant_person_id),
      ...rows.flatMap((row) => row.person_id ?? []),
    ]);
    const organisations = await organisationNames(
      tx,
      rows.flatMap((row) => row.organisation_id ?? []),
    );
    return {
      handovers: rows.map((row) => ({
        id: row.id,
        applicationId: row.application_id,
        submitted: row.status !== 'draft',
        organisation:
          row.organisation_id === null ? '' : (organisations.get(row.organisation_id) ?? ''),
        round: row.round,
        from: nameOf(names, row.applicant_person_id),
        to: nameOf(names, row.person_id),
        requestedAt: iso(row.requested_at),
      })),
    };
  }

  async function listHandovers({ tx }: ColleagueArgs<unknown>): Promise<HandoverQueue> {
    return readQueue(tx);
  }

  async function decideHandover({
    tx,
    context,
    input,
  }: ColleagueArgs<{
    params: { handoverId: string };
    body: DecideHandover;
  }>): Promise<HandoverQueue> {
    const db = colleagueDb(tx);
    const found = await db
      .selectFrom('grants.application_handover')
      .select('application_id')
      .where('id', '=', input.params.handoverId)
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    const application = await lockApplication(tx, found.application_id);
    if (application === null) throw deps.notFound();
    const handover = await db
      .selectFrom('grants.application_handover')
      .select(['id', 'colleague_id', 'state'])
      .where('id', '=', input.params.handoverId)
      .executeTakeFirstOrThrow();
    if (handover.state !== 'waiting') throw deps.refuse(409, colleagueMessages.noHandover);
    if (!input.body.approve) {
      await settleHandover(tx, context, application.id, handover.id, 'declined');
      return readQueue(tx);
    }
    if (application.status === 'withdrawn') throw deps.refuse(409, colleagueMessages.withdrawn);
    const colleague = await workingColleague(tx, application.id, handover.colleague_id);
    await settleHandover(tx, context, application.id, handover.id, 'approved');
    await moveApplicant(tx, context, application, colleague, {
      by: 'staff',
      approving: handover.id,
    });
    await tellMoved(tx, context, application, colleague.personId, 'staff');
    return readQueue(tx);
  }

  return {
    getApplicationColleagues,
    inviteColleague,
    changeColleague,
    removeColleague,
    handOverApplication,
    askToTakeOver,
    withdrawTakeOver,
    listColleagueInvitations,
    answerColleagueInvitation,
    getSubmissionColleagues,
    moveApplication,
    listHandovers,
    decideHandover,
  };
}
