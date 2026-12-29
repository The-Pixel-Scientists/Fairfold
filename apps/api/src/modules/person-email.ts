// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sends the emails a tool writes to people outside the organisation's team:
// candidates, volunteers and members (packages/domain/src/platform/
// person-email.ts). The address comes from the shared record as the worker
// sends, so a corrected one is used and an erased person is never written to.

import type { PersonEmailResult, SendPersonEmail } from '@pixel-scientists/domain/platform';
import { contactDetails } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';
import type { Mail } from './types.ts';

/** Mail server failures worth another try. */
export const TRANSIENT: ReadonlySet<string> = new Set(['connection_failed', 'timeout']);

/** The address party gives an erased person. */
const ERASED_ADDRESS = /@erased\.invalid$/;

type Tables = { 'app.tenant': { slug: string; name: string } };

const NOBODY: PersonEmailResult = { status: 'skipped', code: 'no_recipient' };

/** The sender for one tool, whose page about the person on the portal is at `page`. */
export function personEmails(mail: Mail, page: string): SendPersonEmail<TenantTransaction> {
  return async (tx, { personId, requestId, words }) => {
    const contact = personId === null ? null : await contactDetails(tx, personId);
    if (contact === null || ERASED_ADDRESS.test(contact.email)) return NOBODY;
    const { slug, name } = await tx
      .$extendTables<Tables>()
      .selectFrom('app.tenant')
      .select(['slug', 'name'])
      .executeTakeFirstOrThrow();
    const sent = await mail.sender.send({
      to: contact.email,
      ...words({
        organisation: name,
        givenName: contact.givenName,
        link: `${mail.portalOrigin}/${encodeURIComponent(slug)}/${page}`,
      }),
      requestId,
    });
    if (sent.sent) return { status: 'sent', code: null };
    return TRANSIENT.has(sent.code) ? 'retry' : { status: 'failed', code: 'delivery_failed' };
  };
}
