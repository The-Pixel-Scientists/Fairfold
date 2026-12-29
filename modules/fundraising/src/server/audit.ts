// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each of the module's audit events is about (ADR 0027). An
// event of a promise, a declaration, an ask or a thank-you is about the
// supporter, read from the row itself. A gift or a legacy may name nobody,
// so the handler that writes its event names the donor where there is one.

import type { FundraisingAuditAction } from '../contracts/index.ts';
import { fundraisingDb, type Tx } from './context.ts';

/** The party module's SubjectRule, in the shape this module needs. */
type SubjectRule =
  | { readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null> }
  | { readonly none: string };

const donorOf = (
  table: 'fundraising.promise' | 'fundraising.declaration' | 'fundraising.letter',
): SubjectRule => ({
  subject: async (tx, { entityId }) =>
    (
      await fundraisingDb(tx)
        .selectFrom(table)
        .select('donor_party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.donor_party_id ?? null,
});

const promise = donorOf('fundraising.promise');
const declaration = donorOf('fundraising.declaration');
const letter = donorOf('fundraising.letter');

const ask: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await fundraisingDb(tx)
        .selectFrom('fundraising.ask')
        .select('party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.party_id ?? null,
};

const settings: SubjectRule = { none: "The organisation's settings." };
const campaign: SubjectRule = { none: "The organisation's own campaign, about no party." };
const named: SubjectRule = { none: 'The event itself names the donor, where there is one.' };
const source: SubjectRule = { none: 'A connection to a payment service, about no party.' };
const payment: SubjectRule = {
  none: 'The gift it became names the donor, and has an event of its own.',
};
const many: SubjectRule = { none: 'About many gifts at once; each gift names its own donor.' };

export const fundraisingSubjectRules: Readonly<Record<FundraisingAuditAction, SubjectRule>> = {
  'fundraising.settings.changed': settings,
  'fundraising.campaign.created': campaign,
  'fundraising.campaign.changed': campaign,
  'fundraising.campaign.closed': campaign,
  'fundraising.campaign.reopened': campaign,
  'fundraising.ask.created': ask,
  'fundraising.ask.changed': ask,
  'fundraising.ask.moved': ask,
  'fundraising.promise.created': promise,
  'fundraising.promise.changed': promise,
  'fundraising.promise.stopped': promise,
  'fundraising.promise.resumed': promise,
  'fundraising.promise.waived': promise,
  'fundraising.legacy.created': named,
  'fundraising.legacy.changed': named,
  'fundraising.gift.recorded': named,
  'fundraising.gift.changed': named,
  'fundraising.gift.voided': named,
  'fundraising.gifts.imported': many,
  'fundraising.declaration.recorded': declaration,
  'fundraising.declaration.changed': declaration,
  'fundraising.declaration.ended': declaration,
  'fundraising.claim.started': many,
  'fundraising.claim.changed': many,
  'fundraising.claim.deleted': many,
  'fundraising.claim.downloaded': many,
  'fundraising.claim.sent': many,
  'fundraising.claim.settled': many,
  'fundraising.claim.stepped_back': many,
  'fundraising.letter.written': letter,
  'fundraising.letter.sent': letter,
  'fundraising.letter.not_sent': letter,
  'fundraising.payment_source.connected': source,
  'fundraising.payment_source.changed': source,
  'fundraising.payment_source.key_changed': source,
  'fundraising.payment_source.stopped': source,
  'fundraising.payment_source.ended': source,
  'fundraising.payments.imported': many,
  'fundraising.payment.recorded': payment,
  'fundraising.payment.matched': payment,
  'fundraising.payment.left_out': payment,
  'fundraising.payment.brought_back': payment,
  'fundraising.payment.given_back': payment,
  'fundraising.deposit.paid_in': many,
  'fundraising.deposit.undone': many,
};
