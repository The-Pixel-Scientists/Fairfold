// SPDX-License-Identifier: AGPL-3.0-or-later
//
// governance's messages, in the words of docs/CONTENT-STYLE.md: what is
// wrong and how to fix it. None repeats a submitted value. Validation
// messages are attached with says(), which marks them as written from a
// catalogue, so messageForIssue() shows them on both sides. Refusals are the
// detail of a problem the server answers.

import { catalogueParams } from '@pixel-scientists/domain/platform';

export const governanceMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  boardName: 'Enter a name.',
  boardKind: 'Enter what kind of group this is, such as Board or Committee.',
  quorum: 'Enter a whole number from 1 to 500, or leave it empty.',
  parent: 'Choose a group from the list that is not archived and does not report to this one.',
  meetingTitle: 'Enter a title for the meeting.',
  meetingDate: 'Enter the date of the meeting.',
  agenda: 'Add up to 100 agenda items.',
  agendaTitle: 'Enter a title for the agenda item.',
  status: 'Choose whether the meeting is planned, was held or was cancelled.',
  board: 'Choose a group from the list that is not archived.',
  meeting: 'Choose a meeting of this group whose minutes are not yet approved.',
  decisionTitle: 'Enter a title for the decision.',
  outcome: 'Enter the outcome, such as Approved.',
  decisionDate: 'Enter the date of the decision.',
  votes: 'Enter a whole number from 0 to 500 for each count, or leave all three empty.',
  duty: 'Enter what is being approved.',
  action: 'Choose an approval from the list, or none.',
  ceiling: 'Enter an amount from 0 to 1,000,000,000 pounds, or leave it empty for any amount.',
  approvers: 'Enter how many approvers it takes, from 1 to 9.',
  holderKind: 'Choose whether a role, a team or a board holds this authority.',
  holder: 'Choose who holds this authority from the list.',
  amount: 'Enter an amount in pence, as a whole number from 0.',
  person: 'Choose a person from the search results.',
  memberRole: 'Enter their role on this group, such as Chair or Member.',
  term: 'Enter an end date that is on or after the start date.',
  termEnds: 'Enter a date the term ends that is on or after the start date.',
  searchTooLong: 'Search with 100 characters or fewer.',
  attendanceTwice: 'Record each person once.',
  nature: 'Enter the kind of interest, such as Financial.',
  interestSummary: 'Enter what the interest is.',
  declaredOn: 'Enter the date the interest was declared.',
  interestEnd: 'Enter an end date that is on or after the date it was declared.',
  voteChoice: 'Choose for, against, abstained or took no part.',
  namedVotes: 'Choose each person once, from the people who sit on this group.',
  organisation: 'Choose an organisation from the search results.',
  subjects: 'Choose each organisation once, up to 20.',
  conflictRule: 'Choose what happens when a member has declared an interest.',
  conflictWarn:
    'Someone you named as voting has declared an interest in an organisation this decision is about. Record them as taking no part, or confirm that they voted.',
  conflictStop:
    "Someone you named as voting has declared an interest in an organisation this decision is about. This group's rule is that they take no part, so record them as taking no part.",
} as const;

export type GovernanceMessage = (typeof governanceMessages)[keyof typeof governanceMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: GovernanceMessage) {
  return { error: message, params: catalogueParams };
}

/** The detail of each problem governance's routes answer with 409. */
export const governanceRefusals = {
  nameTaken: 'Another group already has this name. Enter a different name.',
  archived: 'This group is archived, so nothing about it can change.',
  hasGroups: 'Other groups report to this one. Move or archive those first.',
  holdsAuthority:
    'A delegation rule names this group. Change or remove that rule first, then archive the group.',
  approved: "This meeting's minutes are approved, so the meeting and its decisions can't change.",
  notHeld: 'Mark the meeting as held and enter its minutes before you approve them.',
  alreadySits:
    'This person already has an open seat on this group. End that seat first, or change it.',
  personGone:
    "This person's record was merged or erased. Search for them again and choose the current record.",
  interestWeighed:
    'A recorded vote was checked against this interest, so it stays on the register. End it instead.',
} as const;
