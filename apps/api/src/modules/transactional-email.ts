// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Email about a matter in hand, such as a reminder of money owed or a
// thank-you for a gift, through the platform's checked sender (ADR 0033).
// It needs no consent, a hard suppression still stops it, and the address
// is read at the moment of sending.

import { emailRecipient, mayContact } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';
import { createCheckedSender } from '../email/checked.ts';
import type { ModuleDependencies } from './types.ts';

export function transactionalSender(
  { mail, log }: Pick<ModuleDependencies, 'mail' | 'log'>,
  /** The log's line for one that did not go. It names nobody. */
  notSent: string,
) {
  const check = createCheckedSender({
    sender: {
      // The module mail sender has one code more than the platform's: no address to send to.
      send: async (email) => {
        const result = await mail.sender.send(email);
        if (result.sent) return { sent: true };
        return { sent: false, code: result.code === 'no_address' ? 'failed' : result.code };
      },
    },
    logger: {
      info: () => undefined,
      warn: () => {
        log?.warn({ code: 'failed' }, notSent);
      },
    },
    portalOrigin: mail.portalOrigin,
    contact: { mayContact, emailRecipient },
  });
  return (
    tx: TenantTransaction,
    email: { personId: string; subject: string; text: string; requestId?: string },
  ) => check(tx, { ...email, message: { kind: 'transactional' } });
}
