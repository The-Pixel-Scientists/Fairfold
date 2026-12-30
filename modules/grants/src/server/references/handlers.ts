// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References for staff and applicants (ADR 0117), matched with their
// contracts in apps/api/src/modules.ts. An applicant names people, which
// emails nobody. A member of staff asks one of them, or anyone else, and
// that person answers on a page their emailed link opens (referee.ts). Only
// the hash of a link's key is kept, and only while the answer is waited for.
//
// The email to a referee does not say who it is about: a mailbox at work can
// be read by others there. The audit log says that somebody was asked and
// answered, and never who they are or what they wrote.

import { funderFormats } from '@pixel-scientists/db';
import { greeting, momentWords } from '@pixel-scientists/domain/platform';

import {
  MAX_APPLICANT_REFERENCES,
  MAX_REFEREE_LINKS,
  REFEREE_LINK_DAYS,
  referenceRefusals,
  shippedReferenceQuestions,
} from '../../contracts/index.ts';
import type {
  ApplicantReference,
  ApplicantReferenceList,
  AskRefereeInput,
  MyReferees,
  NameRefereeInput,
  ReferenceQuestions,
  ReferenceQuestionsInput,
} from '../../contracts/index.ts';
import type { ApplicationArgs, ApplicationParams } from '../applications/context.ts';
import { lockOwn } from '../applications/lock.ts';
import { namesOf } from '../assessment/names.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import type { SubmissionArgs, SubmissionContext } from '../submissions/context.ts';
import {
  aboutOf,
  canBeAsked,
  canName,
  mailboxesOn,
  mailboxOf,
  namedAs,
  namedOn,
  referenceDb,
  type About,
} from './tables.ts';

/** A referee's email. It says who is asking, and never who about. */
export interface RefereeEmail {
  readonly subject: string;
  readonly text: string;
}

export interface ReferenceDependencies extends Pick<
  GrantsDependencies,
  'notFound' | 'refuse' | 'publish'
> {
  readonly referees: {
    /** A new link's address, the hash of its key, and who is asking. */
    newLink(
      tx: Tx,
    ): Promise<{ readonly address: string; readonly hash: Buffer; readonly organisation: string }>;
    /** Sends one, or throws, so the request is undone and nobody is recorded as asked who was not. */
    send(to: string, email: RefereeEmail, requestId: string): Promise<void>;
  };
}

type OnSubmission = { params: { submissionId: string } };
type OnReference = { params: { submissionId: string; referenceId: string } };

const QUESTIONS = 'grants.reference_setting.questions';

/** What a referee's email is called, which the reminder names it by. */
export const refereeSubject = (organisation: string): string =>
  `${organisation} would like a reference from you`;

/** The email with a referee's link. */
export function applicantRefereeEmail(facts: {
  readonly organisation: string;
  readonly referee: string;
  readonly address: string;
  readonly lastDay: string;
  /** Whether the applicant gave their name. */
  readonly named: boolean;
  /** Whether they have been sent a link before. */
  readonly again: boolean;
}): RefereeEmail {
  const { organisation, referee, address, lastDay, named, again } = facts;
  const why = named
    ? `Someone who has applied to ${organisation} for a grant gave your name as a person who can speak for them.`
    : `Someone has applied to ${organisation} for a grant, and we would like to ask you about them.`;
  return {
    subject: refereeSubject(organisation),
    text: [
      greeting(referee),
      ...(again
        ? [
            'We have emailed you about this before. The link in that email has stopped working. Use this one instead.',
          ]
        : []),
      `${why} Open this link to see who it is and what you are asked. You do not need an account.`,
      address,
      `The link is for you alone. It works once, until ${lastDay}. If you cannot give a reference, you can say so on the same page. If you are not sure this email is real, ask ${organisation} before you open the link, using contact details you already have or find yourself.`,
    ].join('\n\n'),
  };
}

/** The same name, however it is spaced or capitalised. */
const sameName = (one: string, other: string): boolean => {
  const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
  return plain(one) === plain(other);
};

/** Why nobody can be asked or named any more. */
const closed = (about: About) => (about.erased ? referenceRefusals.erased : referenceRefusals.over);

/** The organisation's questions, in the order they are asked, or what ships. */
async function readQuestions(tx: Tx): Promise<ReferenceQuestions> {
  const row = await referenceDb(tx)
    .selectFrom('grants.reference_setting')
    .select(['questions', 'updated_at'])
    .executeTakeFirst();
  return row === undefined
    ? { questions: [...shippedReferenceQuestions], updatedAt: null }
    : { questions: row.questions, updatedAt: row.updated_at.toISOString() };
}

export function referenceHandlers(deps: ReferenceDependencies) {
  const field = (name: string, message: string) =>
    deps.refuse(400, message, [{ field: `body.${name}`, message }]);

  async function answersOf(tx: Tx, referenceIds: readonly string[]) {
    if (referenceIds.length === 0) return new Map<string, ApplicantReference['answers']>();
    const rows = await referenceDb(tx)
      .selectFrom('grants.reference_answer')
      .select(['reference_id', 'question', 'answer'])
      .where('reference_id', 'in', [...referenceIds])
      .orderBy('position')
      .execute();
    return new Map(
      [...Map.groupBy(rows, (row) => row.reference_id)].map(([id, given]) => [
        id,
        given.map(({ question, answer }) => ({ question, answer })),
      ]),
    );
  }

  async function toList(tx: Tx, about: About): Promise<ApplicantReferenceList> {
    const rows = await referenceDb(tx)
      .selectFrom('grants.reference')
      .select((eb) => [
        'id',
        'name',
        'email',
        'capacity',
        'status',
        'asked_at',
        'asks',
        'expires_at',
        'answered_at',
        'created_by',
        'applicant_told',
        'project',
        'reminded_at',
        'reminder_failed',
        eb('expires_at', '<=', eb.fn<Date>('now', [])).as('expired'),
      ])
      .where('application_id', '=', about.id)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const answers = await answersOf(
      tx,
      rows.filter((row) => row.status === 'given').map((row) => row.id),
    );
    const members = await namesOf(
      tx,
      rows.map((row) => row.created_by),
    );
    return {
      open: canBeAsked(about),
      wanted: about.wanted,
      references: rows.map((row): ApplicantReference => {
        const waiting = row.status === 'asked';
        return {
          id: row.id,
          name: row.name,
          email: row.email,
          capacity: row.capacity,
          state:
            waiting && row.expired === true
              ? 'expired'
              : (row.status as ApplicantReference['state']),
          askedAt: row.asked_at.toISOString(),
          askedBy: members.get(row.created_by) ?? null,
          applicantTold: row.applicant_told,
          project: row.project,
          remindedAt: waiting ? (row.reminded_at?.toISOString() ?? null) : null,
          reminderFailed: waiting && row.reminder_failed,
          asks: row.asks,
          linkEndsAt: waiting ? row.expires_at.toISOString() : null,
          answeredAt: row.answered_at?.toISOString() ?? null,
          answers: answers.get(row.id) ?? [],
        };
      }),
      named: (await namedOn(tx, about.id))
        .filter(({ asked }) => !asked)
        .map(({ id, name, email, capacity, askFirst }) => ({
          id,
          name,
          email,
          capacity,
          askFirst,
        })),
      questions: (await readQuestions(tx)).questions,
    };
  }

  /** An application that was sent, held where someone is about to be asked. */
  async function submission(tx: Tx, submissionId: string, held = false): Promise<About> {
    if (held) {
      await referenceDb(tx)
        .selectFrom('grants.application')
        .select('id')
        .where('id', '=', submissionId)
        .forNoKeyUpdate()
        .execute();
    }
    const about = await aboutOf(tx, submissionId);
    if (about === undefined || about.status === 'draft') throw deps.notFound();
    return about;
  }

  async function listApplicantReferences({
    tx,
    context,
    input,
  }: SubmissionArgs<OnSubmission>): Promise<ApplicantReferenceList> {
    const about = await submission(tx, input.params.submissionId);
    const list = await toList(tx, about);
    if (list.references.some(({ state }) => state === 'given')) {
      await context.audit.read({ action: 'grants.application.viewed', entityId: about.id });
    }
    return list;
  }

  /** Emails the link. A failure undoes the request. */
  async function email(
    tx: Tx,
    context: Pick<SubmissionContext, 'requestId'>,
    to: { readonly name: string; readonly email: string },
    link: { readonly organisation: string; readonly address: string },
    endsAt: Date,
    how: { readonly named: boolean; readonly again: boolean },
  ): Promise<void> {
    const { timezone } = await referenceDb(tx)
      .selectFrom('app.tenant')
      .select('timezone')
      .executeTakeFirstOrThrow();
    await deps.referees.send(
      to.email,
      applicantRefereeEmail({
        ...link,
        ...how,
        referee: to.name,
        lastDay: momentWords(endsAt, timezone, await funderFormats(tx)).day,
      }),
      context.requestId,
    );
  }

  /**
   * Keeps who the applicant named in step with an address staff corrected, so
   * the name reads as asked. Nobody may update one, so it is written again.
   * With another name as well as another address it is somebody else, whom the
   * applicant did not name, and who they did name stays as they gave them.
   * Answers whether the address changed on the person they named.
   */
  async function correctNamed(
    tx: Tx,
    context: Pick<SubmissionContext, 'audit'>,
    submissionId: string,
    refereeId: string,
    { name, email: address }: Pick<AskRefereeInput, 'name' | 'email'>,
  ): Promise<boolean> {
    const db = referenceDb(tx);
    const found = await db
      .selectFrom('grants.named_referee')
      .select(['name', 'email', 'capacity', 'ask_first', 'created_by'])
      .where('id', '=', refereeId)
      .where('application_id', '=', submissionId)
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.email.toLowerCase() === address.toLowerCase()) return false;
    if (!sameName(found.name, name)) return false;
    await removeNamed(tx, context, submissionId, found.email);
    const written = await db
      .insertInto('grants.named_referee')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: submissionId,
        ...found,
        email: address,
      }))
      // The applicant may have named them by the right address too.
      .onConflict((conflict) => conflict.doNothing())
      .returning('id')
      .executeTakeFirst();
    if (written !== undefined) {
      await context.audit.record({ action: 'grants.named_referee.added', entityId: written.id });
    }
    return true;
  }

  /** Takes out who the applicant named by this address, if they named anyone by it. */
  async function removeNamed(
    tx: Tx,
    context: Pick<SubmissionContext, 'audit'>,
    submissionId: string,
    address: string,
  ): Promise<void> {
    const db = referenceDb(tx);
    const found = await db
      .selectFrom('grants.named_referee')
      .select('id')
      .where('application_id', '=', submissionId)
      .where((eb) => eb(eb.fn('lower', ['email']), '=', address.toLowerCase()))
      .executeTakeFirst();
    if (found === undefined) return;
    // Recorded first, so the event finds whose it was.
    await context.audit.record({ action: 'grants.named_referee.removed', entityId: found.id });
    await db.deleteFrom('grants.named_referee').where('id', '=', found.id).execute();
  }

  async function askReferee({
    tx,
    context,
    input,
  }: SubmissionArgs<OnSubmission & { body: AskRefereeInput }>): Promise<ApplicantReferenceList> {
    const { submissionId } = input.params;
    const {
      name,
      email: address,
      capacity,
      project = '',
      namedRefereeId,
      applicantTold,
    } = input.body;
    const db = referenceDb(tx);
    const about = await submission(tx, submissionId, true);
    if (!canBeAsked(about)) throw deps.refuse(409, closed(about));
    const { questions } = await readQuestions(tx);
    if (questions.length === 0) throw deps.refuse(409, referenceRefusals.noQuestions);
    const asked = await db
      .selectFrom('grants.reference')
      .select('email')
      .where('application_id', '=', submissionId)
      .execute();
    // The application is held, so nobody else can ask the same person in between.
    if (asked.some((one) => one.email.toLowerCase() === address.toLowerCase())) {
      throw field('email', referenceRefusals.twice);
    }
    if (asked.length >= MAX_APPLICANT_REFERENCES) throw deps.refuse(409, referenceRefusals.full);
    if ((await mailboxesOn(tx, about)).has(mailboxOf(address))) {
      throw field('email', referenceRefusals.applying);
    }
    const corrected =
      namedRefereeId !== undefined &&
      (await correctNamed(tx, context, submissionId, namedRefereeId, input.body));
    const named = await namedAs(tx, submissionId, address);
    // Nobody the applicant would not expect: an address they never gave is one of those.
    if ((named === undefined || named.askFirst || corrected) && applicantTold !== true) {
      throw field('applicantTold', referenceRefusals.told);
    }
    const by = context.membership.id;
    const link = await deps.referees.newLink(tx);
    const made = await db
      .insertInto('grants.reference')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: submissionId,
        name,
        email: address,
        capacity,
        project,
        token_hash: link.hash,
        applicant_told: applicantTold === true,
        created_by: by,
        updated_by: by,
      }))
      .returning(['id', 'expires_at'])
      .executeTakeFirstOrThrow();
    await db
      .insertInto('grants.reference_answer')
      .values((eb) =>
        questions.map((question, position) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          reference_id: made.id,
          position,
          question,
        })),
      )
      .execute();
    await context.audit.record({
      action: 'grants.reference.asked',
      entityId: made.id,
      changes: {
        'grants.reference.name': {},
        'grants.reference.email': {},
        ...(applicantTold === true ? { 'grants.reference.applicant_told': { after: true } } : {}),
      },
    });
    await email(tx, context, { name, email: address }, link, made.expires_at, {
      named: named !== undefined,
      again: false,
    });
    return toList(tx, about);
  }

  /** One of the application's references, held. */
  async function holdReference(tx: Tx, { submissionId, referenceId }: OnReference['params']) {
    const found = await referenceDb(tx)
      .selectFrom('grants.reference')
      .select(['name', 'email', 'status', 'asks'])
      .where('id', '=', referenceId)
      .where('application_id', '=', submissionId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function askRefereeAgain({
    tx,
    context,
    input: { params },
  }: SubmissionArgs<OnReference>): Promise<ApplicantReferenceList> {
    const about = await submission(tx, params.submissionId, true);
    const found = await holdReference(tx, params);
    if (!canBeAsked(about)) throw deps.refuse(409, closed(about));
    if (found.status !== 'asked') throw deps.refuse(409, referenceRefusals.answered);
    if (found.asks >= MAX_REFEREE_LINKS) throw deps.refuse(409, referenceRefusals.links);
    const link = await deps.referees.newLink(tx);
    const { expires_at: endsAt } = await referenceDb(tx)
      .updateTable('grants.reference')
      .set((eb) => ({
        token_hash: link.hash,
        asks: found.asks + 1,
        reminded_at: null,
        reminder_failed: false,
        asked_at: eb.fn<Date>('now', []),
        expires_at: eb.fn<Date>('date_add', [
          eb.fn<Date>('now', []),
          eb.fn<string>('make_interval', [
            ...[0, 0, 0, REFEREE_LINK_DAYS].map((n) => eb.cast<number>(eb.val(n), 'integer')),
          ]),
        ]),
        updated_by: context.membership.id,
      }))
      .where('id', '=', params.referenceId)
      .returning('expires_at')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.reference.asked_again',
      entityId: params.referenceId,
      changes: { 'grants.reference.asks': { before: found.asks, after: found.asks + 1 } },
    });
    await email(tx, context, found, link, endsAt, {
      named: (await namedAs(tx, about.id, found.email)) !== undefined,
      again: true,
    });
    return toList(tx, about);
  }

  async function removeApplicantReference({
    tx,
    context,
    input: { params },
  }: SubmissionArgs<OnReference>): Promise<ApplicantReferenceList> {
    const about = await submission(tx, params.submissionId, true);
    const found = await holdReference(tx, params);
    // Recorded first, so the event finds whose it was.
    await context.audit.record({
      action: 'grants.reference.removed',
      entityId: params.referenceId,
      changes: { 'grants.reference.status': { before: found.status } },
    });
    const db = referenceDb(tx);
    await db
      .deleteFrom('grants.reference_answer')
      .where('reference_id', '=', params.referenceId)
      .execute();
    await db.deleteFrom('grants.reference').where('id', '=', params.referenceId).execute();
    // The same name and address, as the applicant gave them.
    await removeNamed(tx, context, about.id, found.email);
    return toList(tx, about);
  }

  /** For someone who asks to be left out, whether or not the application is over. */
  async function removeNamedReferee({
    tx,
    context,
    input: { params },
  }: SubmissionArgs<{
    params: { submissionId: string; refereeId: string };
  }>): Promise<ApplicantReferenceList> {
    const about = await submission(tx, params.submissionId, true);
    const found = (await namedOn(tx, about.id)).find(({ id }) => id === params.refereeId);
    if (found === undefined) throw deps.notFound();
    if (found.asked) throw deps.refuse(409, referenceRefusals.asked);
    await removeNamed(tx, context, about.id, found.email);
    return toList(tx, about);
  }

  const getReferenceQuestions = ({ tx }: { readonly tx: Tx }): Promise<ReferenceQuestions> =>
    readQuestions(tx);

  async function setReferenceQuestions({
    tx,
    context,
    input,
  }: {
    readonly tx: Tx;
    readonly context: Pick<SubmissionContext, 'audit' | 'membership'>;
    readonly input: { body: ReferenceQuestionsInput };
  }): Promise<ReferenceQuestions> {
    const before = await readQuestions(tx);
    const values = { questions: [...input.body.questions], updated_by: context.membership.id };
    const { id } = await referenceDb(tx)
      .insertInto('grants.reference_setting')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    const after = await readQuestions(tx);
    await context.audit.record({
      action: 'grants.reference_setting.changed',
      entityId: id,
      changes: { [QUESTIONS]: { before: before.questions, after: after.questions } },
    });
    return after;
  }

  // The applicant's own.

  async function mine(tx: Tx, applicationId: string): Promise<{ about: About; list: MyReferees }> {
    const about = await aboutOf(tx, applicationId);
    if (about === undefined) throw deps.notFound();
    return {
      about,
      list: {
        wanted: about.wanted,
        open: canName(about),
        referees: await namedOn(tx, applicationId),
      },
    };
  }

  const getMyReferees = async ({
    tx,
    input,
  }: ApplicationArgs<ApplicationParams>): Promise<MyReferees> =>
    (await mine(tx, input.params.applicationId)).list;

  async function nameReferee({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams & { body: NameRefereeInput }>): Promise<MyReferees> {
    const { applicationId } = input.params;
    const { name, email: address, capacity, askFirst } = input.body;
    await lockOwn(tx, deps, context.session.userId, applicationId);
    const { about, list } = await mine(tx, applicationId);
    if (!list.open) throw deps.refuse(409, closed(about));
    if (list.referees.length >= list.wanted) throw deps.refuse(409, referenceRefusals.enough);
    const same = (other: string) => other.toLowerCase() === address.toLowerCase();
    if (same(await context.session.email())) throw field('email', referenceRefusals.self);
    if (list.referees.some((referee) => same(referee.email))) {
      throw field('email', referenceRefusals.named);
    }
    if ((await mailboxesOn(tx, about)).has(mailboxOf(address))) {
      throw field('email', referenceRefusals.working);
    }
    const { id } = await referenceDb(tx)
      .insertInto('grants.named_referee')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: applicationId,
        name,
        email: address,
        capacity,
        ask_first: askFirst,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'grants.named_referee.added', entityId: id });
    return (await mine(tx, applicationId)).list;
  }

  async function removeReferee({
    tx,
    context,
    input,
  }: ApplicationArgs<{
    params: { applicationId: string; refereeId: string };
  }>): Promise<MyReferees> {
    const { applicationId, refereeId } = input.params;
    await lockOwn(tx, deps, context.session.userId, applicationId);
    const { about, list } = await mine(tx, applicationId);
    const referee = list.referees.find(({ id }) => id === refereeId);
    if (referee === undefined) throw deps.notFound();
    if (!list.open) throw deps.refuse(409, closed(about));
    // Someone who said no can make way for somebody else.
    if (referee.answer !== 'declined') {
      if (referee.asked) throw deps.refuse(409, referenceRefusals.asked);
      if (about.status !== 'draft' && list.referees.length <= list.wanted) {
        throw deps.refuse(409, referenceRefusals.sent);
      }
    }
    // Recorded first, so the event finds whose it was.
    await context.audit.record({ action: 'grants.named_referee.removed', entityId: refereeId });
    await referenceDb(tx).deleteFrom('grants.named_referee').where('id', '=', refereeId).execute();
    return (await mine(tx, applicationId)).list;
  }

  return {
    listApplicantReferences,
    askReferee,
    askRefereeAgain,
    removeApplicantReference,
    removeNamedReferee,
    getReferenceQuestions,
    setReferenceQuestions,
    getMyReferees,
    nameReferee,
    removeReferee,
  };
}
