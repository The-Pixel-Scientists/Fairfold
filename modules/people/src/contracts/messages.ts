// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people module's messages, in the words of docs/CONTENT-STYLE.md: what
// is wrong and how to fix it. None repeats a submitted value. Validation
// messages are attached with says(), which marks them as written from a
// catalogue, so messageForIssue() shows them on both sides. Refusals are the
// detail of a problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const peopleMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  title: 'Enter a job title.',
  posts: 'Enter how many posts there are, as a whole number from 1 to 500.',
  salary: 'Enter the pay as an amount, or leave it empty.',
  salaryRange: 'Enter a highest pay that is not below the lowest.',
  salaryPer: 'Choose what the pay is for: a year, a month, a day or an hour.',
  closesAt: 'Enter the day and time applications close, or leave it empty.',
  scorers: 'Enter how many people must score each candidate, from 1 to 10.',
  scoreWords: 'Give each score a meaning. There must be from 2 to 11.',
  keepMonths: 'Enter a number of months from 1 to 36.',
  keepHiredMonths: 'Enter a number of months from 1 to 84.',
  monitoringQuestions: 'Choose from the equality monitoring questions listed.',
  stageName: 'Enter a name for the stage.',
  stageKind:
    'Choose shortlisting, interview, offer, hired, not taken further or withdrawn for the stage.',
  stagesNeeded:
    'Keep at least one stage each for shortlisting, offers, people hired, people not taken further and people who withdrew.',
  list: 'Choose which list it belongs to.',
  itemName: 'Enter a name.',
  nameOnce: 'Two in this list have the same name. Choose a different name for one of them.',
  criterionName: 'Enter what you are looking for.',
  criterionUsed: 'Choose shortlisting, interview or both.',
  weight: 'Choose a weight from 1 to 5.',
  questionWords: 'Enter the question.',
  panelOnce: 'Someone is on the panel twice.',
  panelUsed: 'Choose shortlisting, interviews or both for each person on the panel.',
  status: 'Choose open, closed or cancelled.',
  outcome: 'Choose approve or do not approve.',
  person: 'Choose someone from the shared record.',
  vacancy: 'Choose a vacancy.',
  stage: 'Choose a stage.',
  message: 'Say why you are applying.',
  candidates: 'Choose from 1 to 100 candidates.',
  score: 'Choose a score for each criterion.',
  noteScore: 'Choose a score to go with this note.',
  startsAt: 'Enter when the first interview starts.',
  minutes: 'Enter a length from 5 to 480 minutes.',
  gap: 'Enter a break from 0 to 240 minutes.',
  slots: 'Enter how many interviews, from 1 to 40.',
  slotOutcome: 'Choose came or did not come.',
  startsOn: 'Enter the day they would start, or leave it empty.',
  replyBy: 'Enter the last day to reply, or leave it empty.',
  answer: 'Choose accept or decline.',
  offerStatus: 'Choose accepted, declined or withdrawn.',
  seenOn: 'Enter the day it was seen.',
  refereeName: 'Enter who to ask.',
  refereeOwnName: 'Enter their name.',
  refereeNameOnly:
    'Enter only their name. Put a space after each full stop, and leave out any slash, web address or email address.',
  refereeCapacity: 'Say how they know you, such as your manager at your last job.',
  refereesWanted: 'Choose from none to 3 referees.',
  oneAnswer: 'Answer at least one question before you send your reference.',
  consent: 'Tick the box to agree to your answers being used for equality monitoring.',
} as const;

export type PeopleMessage = (typeof peopleMessages)[keyof typeof peopleMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: PeopleMessage) {
  return inOurWords(message);
}

/** The detail of each problem the module's routes answer: 400 at a field or for `page`, 409 for the rest. */
export const peopleRefusals = {
  page: 'This page of results is no longer available. Start again from the first page.',
  notSetUp:
    'Recruitment is not set up yet. Ask someone who can change its settings to set it up first.',
  alreadySetUp: 'Recruitment is already set up. Change its settings instead.',
  stageGone: 'That stage is no longer in use. Choose another.',
  stageInUse:
    'Candidates are at a stage you have taken out or changed the meaning of. Move them to another stage first.',
  itemGone: 'Something you chose has been taken out of the settings. Choose another.',
  noPerson: 'Choose someone from the shared record.',
  noForm: 'Choose a published form that people answer when signed in, or leave it empty.',
  noMember: 'Choose a member of your team.',
  notPanel: 'Choose a member of your team who may score candidates.',
  fieldGone: 'The form has changed. Read its questions again, then choose which the panel sees.',

  advertised:
    'This job has been advertised, so how it was approved, its form and what the panel is shown are fixed.',
  scored:
    'Someone has already scored on this, so it cannot be taken out or change its meaning. Add a new one instead.',
  panelScored: 'Someone you have taken off the panel has already scored a candidate.',
  vacancyChanged:
    'This vacancy is not at that step any more. Read it again to see where it stands.',
  vacancyUsed: 'People have applied for this job, so it cannot be removed. Close it instead.',
  vacancyEnded: 'This vacancy is closed. Open it again first.',
  vacancyCancelled: 'This vacancy was cancelled, so it cannot change. Copy it to start again.',
  beingApproved:
    'This vacancy is waiting for approval. Take the request back before you change it.',
  needsApproval: 'Someone else must approve this vacancy before it is advertised.',
  needsCase: 'Say why the post is needed before you ask for approval.',
  notReady: 'Add a short summary before you advertise the job, so people know what it is.',
  noCriteria:
    'Add at least one thing to shortlist on before you advertise the job, so everyone is scored the same way.',
  closesPast: 'The closing time has passed. Change it before you advertise the job.',
  formNotOpen: 'The form this job asks for is not open. Publish it, or choose another.',
  notSettled:
    'Some candidates have no outcome yet. Record one for each, or say you want to cancel the vacancy anyway.',

  alreadyApplied: 'You have already applied for this job.',
  alreadyIn: 'This person already has an application open for that job.',
  answerFirst: 'Answer the questions for this job, then send your application.',
  sayMore: 'Say why you are applying.',
  ended: 'This application has ended, so it cannot be changed. Move them to another stage first.',
  ownRecord: 'This is about you, so someone else must do it.',
  appliedHere:
    'You have applied for this job yourself, so you cannot see its candidates. Someone else must score and choose them.',
  ownJob: 'You have applied for this job yourself, so someone else must change it.',
  cleared: 'What was held about this candidate has been deleted, as your settings ask.',
  sameStage: 'They are already at that stage.',
  reasonNeeded: 'Choose why they were not taken further.',
  noteNeeded: 'Say why you are offering them the job.',
  notScored:
    'Some candidates have not been scored by as many people as you asked for. See who is missing, or say you want to go ahead.',
  siftOver: 'Shortlisting has finished for this job, so scores can no longer change.',
  siftOpen: 'People can still apply for this job. Close it first, then finish shortlisting.',
  siftGoing: 'Shortlisting for this job has not finished.',
  noSift: 'There is nothing to shortlist: this job is not advertised or nobody has applied.',

  notOnPanel: 'Only someone on the panel for this step can score a candidate.',
  sheetSent:
    'You have sent these scores, so they are fixed. Ask whoever runs the vacancy to return them.',
  sheetNotSent: 'These scores have not been sent.',
  scoreAll: 'Score every criterion before you send your scores.',
  scoreRange: 'Choose a score from the list.',
  notAtStep: 'This candidate is not at that step.',

  slotTaken: 'Someone else has just taken that time. Choose another.',
  slotPast: 'That time has passed.',
  slotBooked: 'Someone has this time. Take them off it before you change or remove it.',
  slotNotBooked: 'Nobody has this time.',
  slotStarted: 'This interview has not started yet, so who came cannot be recorded.',
  notInterview: 'Only a candidate at the interview stage can have a time.',
  alreadyBooked: 'This candidate already has a time at this stage.',
  interviewStage: 'Choose an interview stage.',

  offerOpen: 'This candidate already has an offer open.',
  offerDone: 'This offer has been answered or withdrawn.',
  offerLate: 'The last day to reply to this offer has passed. Contact the organisation.',
  offerStage: 'Your settings have no stage for offers. Add one first.',
  pastDay: 'Enter a day that is not in the past.',
  futureDay: 'Enter a day that is not in the future.',
  referenceQuestions:
    'Add the questions you ask a referee in Recruitment’s settings first, then ask for a reference.',
  refereeTwice: 'This address has already been asked about this candidate.',
  refereesEnough: 'You have named as many referees as this job asks for.',
  refereeAsked: 'We have already asked them, so they cannot be taken out now.',
  refereeSelf: 'Give the email address of someone else, not your own.',
  refereeNamed: 'You have already named someone with this email address.',
  referencesFull: 'You have asked for as many references as one candidate can have.',
  referenceAnswered: 'They have already answered. Read the reference again to see what they said.',
  referenceAsks:
    'They have been sent as many links as one person can be. Contact them another way.',
  referenceChanged: 'Answer each question the page shows. Open the link in your email again.',

  documentsClosed: 'Files for this application can no longer be changed.',
  documentKind: 'Choose one of the files this job asks for.',
  documentsFull: 'You have added as many files as you can to this application.',

  noMonitoring: 'This organisation asks no equality monitoring questions.',
  monitoringAnswered:
    'You have already answered. Remove your answers first if you want to change them.',
  monitoringClosed:
    'Equality monitoring for this job has closed. You can still remove your answers.',
  privacyNotice: 'Refresh the page to read the latest privacy notice, then answer again.',
  questionsChanged:
    'The questions have changed since you opened them. Refresh the page and answer again.',
} as const;

export type PeopleRefusal = keyof typeof peopleRefusals;

/** The warning before shortlisting is finished, with how many it is about. */
export const shortOfScores = (short: number, still: number): string =>
  `${String(short)} of the ${String(still)} still at shortlisting ${
    short === 1 ? 'has' : 'have'
  } fewer scores than the job asks for. See who is missing, or say you want to go ahead.`;
