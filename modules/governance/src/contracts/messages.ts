// SPDX-License-Identifier: AGPL-3.0-or-later
//
// governance's messages, in the words of docs/CONTENT-STYLE.md: what is
// wrong and how to fix it. None repeats a submitted value. Validation
// messages are attached with says(), which marks them as written from a
// catalogue, so messageForIssue() shows them on both sides. Refusals are the
// detail of a problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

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
  words: 'Enter a word or short phrase for each level.',
  wordsTwice: 'Use a different word for each one.',
  oneToThirty: 'Enter from 1 to 30, each on its own line.',
  bands: 'Enter a score for high that is above the score for medium.',
  score: 'Enter a whole number from 2 to 25.',
  months: 'Enter a whole number of months in the range shown.',
  riskTitle: 'Enter the risk in a few words.',
  category: 'Enter a category.',
  owner: 'Choose someone from the list.',
  target: 'Choose both a likelihood and an impact for the target, or neither.',
  riskIdentified: 'Enter the date the risk was identified, today or earlier.',
  nextReview: 'Enter a date after today.',
  closeReason: 'Enter why the risk is closed.',
  policyTitle: 'Enter a title for the policy.',
  wording: 'Enter the wording, or add a file.',
  effectiveOn: 'Enter the date it takes effect, on or after the date it was approved.',
  approvedOn: 'Enter the date it was approved, today or earlier.',
  approvedBeforeLast:
    'The version this one replaces was approved after that date. Enter the same date or a later one.',
  decision: 'Choose a decision recorded by the group that approves this policy.',
  policyFile: 'Upload the file again. It could not be found, or another version uses it.',
  incidentTitle: 'Enter what happened in a few words.',
  incidentKind: 'Enter what kind of incident it was.',
  happenedOn: 'Enter the date it happened, today or earlier.',
  reportedOn:
    'Enter the date it was reported, on or after the date it happened and not after today.',
  incidentRisk: 'Choose a risk from the register.',
  told: 'Enter who was told, such as the regulator or your insurer.',
  toldOn: 'Enter the date they were told, today or earlier.',
  proposalTitle: 'Enter what the group is asked to decide, in a few words.',
  proposalText: 'Enter what members need to know to decide.',
  closesOn: 'Enter a day to answer by that is today or later.',
  decidedBeforeAsked:
    'The group was asked after that date. Enter the day it was asked or a later one.',
  comment: 'Enter what you want to say.',
  yourVote: 'Choose how you vote.',
  answerWarn:
    'You have declared an interest in an organisation this is about. Choose Take no part, or confirm that you still want to vote.',
  answerStop:
    "You have declared an interest in an organisation this is about. This group's rule is that you then take no part, so choose Take no part.",
  otherVotes: 'Choose only members who have not answered here, once each.',
  email: 'Enter an email address in the correct format, such as name@example.com.',
  notInFuture: 'Enter a date that is today or earlier.',
} as const;

export type GovernanceMessage = (typeof governanceMessages)[keyof typeof governanceMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: GovernanceMessage) {
  return inOurWords(message);
}

/** The detail of each problem governance's routes answer with 409. */
export const governanceRefusals = {
  nameTaken: 'Another group already has this name. Enter a different name.',
  archived: 'This group is archived, so nothing about it can change.',
  hasGroups: 'Other groups report to this one. Move or archive those first.',
  holdsAuthority:
    'A delegation rule names this group. Change or remove that rule first, then archive the group.',
  approved: "This meeting's minutes are approved, so the meeting and its decisions can't change.",
  notYetHeld: 'This meeting is still to come. Change its date before you mark it as held.',
  notHeld: 'Mark the meeting as held and enter its minutes before you approve them.',
  alreadySits:
    'This person already has an open seat on this group. End that seat first, or change it.',
  sitsThen:
    'This person already sits on this group on some of those days. End that seat first, or change it.',
  personGone:
    "This person's record was merged or erased. Search for them again and choose the current record.",
  interestWeighed:
    'A recorded vote was checked against this interest, so it stays on the register. End it instead.',
  riskClosed: 'This risk is closed. Open it again before you change it.',
  riskOpen: 'This risk is already open.',
  policyRetired: 'This policy is retired, so nothing about it can change.',
  noDraft: 'There is no draft to approve. Write one first.',
  notInForce: 'This version is not the one in force, so there is nothing to confirm.',
  incidentClosed: 'This incident is closed. Open it again before you change it.',
  incidentOpen: 'This incident is already open.',
  incidentUnfinished: 'Enter what was done about it before you close it.',
  noSeat: 'This person holds no open seat on a group. Give them one first.',
  hasAccess: 'This person already has access, or an invitation waiting.',
  accessEnded: 'This access has already ended.',
  invitation:
    'This link has expired, was sent to another address or has been used. Ask the person who invited you for a new one.',
  notTrustee: 'Your access to these pages has ended.',
  interestEnded: 'This interest has already ended.',
  noMoreComments:
    'This meeting was cancelled or its minutes are approved, so it takes no more comments.',
  proposalSettled: 'This was decided or withdrawn, so nothing about it can change.',
  proposalClosed:
    'The day to answer by has passed. Tell the person who sent it if you still want to.',
  proposalReworded:
    'What you are asked has changed since you opened this page. Reload it and read it again before you answer.',
  proposalMoved:
    'Somebody has answered, or something here has changed, since you opened this page. Reload it and look again before you record the outcome.',
  proposalAnswered:
    'Somebody has answered, so the wording stays as they read it. Change the day to answer by, or withdraw it and ask again.',
  decisionProposed:
    'The group was asked this in the portal, so its wording, votes and who it is about stay as they were. Correct the outcome or the date here. If anything else is wrong, remove this decision: the question opens again, and you can record what came of it afresh.',
  proposalConflict:
    "Somebody who voted has declared an interest in an organisation this is about, and this group's rule is that they then take no part. Ask them to change their answer to Take no part first.",
  nobodyToRemind: 'Nobody who can answer in the portal is still to answer.',
  remindedToday: 'You have reminded them today. You can remind them again tomorrow.',
} as const;
