// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { catalogueParams } from '@pixel-scientists/domain/platform';

export const engageMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  mailingName: 'Enter a name for the mailing.',
  audience: 'Choose who the mailing goes to: everyone who agreed, a list or a segment.',
  purpose: 'Choose what people agreed to hear about.',
  deliveryState: 'Choose sent, not sent, failed or waiting.',
  storyTitle: 'Enter a title for the story.',
  givenOn: 'Enter the date consent was given.',
  consentWay: 'Choose how consent was given.',
  withdrawnOn: 'Enter the date consent was withdrawn.',
  consentEnding: 'Choose why consent ended.',
  templateName: 'Enter a name for the template.',
  sendAt: 'Enter the date and time to send it.',
} as const;

export type EngageMessage = (typeof engageMessages)[keyof typeof engageMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: EngageMessage) {
  return { error: message, params: catalogueParams };
}

/** The most people one mailing goes to. */
export const MAX_RECIPIENTS = 10_000;

/** The detail of each problem engage's routes answer: 400 for `page`, 409 for the rest. */
export const engageRefusals = {
  page: 'This page of results is no longer available. Start again from the first page.',
  notDraft:
    "This mailing has been sent or is waiting to send, so it can't be changed or removed. Make a new mailing instead.",
  incomplete:
    'Add a subject, the message, who it goes to and what they agreed to hear about, then send it.',
  audienceGone:
    'The list or segment this mailing goes to is no longer available. Choose who it goes to again.',
  tooMany: 'This mailing would go to more than 10,000 people. Choose a smaller list or segment.',
  notSetUp:
    "This server is not set up to send marketing email, so the mailing can't be sent. Ask whoever runs it to set the unsubscribe and suppression secrets.",
  notSending: "This mailing isn't waiting to send, so there is nothing to cancel.",
  noAudience:
    'Choose who the mailing goes to and what they agreed to hear about, then check who it would reach.',
  noOne: 'No one is in this audience yet, so there is no one to send the mailing to.',
  storyNotDraft:
    "This story has been published, so its words can't be changed and it can't be removed. Write a new story instead.",
  storyPublished:
    'Consent can only be added to or removed from a story before it is published. Write a new story instead.',
  noConsent: 'Record the consent of everyone in the story, then publish it.',
  consentLapsed:
    "Someone in this story has withdrawn consent or is no longer on record, so it can't be published. Remove their entry or write a new story.",
  alreadyInStory: 'This person is already recorded against this story.',
  tooManyPeople: 'A story records consent for up to 50 people.',
  noPerson: 'Choose someone from the shared record.',
  consentEnded: 'This consent has already been withdrawn.',
  consentBefore: 'Enter a date on or after the day consent was given.',
  notPublished: "This story isn't published, so there is nothing to take down.",
  templateTaken: 'Another template has this name. Choose a different name.',
  sendAtPast: 'Choose a time at least 5 minutes from now, or send it now.',
  sendAtFar: 'Choose a time within the next 90 days.',
  formNotOpen:
    'This form is not published for people to answer when signed in. Choose another form, or none.',
  noForm: "This mailing doesn't ask anyone to answer a form.",
} as const;

/** How far ahead a mailing may be set to send. */
export const MAX_SEND_AHEAD_DAYS = 90;
/** How soon a mailing sent later may start, so there is time to stop it. */
export const MIN_SEND_AHEAD_MINUTES = 5;
