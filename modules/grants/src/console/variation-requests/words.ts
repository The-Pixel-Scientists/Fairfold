// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a change a grantee asked for reads wherever staff meet it: under the
// message that asked for it, and on the grant.

import type { TagTone } from '@pixel-scientists/ui';

import type { BudgetLineName, VariationRequest } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { periodOf, pounds } from '../finance/drafts.ts';

/** "Equipment, 2027": a line's name, with its period. */
export const lineWords = (line: BudgetLineName): string => `${line.category}, ${periodOf(line)}`;

const samePeriod = (a: BudgetLineName, b: BudgetLineName) =>
  a.year === b.year && a.quarter === b.quarter;

/** "£600, Equipment to Sessional workers, 2027", with each line's own period where they differ. */
export function moveWords(
  { from, to, amountMinor }: VariationRequest['moves'][number],
  currency: string,
): string {
  const lines = samePeriod(from, to)
    ? `${from.category} to ${lineWords(to)}`
    : `${lineWords(from)} to ${lineWords(to)}`;
  return `${pounds(amountMinor, currency)}, ${lines}`;
}

/** What it would change, in the fewest words; null where only its own words say. */
export function proposalWords(request: VariationRequest, currency: string): string | null {
  if (request.proposedDueOn !== null) {
    const by = `by ${formatDate(request.proposedDueOn)}`;
    return request.report === null ? by : `${request.report.title} ${by}`;
  }
  if (request.proposedEndOn !== null) return `finish by ${formatDate(request.proposedEndOn)}`;
  if (request.proposedAwardMinor !== null) return pounds(request.proposedAwardMinor, currency);
  if (request.moves.length > 0) {
    return request.moves.map((move) => moveWords(move, currency)).join('; ');
  }
  return null;
}

/** Where it stands: an accepted one that needs approval says how that is going. */
export function standing(request: VariationRequest): { text: string; tone: TagTone } {
  switch (request.state) {
    case 'waiting':
      return { text: 'To decide', tone: 'info' };
    case 'declined':
      return { text: 'Declined', tone: 'neutral' };
    case 'withdrawn':
      return { text: 'Withdrawn', tone: 'neutral' };
    case 'accepted':
      if (request.change?.state === 'waiting') {
        return { text: 'Waiting for approval', tone: 'warning' };
      }
      return request.change?.state === 'refused'
        ? { text: 'Not approved', tone: 'danger' }
        : { text: 'Agreed', tone: 'success' };
  }
}

/** What agreeing can do by itself, or null where a member makes the change on the grant. */
export function makeWords(
  request: VariationRequest,
): { label: string; hint: string; done: string } | null {
  const approval = {
    hint: 'Somebody else approves it before it takes effect.',
    done: 'Agreed. It now waits for somebody else to approve it.',
  };
  if (request.proposedDueOn !== null && request.report !== null) {
    return {
      label: 'Move the report’s date now',
      hint: `${request.report.title} will be due on ${formatDate(request.proposedDueOn)}.`,
      done: 'Agreed, and the report’s date has moved.',
    };
  }
  if (request.proposedEndOn !== null) return { label: 'Ask for the new end date', ...approval };
  if (request.proposedAwardMinor !== null) return { label: 'Ask for the new award', ...approval };
  if (request.moves.length > 0) {
    return {
      label: 'Move the money now',
      hint: 'The budget changes at once. The award stays the same.',
      done: 'Agreed, and the money has moved.',
    };
  }
  return null;
}
