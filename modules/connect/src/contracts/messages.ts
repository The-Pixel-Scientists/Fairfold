// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const connectMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  listedOnce: 'List each item once.',
  clientName: 'Enter a name for the API client.',
  permissions: 'Choose from 1 to 20 things the client may do.',
  permission: 'Choose only from the list of what an API client may do.',
  readsWithChanges:
    'A change answers with the record as it then reads. Let the client read each kind of record it may change.',
  ceiling: 'Choose whether the client may use personal data.',
  changesNeedPersonalData:
    'What you chose to change carries personal data. Let the client use it, or take that choice away.',
  requestsPerMinute: 'Enter a whole number of requests a minute, from 1 to 300.',
  callsPerHour: 'Enter a whole number of tool calls an hour, from 1 to 2,000.',
  url: 'Enter a web address that starts with https:// and has no user name, password or fragment.',
  urlPublic:
    'Enter an address on the public internet. Fairfold cannot send to a private network or to this server.',
  eventTypes: 'Choose from 1 to 50 events.',
  eventType: 'Choose only events from the list.',
  client: 'Choose an API client from the list.',
  agentClientName: 'Enter a name for the agent.',
  redirectUris: 'Enter from 1 to 5 return addresses.',
  redirectUri:
    'Enter a return address that starts with https://, or http://localhost or http://127.0.0.1 for an agent on your own computer, with no user name, password or fragment.',
  agentTools: 'Choose from 1 to 50 tools.',
  proposalDecision: 'Choose whether to make the change or decline it.',
  proposalNote: 'Enter a note of up to 1,000 characters.',
  proposalDays: 'Enter a whole number of days, from 1 to 90.',
  keepProposalsDays: 'Enter a whole number of days, from 30 to 2,555.',
} as const;

export type ConnectMessage = (typeof connectMessages)[keyof typeof connectMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: ConnectMessage) {
  return inOurWords(message);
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
  changesNothing: 'This API client only reads, so there is nothing to approve.',
  eventNotAllowed:
    'This client may not read one of these events. Give the client that permission first, or leave the event out.',
  urlTaken: 'This client already sends to this address. Change that webhook instead.',
  removed: 'This webhook has been removed. Make a new one instead.',
  notSetUp:
    'Webhooks are not set up on this server. Ask whoever runs it to set the connect secret.',
  eventGone:
    'This event is more than 90 days old, so it can no longer be sent. The receiver can read the record through the API.',
  noSecret: 'Make a signing secret for this webhook first, so the receiver can check what it gets.',
  agentNameTaken: 'Another agent already has this name. Enter a different name.',
  draftSettled: 'This draft has already been used or discarded.',
  agentRemoved:
    'This agent has been removed, so its limit cannot change. Register it again instead.',
  tooManyAgentClients:
    'You have 20 agents registered. Remove one you no longer use, then try again.',
  agentClientRemoved: 'This agent has been removed. Register it again instead.',
  agentAccessOff:
    'Agent access is switched off for your organisation. An administrator can switch it on under Integrations.',
  agentNotRegistered:
    'This agent is not registered with your organisation, or its return address is not one your administrator listed. Ask an administrator to check it under Integrations.',
  toolNotEnabled:
    'One of these tools is not switched on for your organisation. Choose only from the tools listed.',
  personalNotAllowed:
    'None of these tools may carry personal data here. Leave personal data out, or ask an administrator.',
  connectionRevoked: 'This connection has already been ended.',
  proposalNotYours:
    'The person you act for does not decide on changes agents propose, so nothing can be proposed for them. An administrator can change that.',
  proposalSettled: 'This change has already been settled, so it cannot be decided again.',
  proposalExpired: 'This change ran out of time before anyone decided, so it can only be declined.',
  proposalSecondPerson:
    'Your organisation asks for a second person here. Someone other than the member this agent acts for makes the change.',
  proposalChanged:
    'The record has changed since this was proposed, so the change was not made. Read what it says now, then decline this or make the change yourself.',
  proposalToolOff:
    'Agents may no longer propose this change here, so it can only be declined. An administrator can switch the tool on under Integrations.',
} as const;
