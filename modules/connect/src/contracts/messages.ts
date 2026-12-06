// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { catalogueParams } from '@pixel-scientists/domain/platform';

export const connectMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  listedOnce: 'List each item once.',
  clientName: 'Enter a name for the API client.',
  permissions: 'Choose from 1 to 20 things the client may read.',
  permission: 'Choose only from the list of what an API client may read.',
  ceiling: 'Choose whether the client may read personal data.',
  url: 'Enter a web address that starts with https:// and has no user name, password or fragment.',
  eventTypes: 'Choose from 1 to 50 events.',
  eventType: 'Choose only events from the list.',
  client: 'Choose an API client from the list.',
} as const;

export type ConnectMessage = (typeof connectMessages)[keyof typeof connectMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: ConnectMessage) {
  return { error: message, params: catalogueParams };
}

/** The detail of each problem connect's routes answer: 400 for `page`, 409 for the rest. */
export const connectRefusals = {
  page: 'This page of deliveries is no longer available. Start again from the first page.',
  nameTaken: 'Another API client already has this name. Enter a different name.',
  tooManyClients: 'You have 50 API clients. Revoke one you no longer use, then try again.',
  tooManySecrets:
    'This client already has 2 secrets in use. Revoke the older one, then make a new one.',
  tooManyWebhooks: 'This client already has 20 webhooks. Remove one, then try again.',
  revoked: 'This API client is revoked. Make a new client instead.',
  eventNotAllowed:
    'This client may not read one of these events. Give the client that permission first, or leave the event out.',
  urlTaken: 'This client already sends to this address. Change that webhook instead.',
  removed: 'This webhook has been removed. Make a new one instead.',
  notSetUp:
    'Webhooks are not set up on this server. Ask whoever runs it to set the connect secret.',
  eventGone:
    'This event is more than 90 days old, so it can no longer be sent. The receiver can read the record through the API.',
  noSecret: 'Make a signing secret for this webhook first, so the receiver can check what it gets.',
} as const;
