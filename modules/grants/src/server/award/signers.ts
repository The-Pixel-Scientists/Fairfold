// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Telling people about an agreement's signatures (ADR 0121): those on the
// application, when a change ends the signatures already given or changes
// the conditions of an agreement they have accepted, and the member who
// offered it, once everybody has signed.

import { contactDetails, organisationNames, personIdForUser } from '@pixel-scientists/party/server';

import type { MailSender } from '../decisions/context.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { conversationAbout } from '../messages/conversations.ts';
import { sendMessage } from '../messages/send.ts';
import type { NoteContext } from '../notes/context.ts';
import { portalBase } from '../portal-link.ts';
import type { Tx } from '../programme/tables.ts';
import { signaturesOf } from './signatures.ts';
import { awardDb } from './tables.ts';

export type SignerDependencies = Pick<MessageDependencies, 'notes' | 'queueNotification'>;
type By = Pick<NoteContext, 'requestId' | 'membership' | 'audit'>;

/** Writes to everybody on the application in its conversation about the agreement. */
export async function writeAboutAgreement(
  tx: Tx,
  deps: SignerDependencies,
  context: By,
  applicationId: string,
  body: string,
): Promise<void> {
  const conversationId = await conversationAbout(tx, deps.notes, applicationId, {
    about: 'agreement',
    subject: 'Your grant agreement',
  });
  await sendMessage(tx, deps, context, {
    applicationId,
    conversationId,
    side: 'staff',
    body,
    authorId: context.membership.id,
  });
}

/** How many signatures count towards the agreement on offer now. */
async function counting(tx: Tx, applicationId: string): Promise<number> {
  const agreement = await awardDb(tx)
    .selectFrom('grants.agreement')
    .select(['id', 'state', 'offer'])
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  if (agreement?.state !== 'offered') return 0;
  return (await signaturesOf(tx, agreement)).filter(({ counts }) => counts).length;
}

/**
 * Makes a change to what an agreement covers, and tells everybody on the
 * application where it ends the signatures given to it. A second change
 * before anybody signs again tells nobody twice.
 */
export async function tellingSigners<Result>(
  tx: Tx,
  deps: SignerDependencies,
  context: By,
  applicationId: string,
  change: () => Promise<Result>,
): Promise<Result> {
  const before = await counting(tx, applicationId);
  const result = await change();
  if (before > 0 && (await counting(tx, applicationId)) === 0) {
    await writeAboutAgreement(
      tx,
      deps,
      context,
      applicationId,
      `Your grant agreement has changed since ${before === 1 ? 'one of you' : `${String(before)} of you`} signed it. Everybody who signs it needs to read it as it is now and sign it again, from Grant agreement on your application in the portal. We pay nothing until everybody has signed.`,
    );
  }
  return result;
}

/** Whether the agreement on offer still needs a signature that a new colleague could give. */
export async function signatureWanted(
  tx: Tx,
  applicationId: string,
  maySubmit: boolean,
): Promise<boolean> {
  if (!maySubmit) return false;
  const needed = await awardDb(tx)
    .selectFrom('grants.agreement')
    .select('signatures_needed')
    .where('application_id', '=', applicationId)
    .where('state', '=', 'offered')
    .executeTakeFirst();
  return (
    needed !== undefined &&
    needed.signatures_needed > 1 &&
    (await counting(tx, applicationId)) < needed.signatures_needed
  );
}

/** Emails the member who offered an agreement that everybody has signed it. Best effort. */
export async function tellWhoOffered(
  tx: Tx,
  { sender, consoleBase }: { readonly sender: MailSender; readonly consoleBase: string },
  applicationId: string,
  requestId: string,
): Promise<void> {
  const about = await awardDb(tx)
    .selectFrom('grants.agreement as g')
    .innerJoin('grants.application as a', 'a.id', 'g.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .innerJoin('app.membership as m', 'm.id', 'g.offered_by')
    .select([
      'a.organisation_id',
      'p.title as programme',
      'r.title as round',
      'm.user_id',
      'm.status',
    ])
    .where('g.application_id', '=', applicationId)
    .executeTakeFirst();
  if (about?.status !== 'active' || about.user_id === null) return;
  const personId = await personIdForUser(tx, about.user_id);
  const contact = personId === null ? null : await contactDetails(tx, personId);
  if (contact === null) return;
  const { organisation_id: organisationId } = about;
  const grantee =
    organisationId === null
      ? undefined
      : (await organisationNames(tx, [organisationId])).get(organisationId);
  await sender.send({
    to: contact.email,
    subject: `${grantee ?? 'A grantee'} has accepted its grant agreement`,
    text: [
      'Hello,',
      '',
      `${grantee ?? 'The grantee'} has accepted the grant agreement you offered for ${about.programme} (${about.round}), with every signature it needs.`,
      '',
      'Its payments are no longer held for the agreement. To send one, sign in, open the submission and go to Budget, countries and payments:',
      `${await portalBase(tx, consoleBase)}/submissions/${applicationId}`,
    ].join('\n'),
    requestId,
  });
}
