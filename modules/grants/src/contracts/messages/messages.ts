// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a conversation's routes refuse, in the words of docs/CONTENT-STYLE.md.

export const conversationMessages = {
  personGone:
    'That person no longer works on this application. Reload the page and choose somebody else.',
  decided: 'An email held here was added or set aside by somebody else. Reload the page.',
  fromTeam:
    'Somebody on your team sent this email, so it cannot be added as a message from the applicant. File it with the emails on this page instead.',
  notInIt:
    'This conversation is with somebody else. Add the email to a conversation its writer is in.',
  alreadyHere: 'This email is already in the conversation.',
  alreadyElsewhere: 'This email is already in another conversation here. Open that one instead.',
  cannotAdd:
    'This email cannot be added, because the person it was sent to no longer has a record here.',
} as const;

export type ConversationMessage = (typeof conversationMessages)[keyof typeof conversationMessages];
