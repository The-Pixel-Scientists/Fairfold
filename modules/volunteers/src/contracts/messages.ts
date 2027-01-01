// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers module's messages, in the words of docs/CONTENT-STYLE.md:
// what is wrong and how to fix it. None repeats a submitted value.
// Validation messages are attached with says(), which marks them as written
// from a catalogue, so messageForIssue() shows them on both sides. Refusals
// are the detail of a problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const volunteersMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  roleTitle: 'Enter a title for the role.',
  places: 'Enter the number of places as a whole number from 1, or leave it empty.',
  shiftPlaces: 'Enter the number of places as a whole number from 1 to 1,000.',
  closesOn: 'Enter the last day people can apply, or leave it empty.',
  roleStatus: 'Choose draft, open or closed.',
  stageName: 'Enter a name for the stage.',
  stageKind: 'Choose applying, active, paused or ended.',
  gate: 'Choose what happens when something the role asks for is missing.',
  requirementName: 'Enter a name for what you ask for.',
  requirementKind: 'Choose a check, training, a reference or an agreement.',
  quantity: 'Enter how many are needed, from 1 to 5.',
  validMonths: 'Enter how many months it stays good for, from 1 to 240, or leave it empty.',
  level: 'Enter a name for the level.',
  list: 'Choose expense kinds, reasons for leaving or thank-yous.',
  itemName: 'Enter a name.',
  rate: 'Enter the rate and what it is for, such as a mile, or leave both empty.',
  amount: 'Enter an amount above zero.',
  person: 'Choose someone from the shared record.',
  role: 'Choose a role.',
  stage: 'Choose a stage.',
  requirement: 'Choose what it is for.',
  evidenceStatus: 'Choose asked for, seen or not accepted.',
  seenOn: 'Enter the day it was seen or done.',
  expiresOn: 'Enter a day after the day it was seen, or leave it empty.',
  startsAt: 'Enter when the shift starts.',
  endsAt: 'Enter an end after the start and within 72 hours of it.',
  repeats: 'Enter how many weeks to repeat for, from 1 to 52.',
  hoursToConfirm: 'Choose the hours to confirm or send back.',
  minutes: 'Enter a time from 1 minute to 24 hours.',
  workedOn: 'Enter the day.',
  spentOn: 'Enter the day the money was spent.',
  expenseKind: 'Choose what the money was for.',
  expenseItems: 'Add at least one thing you spent money on.',
  miles: 'Enter how many as a whole number from 1.',
  paidOn: 'Enter the day it was paid.',
  returnNote: 'Say what needs changing.',
  thanksKind: 'Choose how you are thanking them.',
  givenOn: 'Enter the day.',
  leftOn: 'Enter the day they stopped volunteering.',
  noticeHours: 'Enter a number of hours from 0 to 336.',
  remindDays: 'Enter a number of days from 1 to 180.',
  keepYears: 'Enter a number of years from 1 to 50, or leave it empty to keep them.',
  bookingStatus: 'Choose booked, cancelled, came or did not come.',
  range: 'Choose a last day on or after the first.',
  oneActive: 'Keep at least one stage for people applying, one for active and one for ended.',
  importRows: 'Bring in from 1 to 500 rows at a time.',
  personName: 'Enter a first and a last name.',
  personEmail: 'Enter an email address, such as name@example.org, or leave it empty.',
  nameOnce: 'Two in this list have the same name. Choose a different name for one of them.',
} as const;

export type VolunteersMessage = (typeof volunteersMessages)[keyof typeof volunteersMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: VolunteersMessage) {
  return inOurWords(message);
}

/** The detail of each problem the module's routes answer: 400 for `page`, 409 for the rest. */
export const volunteersRefusals = {
  page: 'This page of results is no longer available. Start again from the first page.',
  notSetUp:
    'Volunteering is not set up yet. Ask someone who can change its settings to set it up first.',
  alreadySetUp: 'Volunteering is already set up. Change its settings instead.',
  stageGone: 'That stage is no longer in use. Choose another.',
  stageInUse:
    'People are at a stage you have taken out or changed the meaning of. Move them to another stage first.',
  itemGone: 'Something you chose has been taken out of the settings. Choose another.',
  noPerson: 'Choose someone from the shared record.',
  newPeople: 'You cannot add people to the shared record. Leave them out, or ask someone who can.',
  noForm: 'Choose a published form that people answer when signed in, or leave it empty.',
  noLead: 'Choose a member of your team to look after the role, or leave it empty.',
  roleNotReady: 'Add a short summary before you open the role, so people know what it is.',
  roleUsed: 'People have volunteered in this role, so it cannot be removed. Close it instead.',
  roleClosed: 'This role is not open to new volunteers.',
  formNotOpen: 'The form this role asks for is not open. Publish it, or choose another.',
  answerFirst: 'Answer the questions for this role, then send your application.',
  alreadyIn: 'This person already volunteers in that role or has asked to.',
  alreadyApplied: 'You have already applied for this role or volunteer in it.',
  ended: 'This has ended, so it cannot be changed. Add them to the role again instead.',
  sameStage: 'They are already at that stage.',
  missing:
    'Something this role asks for is missing or has lapsed. Look at what is missing, then say you want to go ahead.',
  blocked:
    'Something this role asks for is missing or has lapsed, and your settings stop people moving to this stage without it.',
  left: 'This person has left. Record that they are back first.',
  notLeft: 'This person has not left.',
  levelGone: 'Choose a level from the list for this check.',
  evidenceDates: 'Enter the day it was seen. A lapse date must be later than that.',
  futureDay: 'Enter a day that is not in the future.',
  addressHeld:
    'Somebody else has the email address in this row. Leave the row out, or take the address out of the file and check it again.',
  shiftCancelled: 'This shift has been cancelled.',
  shiftStarted: 'This shift has already started.',
  shiftNotStarted: 'This shift has not started yet, so who came cannot be recorded.',
  shiftFull: 'Every place on this shift is taken.',
  tooFewPlaces: 'More people than that already have a place on this shift.',
  clash:
    'This overlaps another shift they have a place on. Check the times, then say you want to go ahead.',
  yourClash:
    'This overlaps another shift you have a place on. Check the times, then say you want to go ahead.',
  notInRole: 'Only someone active in the role can take a place on its shifts.',
  noticeOver:
    'It is too close to the shift to give up your place here. Contact the organisation instead.',
  notBooked: 'There is no place to change on this shift.',
  notHere: 'The organisation fills the places on this shift itself. Contact them to ask for one.',
  amountNeeded: 'Enter what each thing cost.',
  hoursSettled: 'These hours have been confirmed, so they cannot be changed.',
  beforeStart: 'This is before the day they started in this role. Enter a later day.',
  beforeYourStart: 'This is before the day you started in this role. Enter a later day.',
  dayFull:
    'That comes to more than 24 hours on one day, with the hours already there. Check the day and the time.',
  dayTooLong:
    'Some of these would give one person more than 24 hours on one day. Choose fewer, or send them back.',
  hoursOwn: 'Someone else must confirm hours you gave yourself.',
  hoursLead:
    'Somebody else looks after a role you chose hours from, and confirms them. Choose only the hours you can confirm.',
  claimAsked: 'This claim is waiting for approval or is finished, so it cannot be changed.',
  claimNotStarted:
    'Expenses can be claimed once somebody has started in a role, and this person has not started in one yet.',
  claimNotReady: 'This claim is not at that step any more. Read it again to see where it stands.',
  receiptsFull: 'A claim holds up to 20 receipts. Remove one first.',
  ownMove:
    'This is about you, so someone else must do it. An administrator can change that in Settings.',
  ownMovesAdmin:
    'Only an administrator can say whether staff may move their own applications on. Leave that as it was.',
  evidenceOwn: 'Someone else must record a check or training of your own.',
  claimOwn: 'Someone else must check and approve a claim of your own.',
  noExpenses: 'This organisation does not take expense claims here.',
  rateNeeds: 'Say how many for each thing claimed at a rate.',
} as const;

export type VolunteersRefusal = keyof typeof volunteersRefusals;
