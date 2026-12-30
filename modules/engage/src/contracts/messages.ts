// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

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
  eventTitle: 'Enter a title for the event.',
  eventKind: 'Choose what kind of event it is.',
  startsOn: 'Enter the day the event starts.',
  endsOn: 'Enter a last day on or after the day the event starts.',
  capacity: 'Enter the number of places as a whole number from 1, or leave it empty.',
  attendance: 'Choose invited, registered, attended, spoke or did not attend.',
  attendanceFor: 'Ask for the events of one person or one organisation.',
  templateName: 'Enter a name for the template.',
  sendAt: 'Enter the date and time to send it.',
  altText: 'Say in words what the picture shows.',
  usageRight: 'Choose why you may use this picture.',
  pageHeading: 'Enter a heading for the page.',
  awardsFrom: 'Enter a date, or leave it empty to show every award.',
  holdBack: 'Say why this award is kept off the page.',
  service: 'Choose a mailing service.',
  serviceKey:
    'Enter the API key as Mailchimp shows it: 32 letters and numbers, then a dash and a few more, such as us21.',
  serviceAudience: 'Choose an audience from the list.',
  serviceTag: 'Enter the tag these people get.',
  servicePersonState: 'Choose what became of them from the list.',
} as const;

export type EngageMessage = (typeof engageMessages)[keyof typeof engageMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: EngageMessage) {
  return inOurWords(message);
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
  notFinished: 'Only a mailing that has finished sending can try its failed emails again.',
  nothingFailed: 'No email in this mailing failed in a way that trying again could fix.',
  tooLate:
    'Failed emails can be tried again for 7 days after a mailing finishes. Make a new mailing for the people it missed.',
  retriedEnough:
    "This mailing's failed emails have been tried again three times. Check the mail server's settings, then make a new mailing for the people it missed.",
  noAudience:
    'Choose who the mailing goes to and what they agreed to hear about, then check who it would reach.',
  noOne: 'No one is in this audience yet, so there is no one to send the mailing to.',
  storyNotDraft:
    "This story has been published, so its words can't be changed and it can't be removed. Write a new story instead.",
  storyPublished:
    'Consent can only be added to or removed from a story before it is published. Write a new story instead.',
  noConsent: 'Record the consent of everyone in the story, then publish it.',
  consentShown:
    "A picture in this story shows this person, so their entry can't be removed. Take the picture away or change who it shows first.",
  consentLapsed:
    "Someone in this story has withdrawn consent or is no longer on record, so it can't be published. Remove their entry or write a new story.",
  alreadyInStory: 'This person is already recorded against this story.',
  tooManyPeople: 'A story records consent for up to 50 people.',
  noPerson: 'Choose someone from the shared record.',
  consentEnded: 'This consent has already been withdrawn.',
  consentBefore: 'Enter a date on or after the day consent was given.',
  notPublished: "This story isn't published, so there is nothing to take down.",
  eventCancelled:
    "This event has been cancelled, so who came can't be changed. Make a new event if it is rearranged.",
  eventHasPeople:
    "People are recorded against this event, so it can't be removed. Cancel it instead.",
  alreadyAtEvent: 'This person is already recorded against this event.',
  tooManyAtEvent: 'An event records up to 5,000 people.',
  noOrganisation: 'Choose an organisation from the shared record, or leave it empty.',
  noProgramme: 'Choose a programme from the list, or leave it empty.',
  notRegistrationForm: 'Choose a registration form from the list, or leave it empty.',
  noRegistrationForm: 'Link a registration form to this event first.',
  templateTaken: 'Another template has this name. Choose a different name.',
  sendAtPast: 'Choose a time at least 5 minutes from now, or send it now.',
  sendAtFar: 'Choose a time within the next 90 days.',
  formNotOpen:
    'This form is not published for people to answer when signed in. Choose another form, or none.',
  noForm: "This mailing doesn't ask anyone to answer a form.",
  notAPicture: 'Choose a photo or picture saved as JPEG or PNG.',
  pictureUnreadable: 'This picture could not be read. Save it again as a JPEG or PNG and retry.',
  pictureTooWide: 'This picture is too large to show on a page. Make it smaller and try again.',
  pictureTooHeavy: 'This picture is over 3 MB. Make it smaller and try again.',
  pictureGone: 'Upload the picture again. The one you chose is no longer available.',
  tooManyPictures: 'A story takes up to 6 pictures.',
  picturesFixed:
    "This story has been published, so its pictures can't be added or changed. You can still take one away.",
  nameWhoIsShown: 'Choose everyone who can be recognised in the picture.',
  notInStory: 'Record the consent of everyone in the picture against this story first.',
  noPictureConsent:
    'Someone you chose has not agreed to their picture being used. Record that they have, or use a picture without them.',
  pictureNotAgreed:
    "A picture shows someone who has not agreed to their picture being used, or no longer does, so the story can't be published. Change or remove the picture.",
  pageShowsNothing: 'Choose stories, awards or both, so the page has something to show.',
  pageNotSaved: 'Save the page first, then publish it.',
  alreadyHeldBack: 'This award is already kept off the page.',
  purposeNotOffered:
    'People can no longer agree to hear about this. Choose another purpose for the mailing.',
  serviceNotSetUp:
    "This server can't be linked to a mailing service yet. Ask whoever runs it to set the connection, unsubscribe and suppression secrets.",
  serviceDemo:
    'Anyone can sign in to this demo, so it takes no key to a real account. Try the practice service.',
  serviceLinked: 'A mailing service is already linked. End that link first.',
  serviceNoLink: 'No mailing service is linked. Link one first.',
  serviceNoKey: 'This mailing service takes no key.',
  serviceEnding: 'This link is ending. Wait for it to finish, then link the service again.',
  serviceNotRead: 'The account is still being read. Try again in a minute.',
  serviceAudienceGone: 'That audience is no longer there. Choose another.',
  serviceAudienceFixed:
    'This link already has its audience and purpose. To use others, end it and link the service again.',
  servicePurposeNotOffered:
    'People can no longer agree to hear about this. Choose another purpose.',
  serviceNoAudience: 'Choose an audience and a purpose first.',
  serviceStopped: 'This link has stopped. Put right what stopped it, then try again.',
  serviceShared: 'This is already being sent. Stop sending it first if it needs another tag.',
  serviceTagTaken: 'Something else is already sent with this tag. Choose a different tag.',
  serviceTooMany: 'This would send more than 50,000 people. Choose a smaller list or segment.',
  serviceTooManyShares: 'A link sends up to 20 lists and segments. Stop sending one first.',
} as const;

/** How far ahead a mailing may be set to send. */
export const MAX_SEND_AHEAD_DAYS = 90;
/** How soon a mailing sent later may start, so there is time to stop it. */
export const MIN_SEND_AHEAD_MINUTES = 5;
