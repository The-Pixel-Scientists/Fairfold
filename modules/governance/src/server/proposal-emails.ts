// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's email to one member of a group about a proposal (ADR 0091):
// when it is put to them, and when staff remind whoever has not answered.
// It says which group is asked and by when, and never what is being
// decided, since an inbox may be shared. Everything is read again as it is
// sent, so nobody is asked about something already decided or answered.

import { funderFormats, funderToday } from '@pixel-scientists/db';
import { formatDay } from '@pixel-scientists/domain/platform';

import type { GovernanceAuditAction } from '../contracts/index.ts';
import { governanceDb, type ProposalEmailKind, type Tx } from './context.ts';
import { answersTo } from './proposal-rows.ts';

export interface ProposalEmailDependencies {
  readonly send: (
    tx: Tx,
    email: {
      readonly personId: string;
      readonly subject: string;
      readonly text: string;
      readonly requestId?: string;
    },
  ) => Promise<{ readonly sent: boolean }>;
  /** The organisation's name, and the address of a page in its portal. */
  readonly organisation: (
    tx: Tx,
  ) => Promise<{ readonly name: string; readonly address: (path: string) => string }>;
  /** Records the event with the job as its actor. */
  readonly audit: (event: {
    readonly action: GovernanceAuditAction;
    readonly entityId: string;
    readonly subjectPartyId: string;
  }) => Promise<void>;
}

export async function sendProposalEmail(
  tx: Tx,
  deps: ProposalEmailDependencies,
  asked: {
    readonly proposalId: string;
    readonly personId: string;
    readonly kind: ProposalEmailKind;
  },
  requestId: string,
): Promise<'missing' | 'done'> {
  const { proposalId, personId, kind } = asked;
  const db = governanceDb(tx);
  const today = await funderToday(tx);
  // Only what the email needs: the worker has no right to read decisions.
  const proposal = await db
    .selectFrom('governance.proposal as p')
    .innerJoin('governance.board as b', 'b.id', 'p.board_id')
    .select((eb) => [
      'p.id',
      'p.board_id',
      'p.status',
      eb.cast<string>('p.closes_on', 'text').as('closes_on'),
      'b.name as board_name',
      'b.archived_at',
    ])
    .where('p.id', '=', proposalId)
    .executeTakeFirst();
  if (proposal === undefined) return 'missing';
  if (proposal.status !== 'open' || proposal.closes_on < today || proposal.archived_at !== null) {
    return 'done';
  }
  const [seat, access, answers] = await Promise.all([
    db
      .selectFrom('governance.board_member')
      .select('id')
      .where('board_id', '=', proposal.board_id)
      .where('person_id', '=', personId)
      .where((eb) => eb.or([eb('started_on', 'is', null), eb('started_on', '<=', today)]))
      .where((eb) => eb.or([eb('ended_on', 'is', null), eb('ended_on', '>', today)]))
      .executeTakeFirst(),
    db
      .selectFrom('governance.trustee_access')
      .select('id')
      .where('person_id', '=', personId)
      .where('status', '=', 'active')
      .executeTakeFirst(),
    answersTo(tx, [proposal]),
  ]);
  const stillAsked =
    seat !== undefined &&
    access !== undefined &&
    !answers.some((answer) => answer.person_id === personId);
  if (!stillAsked) return 'done';
  const organisation = await deps.organisation(tx);
  const by = formatDay(proposal.closes_on, undefined, await funderFormats(tx));
  const { sent } = await deps.send(tx, {
    personId,
    requestId,
    subject:
      kind === 'opened'
        ? `${proposal.board_name}: a decision for you by ${by}`
        : `${proposal.board_name}: we still need your answer by ${by}`,
    text: [
      kind === 'opened'
        ? `${organisation.name} is asking ${proposal.board_name} to decide something without waiting for the next meeting.`
        : `${organisation.name} has asked ${proposal.board_name} to decide something, and you have not answered yet.`,
      `Read it and answer by ${by}:`,
      organisation.address(`/board/proposals/${proposal.id}`),
      'You can ask a question there, and change your answer until then. To keep it private, this email does not say what it is about.',
    ].join('\n\n'),
  });
  await deps.audit({
    action: sent ? 'governance.proposal.emailed' : 'governance.proposal.email_not_sent',
    entityId: proposal.id,
    subjectPartyId: personId,
  });
  return 'done';
}
