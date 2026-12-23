// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a voter is emailed (ADR 0068). A link's key is in its fragment, which
// a browser never sends in a request. Every email says who it is from, what
// it is about and what to do if it was not asked for. None says how anybody
// voted.

import type { FormatCountry } from '@pixel-scientists/domain/platform';

import { closingTimeWords } from '../../contracts/index.ts';

export interface VoteFacts {
  readonly funder: string;
  readonly title: string;
  readonly opensAt: Date;
  readonly closesAt: Date;
  readonly timeZone: string;
  /** Whose way of writing dates it follows: the funder's. */
  readonly formats: FormatCountry;
}

export interface VoteEmail {
  readonly subject: string;
  readonly text: string;
}

export const votePage = (portalOrigin: string, slug: string, voteId: string): string =>
  `${portalOrigin}/${encodeURIComponent(slug)}/votes/${voteId}`;

/** An email header is one line. */
const oneLine = (text: string): string => text.replaceAll(/\s+/g, ' ').trim();

const lines = (...paragraphs: readonly string[]): string => `${paragraphs.join('\n\n')}\n`;

export function linkEmail(
  vote: VoteFacts,
  page: string,
  key: string,
  { why, now }: { readonly why: 'listed' | 'asked' | 'reminder'; readonly now: Date },
): VoteEmail {
  const opens = closingTimeWords(vote.opensAt, vote.timeZone, vote.formats);
  const closes = closingTimeWords(vote.closesAt, vote.timeZone, vote.formats);
  const open = vote.opensAt <= now;
  const reasons = {
    listed: `${vote.funder} has asked you to vote in "${vote.title}".`,
    asked: `You asked for a link to vote in "${vote.title}", run by ${vote.funder}.`,
    reminder: `There is still time to vote in "${vote.title}", run by ${vote.funder}.`,
  };
  return {
    subject: oneLine(
      why === 'reminder' ? `Reminder to vote: ${vote.title}` : `Your voting link: ${vote.title}`,
    ),
    text: lines(
      reasons[why],
      open
        ? `Voting is open until ${closes}.`
        : `Voting opens at ${opens} and closes at ${closes}.`,
      `Your link:\n${page}#${key}`,
      'The link is for you alone and works once, so please do not pass it on. Any link we sent you before has stopped working.',
      `Your vote is secret. Once voting has closed, ${vote.funder} can see that you voted. They can never see what you chose.`,
      why === 'asked'
        ? 'If you did not ask for this, you can ignore it.'
        : `If you think this was sent to you by mistake, tell ${vote.funder}.`,
    ),
  };
}

/** For an address that asked for a link and cannot have one: why, told to its owner and nobody else. */
export function noLinkEmail(vote: VoteFacts, why: 'voted' | 'unknown' | 'outside'): VoteEmail {
  const reasons = {
    voted:
      'This address has already voted, so there is no new link. Each voter has one vote, and nobody can change it once it is cast.',
    unknown: `Only people ${vote.funder} has listed can vote by email, and this address is not on the list. If you expected it to be, ask them to add you, or use the address they have for you.`,
    outside: `This vote is for people who live in particular postcodes, and the one you gave is not in the area. If that is wrong, contact ${vote.funder}.`,
  };
  return {
    subject: oneLine(`About your vote: ${vote.title}`),
    text: lines(
      `Somebody asked for a link to vote in "${vote.title}", run by ${vote.funder}, with this email address.`,
      reasons[why],
      'If it was not you, you can ignore this.',
    ),
  };
}
