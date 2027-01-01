// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A trustee's own part in deciding between meetings (ADR 0091): what their
// groups have been asked, their answer, and what was said about it. They
// see how many have answered and never who chose what (ADR 0069), so nobody
// waits to see how others vote. An interest they declared in an
// organisation the proposal is about is checked as they answer.

import { governanceMessages, governanceRefusals, TRUSTEE_PAGE_SIZE } from '../contracts/index.ts';
import type {
  ProposalAnswer,
  CommentInput,
  TrusteeHome,
  TrusteeProposal,
  TrusteeProposalRow,
  TrusteeProposals,
  TrusteeProposalsQuery,
} from '../contracts/index.ts';
import { readBoardRow } from './boards.ts';
import { tellStaff } from './comment-readers.ts';
import {
  fieldProblem,
  governanceDb,
  iso,
  pageOf,
  type Args,
  type GovernanceDependencies,
  type Personal,
  type Tx,
} from './context.ts';
import { conflictsOn } from './decisions.ts';
import {
  answersTo,
  commentsOn,
  inOrder,
  lockOpen,
  readingOf,
  selectProposals,
  subjectIdsOf,
  toRow,
  type ProposalParams,
} from './proposal-rows.ts';
import { openSeats, trusteeOf, type Trustee } from './trustees.ts';

/** Every proposal put to the trustee's groups, open ones first, with their own answer. */
async function proposalsOf(tx: Tx, trustee: Trustee) {
  const rows = inOrder(
    await selectProposals(governanceDb(tx))
      .where(
        'p.board_id',
        'in',
        trustee.seats.map((seat) => seat.board_id),
      )
      .execute(),
  );
  const [answers, seats] = await Promise.all([answersTo(tx, rows), openSeats(tx, trustee.today)]);
  return rows.map((stored) => {
    const own = answers.find(
      (answer) => answer.proposal_id === stored.id && answer.person_id === trustee.personId,
    );
    const row: TrusteeProposalRow = {
      ...toRow(stored, answers, seats),
      board: { id: stored.board_id, name: stored.board_name },
      open: stored.status === 'open' && stored.closes_on >= trustee.today,
      choice: own?.choice ?? null,
    };
    return { stored, row, own };
  });
}

/** What the trustee has been asked and not answered, soonest to close first. */
export async function waitingFor(tx: Tx, trustee: Trustee): Promise<TrusteeHome['proposals']> {
  return (await proposalsOf(tx, trustee))
    .filter(({ row }) => row.open && row.choice === null)
    .map(({ row }) => ({
      id: row.id,
      title: row.title,
      board: row.board,
      closesOn: row.closesOn,
    }));
}

export function trusteeProposalHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);
  const caller = ({ tx, context }: Args<unknown>) => trusteeOf(deps, tx, context.membership.id);

  async function listTrusteeProposals(
    args: Args<{ query: TrusteeProposalsQuery }>,
  ): Promise<TrusteeProposals> {
    const trustee = await caller(args);
    const found = await proposalsOf(args.tx, trustee);
    const shown = pageOf(found, TRUSTEE_PAGE_SIZE, args.input.query.page);
    return {
      today: trustee.today,
      proposals: shown.shown.map(({ row }) => row),
      total: shown.total,
      page: shown.page,
      pages: shown.pages,
    };
  }

  /** The interest the trustee declared in an organisation it is about, and the group's rule. */
  async function conflictOf(tx: Tx, trustee: Trustee, proposalId: string, boardId: string) {
    const [subjectIds, board] = await Promise.all([
      subjectIdsOf(tx, proposalId),
      readBoardRow(tx, boardId),
    ]);
    const conflicts = await conflictsOn(tx, [trustee.personId], subjectIds, trustee.today);
    return {
      subjectIds,
      interestId: conflicts.get(trustee.personId) ?? null,
      rule: board?.conflict_rule === 'stop' ? ('stop' as const) : ('warn' as const),
    };
  }

  async function read(tx: Tx, trustee: Trustee, proposalId: string): Promise<TrusteeProposal> {
    const found = (await proposalsOf(tx, trustee)).find(({ row }) => row.id === proposalId);
    if (found === undefined) throw deps.notFound();
    const { stored, row, own } = found;
    const [{ subjectIds, interestId, rule }, comments] = await Promise.all([
      conflictOf(tx, trustee, proposalId, stored.board_id),
      commentsOn(deps, tx, proposalId),
    ]);
    const organisations = await deps.organisations(tx, subjectIds);
    const { votes_for: inFavour, votes_against: against, votes_abstained: abstained } = stored;
    return {
      ...row,
      today: trustee.today,
      text: stored.body,
      reading: await readingOf(stored, subjectIds),
      subjects: subjectIds.flatMap((id) => organisations.get(id) ?? []),
      answeredAt: own === undefined ? null : iso(own.updated_at),
      conflict: interestId === null ? null : rule,
      votes:
        inFavour === null || against === null || abstained === null
          ? null
          : { for: inFavour, against, abstained },
      comments: comments.map(({ personId, ...comment }) => ({
        ...comment,
        own: personId === trustee.personId,
      })),
    };
  }

  const getTrusteeProposal = async (args: Args<ProposalParams>): Promise<TrusteeProposal> =>
    read(args.tx, await caller(args), args.input.params.proposalId);

  /** The proposal, held open, for a trustee who sits on its group. */
  async function takePart(args: Args<ProposalParams>) {
    const trustee = await caller(args);
    const { proposalId } = args.input.params;
    const sits = await governanceDb(args.tx)
      .selectFrom('governance.proposal')
      .select('board_id')
      .where('id', '=', proposalId)
      .executeTakeFirst();
    if (!trustee.seats.some((seat) => seat.board_id === sits?.board_id)) throw deps.notFound();
    return { trustee, proposal: await lockOpen(deps, args.tx, proposalId, 'share') };
  }

  /**
   * When the caller last answered, held for the answer that follows (ADR
   * 0089), or null for somebody who has not.
   */
  async function answerChanged(
    tx: Tx,
    membershipId: string,
    proposalId: string,
  ): Promise<Date | null> {
    const db = governanceDb(tx);
    await db
      .selectFrom('governance.proposal')
      .select('id')
      .where('id', '=', proposalId)
      .forShare()
      .execute();
    const row = await db
      .selectFrom('governance.proposal_answer as a')
      .innerJoin('governance.trustee_access as t', 't.person_id', 'a.person_id')
      .select('a.updated_at')
      .where('a.proposal_id', '=', proposalId)
      .where('t.membership_id', '=', membershipId)
      .where('t.status', '=', 'active')
      .forUpdate('a')
      .executeTakeFirst();
    return row?.updated_at ?? null;
  }

  async function answerProposal(
    args: Args<ProposalParams & { body: ProposalAnswer }>,
  ): Promise<TrusteeProposal> {
    const { tx, context, input } = args;
    const { choice, conflictConfirmed, reading } = input.body;
    const { trustee, proposal } = await takePart(args);
    if (proposal.closes_on < trustee.today) {
      throw deps.refuse(409, governanceRefusals.proposalClosed);
    }
    const { subjectIds, interestId, rule } = await conflictOf(
      tx,
      trustee,
      proposal.id,
      proposal.board_id,
    );
    if (reading !== (await readingOf(proposal, subjectIds))) {
      throw deps.refuse(409, governanceRefusals.proposalReworded);
    }
    if (interestId !== null && choice !== 'recused') {
      if (rule === 'stop') throw field('choice', governanceMessages.answerStop);
      if (!conflictConfirmed) throw field('conflictConfirmed', governanceMessages.answerWarn);
    }
    const before = await governanceDb(tx)
      .selectFrom('governance.proposal_answer')
      .select('choice')
      .where('proposal_id', '=', proposal.id)
      .where('person_id', '=', trustee.personId)
      .forUpdate()
      .executeTakeFirst();
    const { id } = await governanceDb(tx)
      .insertInto('governance.proposal_answer')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        proposal_id: proposal.id,
        person_id: trustee.personId,
        choice,
        conflict_interest_id: interestId,
      }))
      .onConflict((conflict) =>
        conflict
          .columns(['tenant_id', 'proposal_id', 'person_id'])
          .doUpdateSet({ choice, conflict_interest_id: interestId }),
      )
      .returning('id')
      .executeTakeFirstOrThrow();
    // That they answered, never which way. What a changed answer said is kept beside the event (ADR 0141).
    await context.audit.record({
      action: 'governance.proposal_answer.given',
      entityId: id,
      changes: { 'governance.proposal_answer.choice': {} },
      ...(before === undefined || before.choice === choice
        ? {}
        : { earlier: { 'governance.proposal_answer.choice': before.choice } }),
    });
    return read(tx, trustee, proposal.id);
  }

  async function commentAsTrustee(
    args: Personal<ProposalParams & { body: CommentInput }>,
  ): Promise<TrusteeProposal> {
    const { tx, context, input } = args;
    const { trustee, proposal } = await takePart(args);
    const { id } = await governanceDb(tx)
      .insertInto('governance.proposal_comment')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        proposal_id: proposal.id,
        person_id: trustee.personId,
        body: input.body.text,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'governance.proposal_comment.added',
      entityId: id,
      changes: { 'governance.proposal_comment.body': {} },
    });
    await tellStaff(deps, tx, context, { about: 'proposal', recordId: proposal.id });
    return read(tx, trustee, proposal.id);
  }

  return {
    listTrusteeProposals,
    getTrusteeProposal,
    answerChanged,
    answerProposal,
    commentAsTrustee,
  };
}
