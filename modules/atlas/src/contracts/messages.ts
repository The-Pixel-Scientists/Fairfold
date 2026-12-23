// SPDX-License-Identifier: AGPL-3.0-or-later
//
// atlas's messages, in the words of docs/CONTENT-STYLE.md: what is wrong and
// how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { catalogueParams } from '@pixel-scientists/domain/platform';

export const atlasMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  place: 'Choose a place from the list.',
  status: 'Choose one from the list.',
  years: 'Choose a last year that is not before the first.',
  yearsShown: 'Enter a whole number of years from 1 to 20.',
  few: 'Enter a whole number from 0 to 1,000.',
  edge: 'Enter an amount above 0.',
  edges: 'Put the amounts in order, lowest first, with no two the same.',
  themeName: 'Enter a name for this theme.',
  themeWords: 'Enter at least one word or phrase that marks this theme.',
  themeWord: 'Keep each word or phrase to 60 characters, with a letter or number in it.',
  themeTaken: 'There is already a theme with this name.',
  stageName: 'Enter a name for this stage.',
  stageTaken: 'There is already a stage with this name.',
  stageInUse:
    'Whether this stage finishes a gap cannot change while gaps are at it. Move them first.',
  stageLast: 'Keep at least one stage for open gaps and one for closed ones.',
  gapTitle: 'Enter a title for this gap.',
  gapAbout: 'Choose a place, a theme or both.',
  gapStage: 'Choose a stage.',
  gapTheme: 'Choose a theme from the list.',
  gapOwner: 'Choose somebody from the list.',
  note: 'Enter a note.',
  viewName: 'Enter a name for this view.',
  viewTaken: 'You already have a view with this name.',
  viewsFull: 'You have 50 saved views. Remove one first.',
  funder: 'Choose a funder from the list.',
} as const;

export type AtlasMessage = (typeof atlasMessages)[keyof typeof atlasMessages];

/** Attaches a catalogue message to a check, so both sides show it. */
export const says = (message: AtlasMessage) => ({ error: message, params: catalogueParams });
