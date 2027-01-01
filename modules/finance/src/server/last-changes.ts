// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When what Payments keeps was last changed by somebody, for refusing a save
// made from an older copy of it (ADR 0089). A reference and the account a
// programme goes to have no row until they are set, and lose it when they are
// taken away. Each then says that it never changed, so that the save after
// either is checked too.

import type { AccountsMappingInput, ReferenceSubject } from '../contracts/index.ts';
import { financeDb, type Tx } from './context.ts';

/** What a route is registered with, to refuse a save from an older copy. */
interface Checked {
  readonly lastChange: (
    tx: Tx,
    params: Readonly<Record<string, string>>,
    body: unknown,
  ) => Promise<Date | null>;
}

/** What has no row, for a reader: the time no change can have. */
export const NEVER = new Date(0);

/** The reference for the payee or the payment the path names. */
export const referenceChange = (subject: ReferenceSubject): Checked => ({
  lastChange: async (tx, { partyId, requestId }) => {
    const row = await financeDb(tx)
      .selectFrom('finance.reference')
      .select('updated_at')
      .where(
        subject === 'payee' ? 'payee_party_id' : 'payment_request_id',
        '=',
        (subject === 'payee' ? partyId : requestId) ?? '',
      )
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? NEVER;
  },
});

/** The open link, held as every save of a part of it holds it first. */
const openLink = (tx: Tx) =>
  financeDb(tx)
    .selectFrom('finance.accounts_link')
    .select([
      'id',
      'settings_changed_at',
      'credentials_changed_at',
      'layout_changed_at',
      'refreshed_at',
      'created_at',
    ])
    .where('status', '!=', 'ended')
    .forUpdate()
    .executeTakeFirst();

/** One part of the link to the accounts package, so that the worker reading it changes none of them. */
export const accountsLinkChange = (part: 'settings' | 'credentials' | 'layout'): Checked => ({
  lastChange: async (tx) => (await openLink(tx))?.[`${part}_changed_at`] ?? null,
});

/** The list of codes, which is replaced whole. Only a member enters those of a file's link. */
export const accountsCodesChange: Checked = {
  lastChange: async (tx) => {
    const link = await openLink(tx);
    return link === undefined ? null : (link.refreshed_at ?? link.created_at);
  },
};

/** The account and option of the programme, fund or kind that the body names. */
export const accountsMappingChange: Checked = {
  lastChange: async (tx, _params, body) => {
    const link = await openLink(tx);
    if (link === undefined) return null;
    const { subject, key } = body as AccountsMappingInput;
    const row = await financeDb(tx)
      .selectFrom('finance.accounts_mapping')
      .select('updated_at')
      .where('link_id', '=', link.id)
      .where('subject', '=', subject)
      .where('subject_key', '=', key)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? NEVER;
  },
};
