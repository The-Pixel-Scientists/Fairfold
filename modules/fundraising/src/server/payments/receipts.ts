// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Receipts (ADR 0104). When a payment is recorded as a gift, whether by a
// person or by itself, its donor is emailed a receipt if the connection or
// the file it came from says so. A receipt is a letter, sent by the job that
// sends thank-yous, which reads the address as it sends.
//
// Nobody gets one for money from more than a month ago: the first read of a
// new connection goes back over what the charity's donors gave long before.

import { funderFormats } from '@pixel-scientists/db';
import { currencyOf, formatDay, formatMoney } from '@pixel-scientists/domain/platform';

import {
  daysAfter,
  fillLetter,
  isReceipt,
  shippedReceipt,
  type FundraisingAuditAction,
} from '../../contracts/index.ts';
import { fundraisingDb, readName, type FundraisingDependencies, type Tx } from '../context.ts';
import { campaignNames } from '../gifts.ts';
import { readSettings, wordOf } from '../settings.ts';

/** How long after a payment its donor still gets a receipt for it. */
export const RECEIPT_DAYS = 30;

/** A gift that was just made from a payment. */
export interface ReceiptGift {
  readonly giftId: string;
  readonly donorId: string | null;
  readonly receivedOn: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly methodKey: string;
  readonly campaignId: string | null;
  readonly reference: string;
}

interface ReceiptWriter {
  readonly membershipId: string;
  /** Records the event as whoever, or whatever, recorded the gift. */
  readonly audit: (event: {
    readonly action: FundraisingAuditAction;
    readonly entityId: string;
    readonly changes: Record<string, { before?: unknown; after?: unknown }>;
  }) => Promise<void>;
  /** Puts the letter in the queue, to go once this has been committed. */
  readonly queue: (letterId: string) => Promise<void>;
}

/**
 * Those of some payments that a receipt was written for before. A payment can
 * be recorded, said to be no gift, and then recorded again. Where it was
 * somebody else's after all, they have had no receipt.
 */
async function alreadyReceipted(
  tx: Tx,
  gifts: readonly ReceiptGift[],
): Promise<ReadonlySet<string>> {
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.letter as l')
    .innerJoin('fundraising.gift as g', 'g.id', 'l.receipt_for')
    .select(['g.reference', 'l.person_id'])
    .where(
      'g.reference',
      'in',
      gifts.map(({ reference }) => reference),
    )
    .where('g.status', '=', 'voided')
    .where('g.void_reason', '=', 'mistake')
    .where('l.status', '<>', 'failed')
    .execute();
  return new Set(rows.map(({ reference, person_id: id }) => `${id ?? ''}:${reference ?? ''}`));
}

/** Writes a receipt for each gift whose donor is a person who can be emailed. */
export async function writeReceipts(
  deps: Pick<FundraisingDependencies, 'today' | 'people' | 'greetings'>,
  tx: Tx,
  gifts: readonly ReceiptGift[],
  by: ReceiptWriter,
): Promise<number> {
  const today = await deps.today(tx);
  const recent = gifts.flatMap(({ donorId, ...gift }) =>
    donorId === null || gift.receivedOn < daysAfter(today, -RECEIPT_DAYS)
      ? []
      : [{ ...gift, donorId }],
  );
  if (recent.length === 0) return 0;
  const donors = [...new Set(recent.map(({ donorId }) => donorId))];
  const people = await deps.people(tx, donors);
  // An organisation's contacts are not sent one: only the donor who paid is.
  const had = await alreadyReceipted(tx, recent);
  const reachable = recent.filter(
    ({ donorId, reference }) =>
      !had.has(`${donorId}:${reference}`) &&
      people.get(donorId)?.some(({ id, canEmail }) => id === donorId && canEmail),
  );
  if (reachable.length === 0) return 0;

  const settings = await readSettings(tx);
  const { templateKey, thanks } = settings.receipts;
  const chosen = settings.letters.find(({ key }) => key === templateKey);
  const template = chosen !== undefined && isReceipt(chosen) ? chosen : shippedReceipt;
  const formats = await funderFormats(tx);
  const organisation = await readName(tx);
  const greetings = await deps.greetings(tx, donors);
  const campaigns = await campaignNames(
    tx,
    reachable.map(({ campaignId }) => campaignId),
  );
  const db = fundraisingDb(tx);
  for (const gift of reachable) {
    const donor = people.get(gift.donorId)?.find(({ id }) => id === gift.donorId)?.name ?? '';
    const amount = formatMoney(
      { amountMinor: gift.amountMinor, currency: currencyOf(gift.currency) },
      formats,
    );
    const campaign = gift.campaignId === null ? '' : (campaigns.get(gift.campaignId)?.name ?? '');
    const values = {
      donor,
      greeting: greetings.get(gift.donorId) ?? donor,
      amount,
      gifts: [
        `${amount} on ${formatDay(gift.receivedOn, undefined, formats)}`,
        ...(campaign === '' ? [] : [campaign]),
        `Paid by: ${wordOf(settings, 'methods', gift.methodKey).label}`,
        `Reference: ${gift.reference}`,
      ].join('\n'),
      campaign,
      organisation,
    };
    // One line, whatever the letter's own subject names.
    const subjectOf = (subject: string) =>
      fillLetter(subject, values).replaceAll(/\s+/g, ' ').trim().slice(0, 200).trimEnd();
    const { id } = await db
      .insertInto('fundraising.letter')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        donor_party_id: gift.donorId,
        way: 'email',
        template_key: template.key,
        person_id: gift.donorId,
        subject: subjectOf(template.subject) || subjectOf(shippedReceipt.subject),
        body: fillLetter(template.body, values).trim().slice(0, 8000).trimEnd(),
        status: 'waiting',
        sent_on: today,
        created_by: by.membershipId,
        receipt_for: gift.giftId,
        thanks,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('fundraising.letter_gift')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        letter_id: id,
        gift_id: gift.giftId,
      }))
      .execute();
    await by.audit({
      action: 'fundraising.letter.written',
      entityId: id,
      changes: {
        'fundraising.letter.way': { after: 'email' },
        'fundraising.letter.receipt_for': { after: gift.giftId },
      },
    });
    await by.queue(id);
  }
  return reachable.length;
}
