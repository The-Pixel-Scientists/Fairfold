// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's messages, in the words of docs/CONTENT-STYLE.md: what is
// wrong and how to fix it. None repeats a submitted value. Validation
// messages are attached with says(), which marks them as written from a
// catalogue, so messageForIssue() shows them on both sides. Refusals are the
// detail of a problem the server answers, and the phone shows them beside
// the work it kept.

import { catalogueParams } from '@pixel-scientists/domain/platform';

export const fieldMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  deviceName: 'Enter a name for this phone, such as Work phone.',
  addition: 'Enter some text, or remove this line.',
  holdDays: 'Enter a whole number of days from 1 to 14.',
  lockMinutes: 'Enter a whole number of minutes from 1 to 30.',
  passcodeTries: 'Enter a whole number of tries from 5 to 10.',
  listedOnce: 'List each item once.',
  answer: 'Choose an answer for each question.',
} as const;

export type FieldMessage = (typeof fieldMessages)[keyof typeof fieldMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: FieldMessage) {
  return { error: message, params: catalogueParams };
}

/** The detail of each problem the Field App's routes answer with 400 or 409. */
export const fieldRefusals = {
  phoneStopped: 'This phone was stopped, so it can take nothing out and send nothing back.',
  kindOff: 'Your organisation has switched this off in the Field App settings.',
  toolOff: 'The tool this belongs to is switched off, or you may no longer use it.',
  cannotGo: "This can't be taken out now. Open it in the console to see why.",
  closed: 'This was already removed from the phone, so it takes nothing more.',
  sentBefore:
    'An earlier version of this was already received. Take the record out again to add the rest.',
  unknownAnswer:
    'The questions have changed since this was taken out. Copy your notes, then take it out again.',
  tooManyPhotos: 'This record has no room for that many photos. Remove some and send again.',
  notReady: 'A photo has not finished its virus check. Send again in a moment.',
  movedOn: 'Someone changed this again while you were choosing. Check the new answers.',
  settled: 'Someone has already settled this.',
  chooseAll: 'Choose an answer for each question that clashes.',
  gone: 'The record this belongs to is no longer there.',
  stoppedAlready: 'This phone is already stopped.',
} as const;
