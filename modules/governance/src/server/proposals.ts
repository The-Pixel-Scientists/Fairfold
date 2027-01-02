// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Deciding something between a group's meetings, as staff run it (ADR
// 0091): put a proposal to the group, watch the answers come in, remind
// whoever has not answered, and record what came of it. Recording it makes
// a decision through the decision's own rules, with each member's answer as
// their named vote, so a declared interest counts there as it always does.
//
// Members read the wording before they answer, so it stays as it was once
// anybody has. Audit events name the proposal, its dates and its outcome,
// and keep a title that was changed: never the rest of its wording, a
// comment or who answered which way.

import { governanceMessages, governanceRefusals } from '../contracts/index.ts';
import type {
  Proposal,
  CommentInput,
  ProposalDecision,
  ProposalInput,
  ProposalList,
  ProposalUpdate,
} from '../contracts/index.ts';
import { openBoard, readBoardRow } from './boards.ts';
import { tellWhoAsked } from './comment-readers.ts';
import {
  changesBetween,
  fieldProblem,
  governanceDb,
  iso,
  todayFor,
  type Args,
  type BoardParams,
  type GovernanceDependencies,
  type Personal,
  type Tx,
} from './context.ts';
import { checkSubjects, conflictsOn, decisionHandlers } from './decisions.ts';
import {
  answersTo,
  askedOn,
  commentsOn,
  inOrder,
  lockOpen,
  readingOf,
  seatedOn,
  selectProposals,
  subjectIdsOf,
  toRow,
  type ProposalParams,
} from './proposal-rows.ts';
import { openSeats } from './trustees.ts';

/** Which of these people can open the trustees' pages. */
async function withAccess(tx: Tx, personIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (personIds.length === 0) return new Set();
  const rows = await governanceDb(tx)
    .selectFrom('governance.trustee_access')
    .select('person_id')
    .where('person_id', 'in', [...personIds])
    .where('status', '=', 'active')
    .execute();
  return new Set(rows.map((row) => row.person_id));
}

export function proposalHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);
  const { createDecision } = decisionHandlers(deps);

  async function listProposals({ tx, input }: Args<BoardParams>): Promise<ProposalList> {
    const { boardId } = input.params;
    if ((await readBoardRow(tx, boardId)) === undefined) throw deps.notFound();
    const today = await todayFor(deps, tx);
    const rows = await selectProposals(governanceDb(tx))
      .where('p.board_id', '=', boardId)
      .execute();
    const [answers, seats] = await Promise.all([answersTo(tx, rows), openSeats(tx, today)]);
    return { today, proposals: inOrder(rows).map((row) => toRow(row, answers, seats)) };
  }

  async function readProposal(tx: Tx, proposalId: string): Promise<Proposal> {
    const today = await todayFor(deps, tx);
    const row = await selectProposals(governanceDb(tx))
      .where('p.id', '=', proposalId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const board = await readBoardRow(tx, row.board_id);
    if (board === undefined) throw deps.notFound();
    const [answers, seats, subjectIds, comments] = await Promise.all([
      answersTo(tx, [row]),
      openSeats(tx, today),
      subjectIdsOf(tx, proposalId),
      commentsOn(deps, tx, proposalId),
    ]);
    const seated = seatedOn(seats, row.board_id);
    const personIds = [...new Set([...seated, ...answers.map((answer) => answer.person_id)])];
    const [people, access, conflicts, organisations] = await Promise.all([
      deps.people(tx, personIds),
      withAccess(tx, personIds),
      conflictsOn(tx, personIds, subjectIds, row.decided_on ?? today),
      deps.organisations(tx, subjectIds),
    ]);
    return {
      ...toRow(row, answers, seats),
      today,
      board: {
        id: board.id,
        name: board.name,
        quorum: board.quorum,
        conflictRule: board.conflict_rule === 'stop' ? 'stop' : 'warn',
        archived: board.archived_at !== null,
      },
      text: row.body,
      reading: await readingOf(row, subjectIds, answers),
      subjects: subjectIds.map((id) => ({ id, name: organisations.get(id) ?? null })),
      remindedOn: row.reminded_on,
      people: personIds.map((personId) => {
        const answer = answers.find((each) => each.person_id === personId);
        return {
          personId,
          name: people.get(personId)?.name ?? null,
          choice: answer?.choice ?? null,
          answeredAt: answer === undefined ? null : iso(answer.updated_at),
          declaredInterest:
            conflicts.has(personId) || (answer?.conflict_interest_id ?? null) !== null,
          hasAccess: access.has(personId),
          sits: seated.includes(personId),
        };
      }),
      comments: comments.map(({ id, name, staff, text, at }) => ({ id, name, staff, text, at })),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  const getProposal = ({ tx, input }: Args<ProposalParams>): Promise<Proposal> =>
    readProposal(tx, input.params.proposalId);

  /** Members of the group who can answer and have not. */
  async function stillToAnswer(
    tx: Tx,
    proposal: { readonly id: string; readonly board_id: string },
    today: string,
  ): Promise<string[]> {
    const [seats, answers] = await Promise.all([openSeats(tx, today), answersTo(tx, [proposal])]);
    const seated = seatedOn(seats, proposal.board_id);
    const access = await withAccess(tx, seated);
    return seated.filter(
      (id) => access.has(id) && !answers.some((answer) => answer.person_id === id),
    );
  }

  async function writeSubjects(tx: Tx, proposalId: string, subjectIds: readonly string[]) {
    if (subjectIds.length === 0) return;
    await governanceDb(tx)
      .insertInto('governance.proposal_subject')
      .values((eb) =>
        subjectIds.map((organisationId) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          proposal_id: proposalId,
          organisation_id: organisationId,
        })),
      )
      .execute();
  }

  async function createProposal({
    tx,
    context,
    input,
  }: Personal<{ body: ProposalInput }>): Promise<Proposal> {
    const { boardId, title, text, closesOn, subjectIds } = input.body;
    const board = await readBoardRow(tx, boardId, 'share');
    if (board === undefined || board.archived_at !== null) {
      throw field('boardId', governanceMessages.board);
    }
    const today = await todayFor(deps, tx);
    if (closesOn < today) throw field('closesOn', governanceMessages.closesOn);
    await checkSubjects(deps, tx, subjectIds);
    const values = { title, body: text, closes_on: closesOn };
    const { id } = await governanceDb(tx)
      .insertInto('governance.proposal')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        board_id: boardId,
        ...values,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeSubjects(tx, id, subjectIds);
    const changes = changesBetween('governance.proposal', {}, { board_id: boardId, ...values }, [
      'title',
      'body',
    ]);
    if (subjectIds.length > 0) changes['governance.proposal_subject.organisation_id'] = {};
    await context.audit.record({ action: 'governance.proposal.opened', entityId: id, changes });
    const asked = await stillToAnswer(tx, { id, board_id: boardId }, today);
    await deps.emailAboutProposal(tx, context, id, asked, 'opened');
    return readProposal(tx, id);
  }

  async function updateProposal({
    tx,
    context,
    input,
  }: Args<ProposalParams & { body: ProposalUpdate }>): Promise<Proposal> {
    const { proposalId } = input.params;
    const { title, text, closesOn, subjectIds } = input.body;
    const found = await lockOpen(deps, tx, proposalId, 'update');
    await openBoard(deps, tx, found.board_id);
    if (closesOn !== found.closes_on && closesOn < (await todayFor(deps, tx))) {
      throw field('closesOn', governanceMessages.closesOn);
    }
    const before = await subjectIdsOf(tx, proposalId);
    const resubjected =
      before.length !== subjectIds.length || !subjectIds.every((id) => before.includes(id));
    const reworded = title !== found.title || text !== found.body;
    if (reworded || resubjected) {
      if ((await answersTo(tx, [found])).length > 0) {
        throw deps.refuse(409, governanceRefusals.proposalAnswered);
      }
      await checkSubjects(deps, tx, subjectIds);
    }
    const values = { title, body: text, closes_on: closesOn };
    const changes = changesBetween('governance.proposal', found, values, ['body']);
    if (Object.keys(changes).length === 0 && !resubjected) return readProposal(tx, proposalId);
    await governanceDb(tx)
      .updateTable('governance.proposal')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', proposalId)
      .execute();
    if (resubjected) {
      await governanceDb(tx)
        .deleteFrom('governance.proposal_subject')
        .where('proposal_id', '=', proposalId)
        .execute();
      await writeSubjects(tx, proposalId, subjectIds);
      changes['governance.proposal_subject.organisation_id'] = {};
    }
    await context.audit.record({
      action: 'governance.proposal.changed',
      entityId: proposalId,
      changes,
    });
    return readProposal(tx, proposalId);
  }

  /** Allowed for a group since archived, so nothing is left open on it for good. */
  async function withdrawProposal({ tx, context, input }: Args<ProposalParams>): Promise<Proposal> {
    const { proposalId } = input.params;
    await lockOpen(deps, tx, proposalId, 'update');
    await governanceDb(tx)
      .updateTable('governance.proposal')
      .set({ status: 'withdrawn', updated_by: context.membership.id })
      .where('id', '=', proposalId)
      .execute();
    await context.audit.record({
      action: 'governance.proposal.withdrawn',
      entityId: proposalId,
      changes: { 'governance.proposal.status': { before: 'open', after: 'withdrawn' } },
    });
    return readProposal(tx, proposalId);
  }

  async function remindProposal({
    tx,
    context,
    input,
  }: Personal<ProposalParams>): Promise<Proposal> {
    const { proposalId } = input.params;
    const found = await lockOpen(deps, tx, proposalId, 'update');
    await openBoard(deps, tx, found.board_id);
    const today = await todayFor(deps, tx);
    if (found.closes_on < today) throw deps.refuse(409, governanceRefusals.proposalClosed);
    if (found.reminded_on === today) throw deps.refuse(409, governanceRefusals.remindedToday);
    const asked = await stillToAnswer(tx, found, today);
    if (asked.length === 0) throw deps.refuse(409, governanceRefusals.nobodyToRemind);
    await governanceDb(tx)
      .updateTable('governance.proposal')
      .set({ reminded_on: today, updated_by: context.membership.id })
      .where('id', '=', proposalId)
      .execute();
    await deps.emailAboutProposal(tx, context, proposalId, asked, 'reminder');
    await context.audit.record({
      action: 'governance.proposal.reminded',
      entityId: proposalId,
      changes: {
        'governance.proposal.reminded_on': { before: found.reminded_on, after: today },
      },
    });
    return readProposal(tx, proposalId);
  }

  async function commentOnProposal({
    tx,
    context,
    input,
  }: Personal<ProposalParams & { body: CommentInput }>): Promise<Proposal> {
    const { proposalId } = input.params;
    await lockOpen(deps, tx, proposalId, 'share');
    await governanceDb(tx)
      .insertInto('governance.proposal_comment')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        proposal_id: proposalId,
        person_id: null,
        body: input.body.text,
        created_by: context.membership.id,
      }))
      .execute();
    await context.audit.record({
      action: 'governance.proposal.commented',
      entityId: proposalId,
      changes: { 'governance.proposal_comment.body': {} },
    });
    await tellWhoAsked(deps, tx, context, { about: 'proposal', recordId: proposalId });
    return readProposal(tx, proposalId);
  }

  /**
   * Records the decision. An answer stands as it was given: where the
   * group's rule now stops that member voting, they change it themselves.
   * Somebody erased since they answered is on no list of votes.
   */
  async function decideProposal({
    tx,
    context,
    input,
  }: Args<ProposalParams & { body: ProposalDecision }>): Promise<Proposal> {
    const { proposalId } = input.params;
    const { outcome, decidedOn, otherVotes, conflictsConfirmed, reading } = input.body;
    const found = await lockOpen(deps, tx, proposalId, 'update');
    const board = await openBoard(deps, tx, found.board_id);
    if (decidedOn < ((await askedOn(tx, 'id', proposalId)) ?? '')) {
      throw field('decidedOn', governanceMessages.decidedBeforeAsked);
    }
    const [answers, subjectIds] = await Promise.all([
      answersTo(tx, [found]),
      subjectIdsOf(tx, proposalId),
    ]);
    if (reading !== (await readingOf(found, subjectIds, answers))) {
      throw deps.refuse(409, governanceRefusals.proposalMoved);
    }
    if (otherVotes.some(({ personId }) => answers.some((each) => each.person_id === personId))) {
      throw field('otherVotes', governanceMessages.otherVotes);
    }
    const people = await deps.people(
      tx,
      answers.map((answer) => answer.person_id),
    );
    const given = answers
      .filter((answer) => people.get(answer.person_id)?.current === true)
      .map(({ person_id: personId, choice }) => ({ personId, choice }));
    // What each had declared when they answered, though it may have ended since.
    const held = new Map(
      answers.flatMap(({ person_id: personId, conflict_interest_id: interestId }) =>
        interestId === null || !given.some((each) => each.personId === personId)
          ? []
          : [[personId, interestId]],
      ),
    );
    if (board.conflict_rule === 'stop') {
      const voted = given.filter(({ choice }) => choice !== 'recused');
      const conflicts = await conflictsOn(
        tx,
        voted.map(({ personId }) => personId),
        subjectIds,
        decidedOn,
      );
      if (conflicts.size > 0 || voted.some(({ personId }) => held.has(personId))) {
        throw deps.refuse(409, governanceRefusals.proposalConflict);
      }
    }
    const decision = await createDecision(
      {
        tx,
        context,
        input: {
          body: {
            boardId: found.board_id,
            meetingId: null,
            title: found.title,
            text: found.body,
            outcome,
            decidedOn,
            votes: null,
            namedVotes: [...given, ...otherVotes],
            subjectIds,
            conflictsConfirmed,
          },
        },
      },
      held,
    );
    await governanceDb(tx)
      .updateTable('governance.proposal')
      .set({ status: 'decided', decision_id: decision.id, updated_by: context.membership.id })
      .where('id', '=', proposalId)
      .execute();
    await context.audit.record({
      action: 'governance.proposal.decided',
      entityId: proposalId,
      changes: {
        'governance.proposal.status': { before: 'open', after: 'decided' },
        'governance.proposal.decision_id': { after: decision.id },
      },
    });
    return readProposal(tx, proposalId);
  }

  return {
    listProposals,
    getProposal,
    createProposal,
    updateProposal,
    withdrawProposal,
    remindProposal,
    commentOnProposal,
    decideProposal,
  };
}
