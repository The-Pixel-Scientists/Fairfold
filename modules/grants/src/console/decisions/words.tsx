// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a decision is put in words and tags, so the page, the dialogs and the
// tests say the same thing. Colour only ever backs the words up.

import { Tag } from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';

import { decisionEmailStatuses } from '../../contracts/index.ts';
import type { AwardAuthority, DecisionRow, Outcome } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { useOutcomeWord } from '../wording.ts';

const outcomeTones: Readonly<Record<Outcome, TagTone>> = {
  accepted: 'success',
  waitlisted: 'warning',
  declined: 'danger',
};

export function OutcomeTag({ decision }: { decision: { readonly outcome: Outcome } | null }) {
  const outcomeWord = useOutcomeWord();
  return decision === null ? (
    <span className="text-muted">No decision yet</span>
  ) : (
    <Tag tone={outcomeTones[decision.outcome]}>{outcomeWord(decision.outcome)}</Tag>
  );
}

/** A list of names in words: "A", "A or B", "A, B or C". */
export const orWords = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1] ?? ''}`;

const people = (count: number | null) =>
  count === null || count === 1 ? 'one person' : `${String(count)} people`;

/** An award's standing with the delegated authority (#334): a short tag, and what it means. */
export function authorityWords(authority: AwardAuthority): {
  tone: TagTone;
  tag: string;
  detail: string;
} {
  const holders = orWords(authority.holders);
  const boards = orWords(authority.boards.map(({ name }) => name));
  switch (authority.state) {
    case 'own':
      return {
        tone: 'success',
        tag: 'Within authority',
        detail: 'Whoever recorded it may approve an award of this size on their own.',
      };
    case 'not_asked':
      return {
        tone: 'warning',
        tag: 'Needs approval',
        detail: `Needs approval from ${people(authority.approvers)} in ${holders}. Ask for it before release.`,
      };
    case 'waiting':
      return {
        tone: 'warning',
        tag: 'Waiting for approval',
        detail: `Waiting for ${people(authority.approvers)} in ${holders} to approve it.`,
      };
    case 'approved':
      return {
        tone: 'success',
        tag: 'Approved',
        detail: `Approved under the delegated authority.`,
      };
    case 'rejected':
      return {
        tone: 'danger',
        tag: 'Approval rejected',
        detail: 'The approval was rejected. Change the award, or ask again.',
      };
    case 'withdrawn':
      return {
        tone: 'warning',
        tag: 'Approval withdrawn',
        detail: 'The request for approval was withdrawn. Ask again before release.',
      };
    case 'board':
      return {
        tone: 'warning',
        tag: 'Board decides',
        detail: `${boards} decides awards of this size. Name the decision that approved it before release.`,
      };
    case 'board_linked': {
      const decision = authority.boardDecision;
      return {
        tone: 'success',
        tag: 'Board approved',
        detail:
          decision === null
            ? 'Approved by the board.'
            : `${decision.board}: ${decision.title}, ${formatDate(decision.decidedOn)}.`,
      };
    }
    case 'nobody':
      return {
        tone: 'danger',
        tag: 'No authority',
        detail:
          'No one may approve an award of this size under your delegated authority, or the authority has ended.',
      };
  }
}

/** The tag for an award's standing with the delegated authority. */
export function AuthorityTag({ authority }: { authority: AwardAuthority }) {
  const words = authorityWords(authority);
  return <Tag tone={words.tone}>{words.tag}</Tag>;
}

/** Whether the applicant has been told, and how their email stands once they have. */
export function ReleaseState({ row }: { row: DecisionRow }) {
  const released = (row.decision?.releasedAt ?? null) !== null;
  return (
    <span className="flex flex-col items-start gap-1">
      <Tag tone={released ? 'success' : 'neutral'}>{released ? 'Released' : 'Not released'}</Tag>
      {row.authority !== null && <AuthorityTag authority={row.authority} />}
      {row.email !== null && (
        <span className="text-sm font-normal text-muted">
          Email: {decisionEmailStatuses[row.email].toLowerCase()}
        </span>
      )}
    </span>
  );
}

/** A figure a row may not have yet. A screen reader hears the words, not a dash. */
export function Missing({ children }: { children: string }) {
  return (
    <>
      <span aria-hidden="true" className="text-muted">
        –
      </span>
      <span className="sr-only">{children}</span>
    </>
  );
}
