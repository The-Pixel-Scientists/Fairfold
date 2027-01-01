// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What staff and trustees both read of proposals (ADR 0091): the stored
// rows, who was asked, how they answered and what was said. Who may see
// which part is each caller's to decide.

import { governanceRefusals } from '../contracts/index.ts';
import type { ProposalRow, ProposalStatus, VoteChoice } from '../contracts/index.ts';
import { signed } from './comments.ts';
import {
  governanceDb,
  type GovernanceContext,
  type GovernanceDb,
  type GovernanceDependencies,
  type Tx,
} from './context.ts';
import type { openSeats } from './trustees.ts';

export interface ProposalParams {
  readonly params: { readonly proposalId: string };
}

/** Proposals with their dates as text, so no time zone touches them. */
export const selectProposals = (db: GovernanceDb) =>
  db
    .selectFrom('governance.proposal as p')
    .innerJoin('governance.board as b', 'b.id', 'p.board_id')
    .leftJoin('governance.decision_record as d', 'd.id', 'p.decision_id')
    .select((eb) => [
      'p.id',
      'p.board_id',
      'p.title',
      'p.body',
      eb.cast<string>('p.closes_on', 'text').as('closes_on'),
      'p.status',
      'p.decision_id',
      eb.cast<string | null>('p.reminded_on', 'text').as('reminded_on'),
      'p.created_at',
      'p.updated_at',
      'b.name as board_name',
      'd.outcome',
      eb.cast<string | null>('d.decided_on', 'text').as('decided_on'),
      'd.votes_for',
      'd.votes_against',
      'd.votes_abstained',
    ]);

export type StoredProposal = Awaited<
  ReturnType<ReturnType<typeof selectProposals>['executeTakeFirstOrThrow']>
>;

export interface Answer {
  readonly proposal_id: string;
  readonly person_id: string;
  readonly choice: VoteChoice;
  /** The interest they had declared when they answered, in an organisation it is about. */
  readonly conflict_interest_id: string | null;
  readonly updated_at: Date;
}

/** Open ones first, by closing day, then the rest with the latest first. */
export const inOrder = (rows: readonly StoredProposal[]): StoredProposal[] =>
  rows.toSorted((a, b) => {
    const open = Number(b.status === 'open') - Number(a.status === 'open');
    if (open !== 0) return open;
    const days = a.closes_on.localeCompare(b.closes_on);
    if (days !== 0) return a.status === 'open' ? days : -days;
    return a.id.localeCompare(b.id);
  });

/**
 * The answers that count: from people who sit, or sat, on the group. One
 * whose seat was removed as a mistake was never asked.
 */
export async function answersTo(
  tx: Tx,
  proposals: readonly Pick<StoredProposal, 'id'>[],
): Promise<readonly Answer[]> {
  if (proposals.length === 0) return [];
  const rows = await governanceDb(tx)
    .selectFrom('governance.proposal_answer as a')
    .innerJoin('governance.proposal as p', 'p.id', 'a.proposal_id')
    .select(['a.proposal_id', 'a.person_id', 'a.choice', 'a.conflict_interest_id', 'a.updated_at'])
    .where(
      'a.proposal_id',
      'in',
      proposals.map(({ id }) => id),
    )
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('governance.board_member as s')
          .select('s.id')
          .whereRef('s.board_id', '=', 'p.board_id')
          .whereRef('s.person_id', '=', 'a.person_id'),
      ),
    )
    .orderBy('a.created_at')
    .orderBy('a.id')
    .execute();
  return rows.map((row) => ({ ...row, choice: row.choice as VoteChoice }));
}

export type Seat = Awaited<ReturnType<typeof openSeats>>[number];

/** The people a proposal is put to: each with an open seat on its group, once. */
export const seatedOn = (seats: readonly Seat[], boardId: string): string[] => [
  ...new Set(seats.filter((seat) => seat.board_id === boardId).map((seat) => seat.person_id)),
];

export const toRow = (
  row: StoredProposal,
  answers: readonly Answer[],
  seats: readonly Seat[],
): ProposalRow => {
  const answered = answers.filter((answer) => answer.proposal_id === row.id);
  return {
    id: row.id,
    title: row.title,
    closesOn: row.closes_on,
    status: row.status as ProposalStatus,
    answered: answered.length,
    asked: new Set([...seatedOn(seats, row.board_id), ...answered.map((each) => each.person_id)])
      .size,
    decision:
      row.decision_id === null
        ? null
        : { id: row.decision_id, outcome: row.outcome ?? '', decidedOn: row.decided_on ?? '' },
  };
};

export async function subjectIdsOf(tx: Tx, proposalId: string): Promise<string[]> {
  const rows = await governanceDb(tx)
    .selectFrom('governance.proposal_subject')
    .select('organisation_id')
    .where('proposal_id', '=', proposalId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.map((row) => row.organisation_id);
}

/** Stands for what a proposal asks, and for the answers where the caller was shown them. */
export async function readingOf(
  proposal: Pick<StoredProposal, 'title' | 'body'>,
  subjectIds: readonly string[],
  answers: readonly Pick<Answer, 'person_id' | 'choice'>[] = [],
): Promise<string> {
  const parts = [
    proposal.title,
    proposal.body,
    subjectIds.toSorted(),
    answers.map(({ person_id: personId, choice }) => `${personId} ${choice}`).toSorted(),
  ];
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  return Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('base64url');
}

/** What was said about a proposal, oldest first. */
export const commentsOn = async (deps: GovernanceDependencies, tx: Tx, proposalId: string) =>
  signed(
    deps,
    tx,
    await governanceDb(tx)
      .selectFrom('governance.proposal_comment')
      .select(['id', 'person_id', 'body', 'created_at', 'created_by'])
      .where('proposal_id', '=', proposalId)
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
  );

/** The proposal, held until the request ends, and still open. */
export async function lockOpen(
  deps: GovernanceDependencies,
  tx: Tx,
  proposalId: string,
  lock: 'update' | 'share',
) {
  const query = governanceDb(tx)
    .selectFrom('governance.proposal')
    .select((eb) => [
      'id',
      'board_id',
      'title',
      'body',
      eb.cast<string>('closes_on', 'text').as('closes_on'),
      'status',
      eb.cast<string | null>('reminded_on', 'text').as('reminded_on'),
    ])
    .where('id', '=', proposalId);
  const row = await (lock === 'update' ? query.forUpdate() : query.forShare()).executeTakeFirst();
  if (row === undefined) throw deps.notFound();
  if (row.status !== 'open') throw deps.refuse(409, governanceRefusals.proposalSettled);
  return row;
}

/** The day the group was asked, where the organisation is, from the proposal or the decision it became. */
export async function askedOn(
  tx: Tx,
  column: 'id' | 'decision_id',
  value: string,
): Promise<string | null> {
  const row = await governanceDb(tx)
    .$extendTables<{ 'app.tenant': { timezone: string } }>()
    .selectFrom('governance.proposal')
    .select((eb) =>
      eb
        .cast<string>(
          eb.cast(
            eb.fn('timezone', [eb.selectFrom('app.tenant').select('timezone'), 'created_at']),
            'date',
          ),
          'text',
        )
        .as('asked_on'),
    )
    .where(column, '=', value)
    .executeTakeFirst();
  return row?.asked_on ?? null;
}

/** A decision removed as a mistake gives its proposal back, still to be decided. */
export async function reopenProposal(
  tx: Tx,
  context: GovernanceContext,
  decisionId: string,
): Promise<void> {
  const reopened = await governanceDb(tx)
    .updateTable('governance.proposal')
    .set({ status: 'open', decision_id: null, updated_by: context.membership.id })
    .where('decision_id', '=', decisionId)
    .returning('id')
    .executeTakeFirst();
  if (reopened === undefined) return;
  await context.audit.record({
    action: 'governance.proposal.reopened',
    entityId: reopened.id,
    changes: { 'governance.proposal.status': { before: 'decided', after: 'open' } },
  });
}
