// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a referee's own page does (ADR 0117), in the tenant their key names
// and with nobody signed in. A key that was used, ran out, was replaced or
// was never real finds nothing, and so does one for an application that is
// over or whose applicant has been erased.

import type { AuditChanges } from '@pixel-scientists/db';
import { partiesGone } from '@pixel-scientists/party/server';

import { referenceRefusals, referenceTasks } from '../../contracts/index.ts';
import type { ApplicantRefereePage, GrantsAuditAction } from '../../contracts/index.ts';
import { applicantNames, applicantParty } from '../applicants.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import type { GrantsTasks } from '../tasks/context.ts';
import { tellOfTask } from '../tasks/make.ts';
import { aboutOf, canBeAsked, namedAs, referenceDb } from './tables.ts';

/** What a referee's page sends: the hash of the key in their link, and the organisation whose page it is on. */
export interface RefereeLink {
  readonly keyHash: Buffer;
  readonly slug: string;
}

export function applicantRefereeHandlers(
  deps: Pick<GrantsDependencies, 'notFound' | 'refuse'> & {
    readonly record: (
      tx: Tx,
      event: {
        readonly action: GrantsAuditAction;
        readonly entityId: string;
        readonly subjectPartyId: string;
        readonly changes?: AuditChanges;
        /** What personal or free text said before, by field id (ADR 0141). */
        readonly earlier?: Readonly<Record<string, string | null>>;
      },
    ) => Promise<void>;
    readonly tasks: GrantsTasks;
  },
) {
  /** The reference a key still opens, held where it is about to be answered. A link belongs to one organisation's page: `slug` is the organisation the page was opened on. */
  async function waiting(tx: Tx, { keyHash, slug }: RefereeLink, held: boolean) {
    const found = await referenceDb(tx)
      .selectFrom('grants.reference as r')
      .innerJoin('app.tenant as t', (join) => join.on('t.status', '=', 'active'))
      .select([
        'r.id',
        'r.name',
        'r.email',
        'r.project',
        'r.expires_at',
        'r.application_id',
        'r.created_by',
        't.name as organisation',
      ])
      .select('t.timezone')
      .where('r.token_hash', '=', keyHash)
      .where('t.slug', '=', slug)
      .where('r.status', '=', 'asked')
      .where((eb) => eb('r.expires_at', '>', eb.fn<Date>('now', [])))
      .$if(held, (query) => query.forUpdate('r'))
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    const about = await aboutOf(tx, found.application_id);
    if (about === undefined || !canBeAsked(about)) throw deps.notFound();
    const party = applicantParty(about);
    const applicant = (await applicantNames(tx, [party])).get(party) ?? '';
    const gone = await partiesGone(tx, [party, about.applicant_person_id]);
    if (applicant === '' || gone.size > 0) throw deps.notFound();
    return {
      ...found,
      applicant,
      applicantPersonId: about.applicant_person_id,
      programme: about.programme,
    };
  }

  const questionsOf = (tx: Tx, referenceId: string) =>
    referenceDb(tx)
      .selectFrom('grants.reference_answer')
      .select(['id', 'question'])
      .where('reference_id', '=', referenceId)
      .orderBy('position')
      .execute();

  async function readPage(tx: Tx, link: RefereeLink): Promise<ApplicantRefereePage> {
    const found = await waiting(tx, link, false);
    return {
      organisation: found.organisation,
      referee: found.name,
      applicant: found.applicant,
      programme: found.programme,
      named: (await namedAs(tx, found.application_id, found.email)) !== undefined,
      project: found.project,
      linkEndsAt: found.expires_at.toISOString(),
      timeZone: found.timezone,
      questions: (await questionsOf(tx, found.id)).map(({ question }) => question),
    };
  }

  async function answered(
    tx: Tx,
    asked: Awaited<ReturnType<typeof waiting>>,
    status: 'given' | 'declined',
  ): Promise<void> {
    await referenceDb(tx)
      .updateTable('grants.reference')
      .set((eb) => ({ status, token_hash: null, answered_at: eb.fn<Date>('now', []) }))
      .where('id', '=', asked.id)
      .execute();
    const subjectPartyId = asked.applicantPersonId;
    await deps.record(tx, {
      action: `grants.reference.${status}`,
      entityId: asked.id,
      subjectPartyId,
    });
    // Whoever asked is told by a task that names nobody: a task outlives an erasure.
    await tellOfTask(
      tx,
      deps.tasks,
      { record: (event) => deps.record(tx, { ...event, subjectPartyId }) },
      asked.application_id,
      {
        title: referenceTasks[status],
        memberId: asked.created_by,
        permission: 'grants.applications.triage',
      },
    );
  }

  async function give(tx: Tx, link: RefereeLink, answers: readonly string[]): Promise<void> {
    const asked = await waiting(tx, link, true);
    const questions = await questionsOf(tx, asked.id);
    if (questions.length !== answers.length) throw deps.refuse(409, referenceRefusals.changed);
    for (const [index, question] of questions.entries()) {
      const answer = answers[index] ?? '';
      if (answer === '') continue;
      await referenceDb(tx)
        .updateTable('grants.reference_answer')
        .set({ answer })
        .where('id', '=', question.id)
        .execute();
    }
    await answered(tx, asked, 'given');
  }

  async function decline(tx: Tx, link: RefereeLink): Promise<void> {
    await answered(tx, await waiting(tx, link, true), 'declined');
  }

  return { readPage, give, decline };
}
