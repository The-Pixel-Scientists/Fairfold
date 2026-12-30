// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An email a member of the team dropped into Fairfold (ADR 0110): the file
// read, and who and what in the records it seems to be about. It runs in the
// member's own request, as app_api. Nothing here decides who sent it: a file
// says whatever whoever made it wrote, so what is kept says it was dropped,
// and by whom.

import type { Transaction } from '@pixel-scientists/db';

import type { RequestFiles } from '../../platform/files/index.ts';
import { ApiError } from '../../problems.ts';
import { plainLine, storeAttachments, type ListedAttachment } from './attachments.ts';
import { readEmailFile } from './email-file.ts';
import {
  addressesIn,
  grantsNamed,
  loggedColumns,
  matchingDb,
  organisationsOf,
  peopleWith,
  teamOf,
  type GrantMatch,
  type PersonInEmail,
} from './matching.ts';
import { newWords, NO_WORDS, ONLY_FILES, replyText, wholeText } from './reply-text.ts';
import { UnreadableMessage, type Mailbox, type ParsedMessage } from './mime.ts';

const NOT_AN_EMAIL =
  'This file could not be read as an email. Drop an email saved as an .eml or .msg file.';
const NO_SENDER =
  'This email does not say who sent it, so it may be a draft. Drop one that was sent or received.';

type Sent = ParsedMessage & { readonly from: Mailbox };

/** The email in the file, or a refusal that says what to do. */
export function openDropped(bytes: Uint8Array): Sent {
  let parsed: ParsedMessage;
  try {
    parsed = readEmailFile(bytes);
  } catch (error) {
    if (error instanceof UnreadableMessage) {
      throw new ApiError(400, NOT_AN_EMAIL, { reason: 'unreadable_email' });
    }
    throw error;
  }
  const { from } = parsed;
  if (from === null || plainLine(from.address, 320) === '')
    throw new ApiError(400, NO_SENDER, { reason: 'unreadable_email' });
  return { ...parsed, from };
}

/** What came attached, by the names the records would keep. */
export const attachedTo = (email: ParsedMessage) =>
  email.attachments.map(({ name, bytes }, index) => ({
    name: plainLine(name, 255) || `attachment-${String(index + 1)}`,
    bytes: bytes.length,
  }));

/** The email as crm files it, with the people, organisations and grants it seems to be about. */
export async function readForRecords(
  tx: Transaction<unknown>,
  files: Pick<RequestFiles, 'store'>,
  bytes: Uint8Array,
  /** The domain logging addresses are on, which are nobody's own. */
  domain: string | undefined,
): Promise<{
  readonly columns: ReturnType<typeof loggedColumns>;
  readonly dated: boolean;
  readonly sentByTeam: boolean;
  readonly files: ReturnType<typeof attachedTo>;
  readonly people: PersonInEmail[];
  readonly organisations: string[];
  readonly about: string[];
  readonly grants: Map<string, GrantMatch>;
  readonly notInRecords: string[];
  readonly store: () => Promise<ListedAttachment[]>;
}> {
  const email = openDropped(bytes);
  const db = matchingDb(tx);
  const team = await teamOf(db);
  const roles = addressesIn(email, {
    outside: ({ address }) =>
      address.includes('@') &&
      !team.addresses.has(address) &&
      (domain === undefined || !address.endsWith(`@${domain}`)),
  });
  const people = await peopleWith(db, roles, team);
  const organisations = await organisationsOf(
    db,
    people.map(({ id }) => id),
  );
  const sentByTeam = email.fromInside === true || team.addresses.has(email.from.address);
  // Whoever wrote it, or whom the team wrote to. Somebody copied in, or named in an email quoted
  // under it, is in it and it is not about them.
  const others = people.filter(({ role }) => role === (sentByTeam ? 'to' : 'from'));
  const main = others.length === 1 ? others.map(({ id }) => id) : [];
  const about = [...main, ...(await organisationsOf(db, main))];
  const known = new Set(people.map(({ address }) => address));
  return {
    columns: loggedColumns(email, email.from, new Date()),
    dated: email.date !== null,
    sentByTeam,
    files: attachedTo(email),
    people,
    organisations,
    about,
    grants: await grantsNamed(db, email, about),
    notInRecords: [...roles.keys()].filter((address) => !known.has(address)).slice(0, 50),
    store: () => storeAttachments(files, email, bytes.length),
  };
}

/** The email as a conversation keeps it: what its writer wrote, less any earlier email under it. */
export async function readForConversation(
  tx: Transaction<unknown>,
  files: Pick<RequestFiles, 'store'>,
  bytes: Uint8Array,
) {
  const email = openDropped(bytes);
  const { from } = email;
  const team = await teamOf(matchingDb(tx));
  const all = wholeText(email.text) ?? (email.attachments.length === 0 ? NO_WORDS : ONLY_FILES);
  // Above Fairfold's own marker where it answers one of ours, or above whatever else it quotes.
  const answer = replyText(email.text);
  const body = (answer === all ? null : answer) ?? newWords(email.text) ?? all;
  const columns = loggedColumns(email, from, new Date());
  const people = await peopleWith(
    matchingDb(tx),
    addressesIn(email, {
      outside: ({ address }) => address.includes('@') && !team.addresses.has(address),
    }),
    team,
  );
  return {
    headerMessageId: columns.message_id,
    subject: columns.subject,
    sentAt: email.date,
    fromName: columns.from_name,
    fromAddress: columns.from_address,
    fromTeam: email.fromInside === true || team.addresses.has(from.address),
    body,
    whole: body === all ? null : all,
    files: attachedTo(email),
    people,
    store: () => storeAttachments(files, email, bytes.length),
  };
}
