// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a conversation's routes refuse, in the words of docs/CONTENT-STYLE.md.

export const conversationMessages = {
  personGone:
    'That person no longer works on this application. Reload the page and choose somebody else.',
  decided: 'An email held here was added or set aside by somebody else. Reload the page.',
  cannotAdd:
    'This email cannot be added, because the person it was sent to no longer has a record here.',
} as const;

export type ConversationMessage = (typeof conversationMessages)[keyof typeof conversationMessages];
