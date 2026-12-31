// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership module's messages, in the words of docs/CONTENT-STYLE.md:
// what is wrong and how to fix it. None repeats a submitted value.
// Validation messages are attached with says(), which marks them as written
// from a catalogue, so messageForIssue() shows them on both sides. Refusals
// are the detail of a problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const membershipMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  // Settings.
  yearKind: 'Choose whether members renew on their own date or all on one.',
  month: 'Choose a month.',
  payDays: 'Enter a number of days from 0 to 180.',
  renewDays: 'Enter a number of days from 0 to 180.',
  graceDays: 'Enter a number of days from 0 to 365.',
  keepYears: 'Enter a number of years from 1 to 50, or leave it empty to keep it.',
  reminders: 'Enter up to 5 different numbers of days.',
  remindBefore: 'Enter each number of days from 0 to 180.',
  remindAfter: 'Enter each number of days from 1 to 365.',
  numberPrefix: 'Use up to 10 letters, numbers, dashes and slashes.',
  nextNumber: 'Enter a whole number from 1 to 99,999,999.',
  directory: 'Choose who can look through the directory.',
  gradeName: 'Enter a name for the grade.',
  gradeWho: 'Choose whether people, organisations or both can join this grade.',
  gradesNeeded: 'Keep from 1 to 30 grades.',
  months: 'Enter a number of months from 1 to 60, or leave it empty for life.',
  amount: 'Enter a number above 0, with up to 2 decimal places.',
  list: 'Choose which list it belongs to.',
  itemName: 'Enter a name.',
  nameOnce: 'Two in this list have the same name. Choose a different name for one of them.',
  // Members.
  party: 'Choose a person or an organisation.',
  number: 'Use up to 30 letters, numbers, dashes and slashes.',
  joinedOn: 'Enter the day they joined.',
  startsOn: 'Enter the day their current term started, on or after the day they joined.',
  endsOn:
    'Enter the last day of their current term, on or after its first day, or leave it empty for life.',
  leftOn: 'Enter the day they left.',
  members: 'Choose from 1 to 100 members.',
  outcome: 'Choose accept or do not accept.',
  search: 'Enter at least 2 letters of the name.',
  importRows: 'Bring in from 1 to 500 members at a time.',
  personName: 'Enter a first name and a last name.',
  personEmail: 'Enter an email address, such as name@example.org.',
  // Money.
  money: 'Enter an amount above nought.',
  chargeWords: 'Say what it is for.',
  dueOn: 'Enter the day it is due.',
  paidOn: 'Enter the day it was paid.',
  charges: 'Choose from 1 to 100 amounts.',
  statementRows: 'Match from 1 to 1,000 payments at a time.',
  statementPayments: 'Record from 1 to 200 payments at a time.',
  // Events.
  eventTitle: 'Enter a title for the event.',
  eventKind: 'Choose what kind of event it is.',
  eventStarts: 'Enter the day the event starts.',
  eventEnds: 'Enter a last day that is not before the first, or leave it empty.',
  eventEndsTime:
    'Enter an end time that is after the start time. If the event runs past midnight, enter its last day as well.',
  eventStartsTime: 'Enter the time the event starts as well, or leave the end time empty.',
  time: 'Enter a time such as 09:30, or leave it empty.',
  capacity: 'Enter a whole number of places from 1 to 5,000, or leave it empty for no limit.',
  closesOn: 'Enter a last day to book that is not after the event, or leave it empty.',
  priceOnce: 'Give each grade one price.',
  bookings: 'Choose at least one person.',
  attendance: 'Choose came, spoke or did not come.',
  // Development.
  goal: 'Say what the goal is.',
  goalDue: 'Enter the day you mean to have done it, or leave it empty.',
  goalDone: 'Enter the day you did it, or leave it empty.',
  doneOn: 'Enter the day you did it.',
  activityTitle: 'Say what you did.',
  reviewYear: 'Choose a year.',
  reviewTitle: 'Enter a name for the review.',
  reviewSize: 'Enter how many members to pick, from 1 to 1,000.',
  skipYears: 'Enter a number of years from 0 to 10.',
  replyBy: 'Enter the day members should reply by.',
  reviewOutcome: 'Choose met, not met, send back or excused.',
  // The directory.
  link: 'Enter a web address that starts with https://, or leave it empty.',
  interests: 'Choose up to 20.',
} as const;

export type MembershipMessage = (typeof membershipMessages)[keyof typeof membershipMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: MembershipMessage) {
  return inOurWords(message);
}

/** The detail of each problem the module's routes answer: 400 at a field or for `page`, 409 for the rest. */
export const membershipRefusals = {
  page: 'This page of results is no longer available. Start again from the first page.',
  notSetUp:
    'Membership is not set up yet. Ask someone who can change its settings to set it up first.',
  alreadySetUp: 'Membership is already set up. Change its settings instead.',
  itemGone: 'Something you chose has been taken out of the settings. Choose another.',
  gradeGone: 'That grade is no longer in use. Choose another.',
  gradeInUse: 'Members still hold a grade you have taken out. Move them to another grade first.',
  gradeWho: 'That grade is not for a member of this kind. Choose another.',
  noForm: 'Choose a published form that people answer when signed in, or leave it empty.',

  noPerson: 'Choose someone from the shared record.',
  noOrganisation: 'Choose an organisation from the shared record.',
  noContact: 'Choose people the shared record says are contacts of this organisation.',
  alreadyMember: 'They are a member already.',
  alreadyApplied: 'They have an application waiting for an answer already.',
  numberTaken: 'Another member has that number.',
  newPeople:
    'You cannot add people to the shared record. Leave out the ones it does not have, or ask someone who can.',
  addressHeld:
    'Somebody else has the email address in this row. Leave the row out, or take the address out of the file and check it again.',
  sameGrade: 'They hold that grade already.',
  notMember: 'They are not a member now.',
  noCertificate:
    'There is a certificate only while membership is running, and only if the organisation gives one.',
  certificateLetters:
    'The certificate cannot be made, because its typeface does not have all the letters in this name.',
  leftEarly: 'Enter a day that is not before they joined or came back, and not in the future.',
  termLong: 'Their term ends too far ahead. Check the last day.',
  decided: 'This application has been answered already. Read it again to see where it stands.',
  askFirst: 'Ask a colleague to approve this application. Your organisation has two people agree.',
  noApproval:
    'Your organisation does not have a second person approve applications. Decide it here.',
  asked: 'A colleague has been asked to approve this application already.',
  ownApplication: 'This is about you, so someone else must decide it.',
  ownRecord: 'This is about you, so someone else must do it.',

  settled: 'This is settled already. Read it again to see where it stands.',
  paidPart: 'Part of this has been paid. Refund it or put the payment right first.',
  tooMuch: 'That is more than is still to pay.',
  owedChanged:
    'What this member owes has changed since the statement was checked, so this payment may be recorded already. Choose the file again.',
  tooLittle: 'That is less than has been paid already.',
  refundTooMuch: 'That is more than has been paid.',
  refundedSince: 'Some of this has been refunded since. Take back the refund first.',
  paidAhead: 'Enter a day that is not in the future.',
  correctedAlready: 'That payment has been taken back already.',

  eventCancelled: 'This event is cancelled.',
  eventOver: 'This event is over.',
  eventNotOver: 'This event has not started yet.',
  eventUsed: 'More people have places than that. Enter a higher number.',
  notOpen: 'Booking is not open for this event.',
  full: 'There are no places left.',
  booked: 'They have a place already.',
  notStanding: 'Only members whose membership is up to date can book.',
  chooseWho: 'Choose who is coming.',
  placePaid: 'This place has been paid for. Refund it before you cancel the place.',
  tooLate: 'You cannot give up this place on your own now. Ask the organisation.',

  noDevelopment: 'Your organisation does not record professional development here.',
  yearClosed: 'That year cannot be changed any more.',
  outsideYear: 'Enter a day in the last three development years, and not in the future.',
  goalGone: "That goal is in another year's plan. Choose one from the year you did this in.",
  noPool: 'Nobody fits those choices. Change the grades or the year.',
  replyPast: 'Enter a day that has not gone.',
  reviewClosed: 'This review is closed.',
  reviewOpen: 'Decide every member in the review, or excuse them, before you close it.',
  notSent: 'They have not sent their record yet. You can excuse them.',
  sent: 'You have sent this already.',
  loggedAlready: 'You have added this event to your record already.',
  evidenceFull: 'An activity holds up to 5 files. Remove one first.',
  underReview: 'This year is being reviewed. You can change it if the organisation sends it back.',

  answerFirst: "Answer this grade's questions first.",
  formNotOpen: "This grade's questions are not open now. Ask the organisation about joining.",
  gradeNotOpen: 'That grade is not open to apply for.',
  notYours: 'The shared record does not say you are a contact of that organisation.',
  nothingToRenew: 'There is nothing to renew yet.',
  noDirectory: 'Your organisation does not have a directory.',
  directoryMembers: 'The directory is for members whose membership is up to date.',
} as const;

export type MembershipRefusal = keyof typeof membershipRefusals;
