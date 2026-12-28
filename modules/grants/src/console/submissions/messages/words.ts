// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the conversation screens say: who one is with, how each email went,
// and why an email or a file of one was held back.

import { LANGUAGE } from '@pixel-scientists/domain/platform';

import type {
  ConversationPerson,
  EmailedFile,
  HeldReason,
  MessageDelivery,
  StaffConversation,
  StaffConversationList,
} from '../../../contracts/index.ts';

const both = new Intl.ListFormat(LANGUAGE, { type: 'conjunction' });

const NO_NAME = 'Somebody with no name here';

export const personName = (name: string | null): string => name ?? NO_NAME;

export const namesIn = (people: readonly { readonly name: string | null }[]): string =>
  both.format(people.map(({ name }) => personName(name)));

/** What the people on a record are on: a grant once there is an award. */
export const recordWord = ({ awarded }: Pick<StaffConversationList, 'awarded'>): string =>
  awarded ? 'grant' : 'application';

/** Who a conversation is with, for its card in the list. */
export const withWords = (
  conversation: Pick<StaffConversation, 'with'>,
  list: Pick<StaffConversationList, 'awarded'>,
): string =>
  conversation.with === null
    ? `Everyone on the ${recordWord(list)}`
    : `${personName(conversation.with.name)} only`;

/** Who reads what is written in a conversation; empty when its one person has left the application. */
export const readersOf = (
  conversation: Pick<StaffConversation, 'with'>,
  people: readonly ConversationPerson[],
): readonly ConversationPerson[] =>
  conversation.with === null
    ? people
    : people.filter(({ personId }) => personId === conversation.with?.personId);

/** How a message to these people travels, and where their answers arrive. */
export function deliveryHint(
  readers: readonly ConversationPerson[],
  repliesByEmail: boolean,
): string {
  const emailed = readers.filter(({ hasEmail }) => hasEmail);
  const others = readers.filter(({ hasEmail }) => !hasEmail);
  if (emailed.length === 0) {
    return `${namesIn(readers)} will read this in the portal, as we hold no email address for them.`;
  }
  const sent = `This is emailed to ${namesIn(emailed)} and kept here.`;
  const answered = repliesByEmail
    ? 'They can answer the email or use the portal, and either way it arrives here.'
    : 'They answer in the portal, and it arrives here.';
  const rest =
    others.length === 0
      ? ''
      : ` ${namesIn(others)} will read it in the portal, as we hold no email address for them.`;
  return `${sent} ${answered}${rest}`;
}

const statuses: Readonly<Record<MessageDelivery['status'], (names: string) => string>> = {
  sent: (names) => `Emailed to ${names}.`,
  queued: (names) => `Email to ${names} is on its way.`,
  failed: (names) =>
    `The email to ${names} could not be sent. They can still read this in the portal.`,
};

/** How a message's emails went, one line for each outcome. */
export function deliveryLines(
  emailedTo: readonly MessageDelivery[],
): { status: MessageDelivery['status']; text: string }[] {
  return (['sent', 'queued', 'failed'] as const).flatMap((status) => {
    const people = emailedTo.filter((delivery) => delivery.status === status);
    return people.length === 0 ? [] : [{ status, text: statuses[status](namesIn(people)) }];
  });
}

export const heldWords: Readonly<Record<HeldReason, string>> = {
  not_vouched:
    'We could not confirm that this email came from the address it gives. Add it if you are sure who wrote it.',
  other_sender: 'It came from an address that nobody in this conversation uses.',
  automatic_reply: 'It looks like an automatic reply, such as an out of office message.',
  empty: 'It had no words and nothing attached.',
};

export const refusalWords: Readonly<Record<NonNullable<EmailedFile['refusal']>, string>> = {
  too_large: 'not kept, as it is too large',
  type_not_allowed: 'not kept, as we do not take this type of file',
  wrong_extension: 'not kept, as its name does not match what is in it',
  infected: 'not kept, as the virus check found a problem',
  not_checked: 'not kept, as it could not be checked for viruses',
  bad_file_name: 'not kept, as its name cannot be used',
  too_many: 'not kept, as the email had too many files',
};
