// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References (ADR 0095). A member asks someone the candidate has named, and
// that person answers the organisation's own questions on a page their
// emailed link opens. Only the hash of a link's key is kept, and only while
// the answer is waited for. Each question is kept as it was asked, and what
// a referee wrote never changes (migration 0476).
//
// Nobody asks for a reference, or reads one, while they are shortlisting
// that candidate blind. The email to a referee does not say who it is about:
// a mailbox at work can be read by others there, and the candidate may not
// have told them.

import { greeting, type PersonEmail } from '@pixel-scientists/domain/platform';

import {
  formatInstantDay,
  MAX_ASKS,
  MAX_REFERENCES,
  peopleRefusals,
  REFERENCE_DAYS,
} from '../contracts/index.ts';
import type {
  MyApplication,
  PeopleAuditAction,
  Reference,
  ReferenceInput,
  ReferenceList,
  RefereePage,
} from '../contracts/index.ts';
import { candidateHandlers, type CandidateParams } from './candidates.ts';
import {
  constraintOf,
  helpers,
  iso,
  isoOrNull,
  peopleDb,
  tenant,
  tenantOf,
  unique,
  type Args,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { moving, type CandidateRow } from './moves.ts';
import { inUse, readLists } from './settings.ts';

export interface ReferenceParams {
  readonly params: { readonly candidateId: string; readonly referenceId: string };
}

/** The email with a referee's link. */
export function refereeEmail(facts: {
  readonly organisation: string;
  readonly referee: string;
  readonly address: string;
  readonly lastDay: string;
}): PersonEmail {
  const { organisation, referee, address, lastDay } = facts;
  return {
    subject: `${organisation} would like a reference from you`,
    text: [
      greeting(referee),
      `Someone who has applied for a job with ${organisation} gave your name as a person who can give them a reference. Open this link to see who it is and what you are asked. You do not need an account.`,
      address,
      `The link is for you alone. It works once, until ${lastDay}. If you cannot give a reference, you can say so on the same page. If you are not sure this email is real, ask ${organisation} before you open the link, using contact details you already have or find yourself.`,
    ].join('\n\n'),
  };
}

/** Who each candidate has named, in the order they named them, and whether we have written to them. */
export async function namedReferees(
  tx: Tx,
  candidateIds: readonly string[],
): Promise<ReadonlyMap<string, MyApplication['referees']>> {
  if (candidateIds.length === 0) return new Map();
  const rows = await peopleDb(tx)
    .selectFrom('people.named_referee as n')
    .select((eb) => [
      'n.id',
      'n.candidate_id',
      'n.name',
      'n.email',
      'n.capacity',
      'n.ask_first',
      eb
        .exists(
          eb
            .selectFrom('people.reference as r')
            .select('r.id')
            .whereRef('r.candidate_id', '=', 'n.candidate_id')
            .where((of) => of(of.fn('lower', ['r.email']), '=', of.fn('lower', ['n.email']))),
        )
        .as('asked'),
    ])
    .where('n.candidate_id', 'in', candidateIds)
    .orderBy('n.created_at')
    .orderBy('n.id')
    .execute();
  return new Map(
    [...Map.groupBy(rows, (row) => row.candidate_id)].map(([id, named]) => [
      id,
      named.map((row) => ({
        id: row.id,
        name: row.name,
        email: row.email,
        capacity: row.capacity,
        askFirst: row.ask_first,
        asked: row.asked === true,
      })),
    ]),
  );
}

/** The same name, however it is spaced or capitalised. */
const sameName = (one: string, other: string): boolean => {
  const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
  return plain(one) === plain(other);
};

const nameWords = (name: string): string[] =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/\p{L}+/gu) ?? [];

/** Whether a referee's name has every word of the candidate's in it, as "Ada Bell, my manager" would. */
function namesThem(referee: string, candidate: string | null): boolean {
  const words = nameWords(candidate ?? '');
  const theirs = nameWords(referee);
  return words.length > 0 && words.every((word) => theirs.includes(word));
}

/** References are for someone still in it, and for someone hired before one came back. */
export const canAsk = (row: Pick<CandidateRow, 'ended_at' | 'kind'>): boolean =>
  row.ended_at === null || row.kind === 'hired';

export function referenceHandlers(deps: PeopleDependencies) {
  const { refuse, field } = helpers(deps);
  const { hold, notApplied } = moving(deps);
  const { requireNamed } = candidateHandlers(deps);

  async function toList(tx: Tx, candidateId: string): Promise<ReferenceList> {
    const db = peopleDb(tx);
    const named = (await namedReferees(tx, [candidateId])).get(candidateId) ?? [];
    const rows = await db
      .selectFrom('people.reference')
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
        eb('expires_at', '<=', eb.fn<Date>('now', [])).as('expired'),
      ])
      .where('candidate_id', '=', candidateId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const given = rows.filter((row) => row.status === 'given').map((row) => row.id);
    const answers =
      given.length === 0
        ? []
        : await db
            .selectFrom('people.reference_answer')
            .select(['reference_id', 'question', 'answer'])
            .where('reference_id', 'in', given)
            .orderBy('position')
            .execute();
    const candidate = await db
      .selectFrom('people.candidate')
      .select('person_id')
      .where('id', '=', candidateId)
      .executeTakeFirst();
    const personId = candidate?.person_id ?? null;
    const own =
      personId === null ? null : ((await deps.people(tx, [personId])).get(personId)?.name ?? null);
    const written = Map.groupBy(answers, (row) => row.reference_id);
    const members = await deps.memberNames(tx, unique(rows.map((row) => row.created_by)));
    return {
      references: rows.map((row): Reference => {
        const waiting = row.status === 'asked';
        return {
          id: row.id,
          name: row.name,
          email: row.email,
          capacity: row.capacity,
          state: waiting && row.expired === true ? 'expired' : (row.status as Reference['state']),
          askedAt: iso(row.asked_at),
          askedBy: members.get(row.created_by) ?? null,
          asks: row.asks,
          linkEndsAt: waiting ? iso(row.expires_at) : null,
          answeredAt: isoOrNull(row.answered_at),
          answers: (written.get(row.id) ?? []).map(({ question, answer }) => ({
            question,
            answer,
          })),
        };
      }),
      named: named
        .filter((referee) => !referee.asked)
        .map(({ id, name, email, capacity, askFirst }) => ({
          id,
          name,
          email,
          capacity,
          askFirst,
        })),
      sameName: unique([...rows, ...named].map(({ name }) => name)).filter((name) =>
        namesThem(name, own),
      ),
      questions: inUse(await readLists(tx), 'reference').map(({ name }) => name),
    };
  }

  /** The candidate, held, once the caller may know who they are and is not after the same job. */
  async function holdNamed(tx: Tx, context: PeopleContext, candidateId: string) {
    await requireNamed(tx, context, candidateId);
    const row = await hold(tx, candidateId);
    await notApplied(tx, context, [row]);
    return row;
  }

  async function listReferences({
    tx,
    context,
    input,
  }: Args<CandidateParams>): Promise<ReferenceList> {
    const { candidateId } = input.params;
    await requireNamed(tx, context, candidateId);
    const list = await toList(tx, candidateId);
    if (list.references.some(({ state }) => state === 'given')) {
      await context.audit.read({ action: 'people.candidate.read', entityId: candidateId });
      await peopleDb(tx)
        .updateTable('people.reference')
        .set((eb) => ({ read_at: eb.fn<Date>('now', []) }))
        .where('candidate_id', '=', candidateId)
        .where('status', '=', 'given')
        .where('read_at', 'is', null)
        .execute();
    }
    return list;
  }

  /** Emails the link. A failure undoes the request, so nobody is recorded as asked who was not. */
  async function email(
    tx: Tx,
    context: PeopleContext,
    to: { readonly name: string; readonly email: string },
    link: { readonly organisation: string; readonly address: string },
    endsAt: Date,
  ): Promise<void> {
    const { timeZone } = await tenantOf(tx);
    await deps.referees.send(
      to.email,
      refereeEmail({
        ...link,
        referee: to.name,
        lastDay: formatInstantDay(iso(endsAt), timeZone),
      }),
      context.requestId,
    );
  }

  async function removeNamed(
    tx: Tx,
    context: PeopleContext,
    candidateId: string,
    refereeId: string,
  ): Promise<void> {
    // Recorded first, so the event finds whose it was.
    await context.audit.record({
      action: 'people.named_referee.removed',
      entityId: refereeId,
      changes: { 'people.named_referee.candidate_id': { before: candidateId } },
    });
    await peopleDb(tx).deleteFrom('people.named_referee').where('id', '=', refereeId).execute();
  }

  /**
   * Keeps who the candidate named in step with an address staff corrected, so
   * the name reads as asked and goes with the reference. Nobody may update
   * one, so it is written again. With another name as well, it is somebody
   * else, and who the candidate named stays as they gave them.
   */
  async function correctNamed(
    tx: Tx,
    context: PeopleContext,
    candidateId: string,
    refereeId: string,
    { name, email: address }: Pick<ReferenceInput, 'name' | 'email'>,
  ): Promise<void> {
    const found = await peopleDb(tx)
      .selectFrom('people.named_referee')
      .select(['name', 'email', 'capacity', 'ask_first', 'created_by'])
      .where('id', '=', refereeId)
      .where('candidate_id', '=', candidateId)
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.email.toLowerCase() === address.toLowerCase()) return;
    if (!sameName(found.name, name)) return;
    await removeNamed(tx, context, candidateId, refereeId);
    const written = await peopleDb(tx)
      .insertInto('people.named_referee')
      .values((eb) => ({
        tenant_id: tenant(eb),
        candidate_id: candidateId,
        ...found,
        email: address,
      }))
      // The candidate may have named them by the right address too.
      .onConflict((conflict) => conflict.doNothing())
      .returning('id')
      .executeTakeFirst();
    if (written !== undefined) {
      await context.audit.record({ action: 'people.named_referee.added', entityId: written.id });
    }
  }

  async function askForReference({
    tx,
    context,
    input,
  }: Args<CandidateParams & { body: ReferenceInput }>): Promise<ReferenceList> {
    const { candidateId } = input.params;
    const { name, email: address, capacity, candidateRefereeId } = input.body;
    const db = peopleDb(tx);
    if (!canAsk(await holdNamed(tx, context, candidateId))) throw refuse('ended');
    const questions = inUse(await readLists(tx), 'reference');
    if (questions.length === 0) throw refuse('referenceQuestions');
    const { asked } = await db
      .selectFrom('people.reference')
      .select((eb) => eb.fn.countAll<string>().as('asked'))
      .where('candidate_id', '=', candidateId)
      .executeTakeFirstOrThrow();
    if (Number(asked) >= MAX_REFERENCES) throw refuse('referencesFull');
    if (candidateRefereeId !== undefined) {
      await correctNamed(tx, context, candidateId, candidateRefereeId, input.body);
    }
    const by = context.membership.id;
    const link = await deps.referees.newLink(tx);
    let made: { id: string; expires_at: Date };
    try {
      made = await db
        .insertInto('people.reference')
        .values((eb) => ({
          tenant_id: tenant(eb),
          candidate_id: candidateId,
          name,
          email: address,
          capacity,
          token_hash: link.hash,
          created_by: by,
          updated_by: by,
        }))
        .returning(['id', 'expires_at'])
        .executeTakeFirstOrThrow();
    } catch (error) {
      if (constraintOf(error) === 'reference_one_each') throw field('email', 'refereeTwice');
      throw error;
    }
    await db
      .insertInto('people.reference_answer')
      .values((eb) =>
        questions.map(({ name: question }, position) => ({
          tenant_id: tenant(eb),
          reference_id: made.id,
          position,
          question,
        })),
      )
      .execute();
    await context.audit.record({
      action: 'people.reference.asked',
      entityId: made.id,
      changes: { 'people.reference.name': {}, 'people.reference.email': {} },
    });
    await email(tx, context, { name, email: address }, link, made.expires_at);
    return toList(tx, candidateId);
  }

  /** One of the candidate's references, held. */
  async function holdReference(tx: Tx, { candidateId, referenceId }: ReferenceParams['params']) {
    const found = await peopleDb(tx)
      .selectFrom('people.reference')
      .select(['name', 'email', 'status', 'asks'])
      .where('id', '=', referenceId)
      .where('candidate_id', '=', candidateId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function askForReferenceAgain({
    tx,
    context,
    input: { params },
  }: Args<ReferenceParams>): Promise<ReferenceList> {
    if (!canAsk(await holdNamed(tx, context, params.candidateId))) throw refuse('ended');
    const found = await holdReference(tx, params);
    if (found.status !== 'asked') throw refuse('referenceAnswered');
    if (found.asks >= MAX_ASKS) throw refuse('referenceAsks');
    const link = await deps.referees.newLink(tx);
    const { expires_at: endsAt } = await peopleDb(tx)
      .updateTable('people.reference')
      .set((eb) => ({
        token_hash: link.hash,
        asks: found.asks + 1,
        asked_at: eb.fn<Date>('now', []),
        expires_at: eb.fn<Date>('date_add', [
          eb.fn<Date>('now', []),
          eb.fn<string>('make_interval', [
            ...[0, 0, 0, REFERENCE_DAYS].map((n) => eb.cast<number>(eb.val(n), 'integer')),
          ]),
        ]),
        updated_by: context.membership.id,
      }))
      .where('id', '=', params.referenceId)
      .returning('expires_at')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'people.reference.asked_again',
      entityId: params.referenceId,
      changes: { 'people.reference.asks': { before: found.asks, after: found.asks + 1 } },
    });
    await email(tx, context, found, link, endsAt);
    return toList(tx, params.candidateId);
  }

  async function removeReference({
    tx,
    context,
    input: { params },
  }: Args<ReferenceParams>): Promise<ReferenceList> {
    await holdNamed(tx, context, params.candidateId);
    const found = await holdReference(tx, params);
    // Recorded first, so the event finds whose it was.
    await context.audit.record({
      action: 'people.reference.removed',
      entityId: params.referenceId,
      changes: {
        'people.reference.candidate_id': { before: params.candidateId },
        'people.reference.status': { before: found.status },
      },
    });
    const db = peopleDb(tx);
    await db
      .deleteFrom('people.reference_answer')
      .where('reference_id', '=', params.referenceId)
      .execute();
    await db.deleteFrom('people.reference').where('id', '=', params.referenceId).execute();
    // The same name and address, as the candidate gave them.
    const named = (await namedReferees(tx, [params.candidateId])).get(params.candidateId);
    const same = named?.find(({ email }) => email.toLowerCase() === found.email.toLowerCase());
    if (same !== undefined) await removeNamed(tx, context, params.candidateId, same.id);
    return toList(tx, params.candidateId);
  }

  /** For someone who asks to be left out, whether or not the candidate is still in it. */
  async function removeNamedReferee({
    tx,
    context,
    input: {
      params: { candidateId, refereeId },
    },
  }: Args<{ params: { candidateId: string; refereeId: string } }>): Promise<ReferenceList> {
    await holdNamed(tx, context, candidateId);
    const named = (await namedReferees(tx, [candidateId])).get(candidateId);
    const found = named?.find(({ id }) => id === refereeId);
    if (found === undefined) throw deps.notFound();
    if (found.asked) throw refuse('refereeAsked');
    await removeNamed(tx, context, candidateId, refereeId);
    return toList(tx, candidateId);
  }

  return {
    listReferences,
    askForReference,
    askForReferenceAgain,
    removeReference,
    removeNamedReferee,
  };
}

/** What a referee's own page does, in the tenant their key names and with nobody signed in. */
/** What a referee's page sends: the hash of the key in their link, and the organisation whose page it is on. */
export interface RefereeLink {
  readonly keyHash: Buffer;
  readonly slug: string;
}

export function refereeHandlers(
  deps: Pick<PeopleDependencies, 'notFound' | 'refuse' | 'people'> & {
    readonly record: (
      tx: Tx,
      event: { readonly action: PeopleAuditAction; readonly entityId: string },
    ) => Promise<void>;
  },
) {
  /** The reference a key still opens, held where it is about to be answered. */
  /** A link belongs to one organisation's page: `slug` is the organisation the page was opened on. */
  async function waiting(tx: Tx, { keyHash, slug }: RefereeLink, held: boolean) {
    const found = await peopleDb(tx)
      .selectFrom('people.reference as r')
      .innerJoin('people.candidate as c', 'c.id', 'r.candidate_id')
      .innerJoin('people.stage as s', 's.id', 'c.stage_id')
      .innerJoin('people.vacancy as v', 'v.id', 'c.vacancy_id')
      .innerJoin('app.tenant as t', (join) => join.on('t.status', '=', 'active'))
      .select([
        'r.id',
        'r.name',
        'r.expires_at',
        'c.person_id',
        'v.title',
        't.name as organisation',
      ])
      .where('r.token_hash', '=', keyHash)
      .where('t.slug', '=', slug)
      .where('r.status', '=', 'asked')
      .where((eb) => eb('r.expires_at', '>', eb.fn<Date>('now', [])))
      .where('c.cleared_at', 'is', null)
      .where((eb) => eb.or([eb('c.ended_at', 'is', null), eb('s.kind', '=', 'hired')]))
      .$if(held, (query) => query.forUpdate('r'))
      .executeTakeFirst();
    if (found === undefined || found.person_id === null) throw deps.notFound();
    const person = (await deps.people(tx, [found.person_id])).get(found.person_id);
    if (person?.current !== true || person.name === null) throw deps.notFound();
    return { ...found, candidate: person.name };
  }

  const questionsOf = (tx: Tx, referenceId: string) =>
    peopleDb(tx)
      .selectFrom('people.reference_answer')
      .select(['id', 'question'])
      .where('reference_id', '=', referenceId)
      .orderBy('position')
      .execute();

  async function readPage(tx: Tx, link: RefereeLink): Promise<RefereePage> {
    const found = await waiting(tx, link, false);
    return {
      organisation: found.organisation,
      referee: found.name,
      candidate: found.candidate,
      job: found.title,
      linkEndsAt: iso(found.expires_at),
      timeZone: (await tenantOf(tx)).timeZone,
      questions: (await questionsOf(tx, found.id)).map(({ question }) => question),
    };
  }

  async function answered(tx: Tx, id: string, status: 'given' | 'declined'): Promise<void> {
    await peopleDb(tx)
      .updateTable('people.reference')
      .set((eb) => ({ status, token_hash: null, answered_at: eb.fn<Date>('now', []) }))
      .where('id', '=', id)
      .execute();
    await deps.record(tx, { action: `people.reference.${status}`, entityId: id });
  }

  async function give(tx: Tx, link: RefereeLink, answers: readonly string[]): Promise<void> {
    const { id } = await waiting(tx, link, true);
    const questions = await questionsOf(tx, id);
    if (questions.length !== answers.length)
      throw deps.refuse(409, peopleRefusals.referenceChanged);
    for (const [index, question] of questions.entries()) {
      const answer = answers[index] ?? '';
      if (answer === '') continue;
      await peopleDb(tx)
        .updateTable('people.reference_answer')
        .set({ answer })
        .where('id', '=', question.id)
        .execute();
    }
    await answered(tx, id, 'given');
  }

  async function decline(tx: Tx, link: RefereeLink): Promise<void> {
    const { id } = await waiting(tx, link, true);
    await answered(tx, id, 'declined');
  }

  return { readPage, give, decline };
}
