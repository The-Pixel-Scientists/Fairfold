// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gift Aid that a giving site claimed (ADR 0103). HMRC pays on a gift once,
// so a gift the site claimed on is kept off the charity's own claims. The
// site can say so before or after the payment is recorded as a gift, and
// after the charity has claimed on it too. That tax then goes back to HMRC
// on the next claim.

import { claimingThere, incomingKinds } from '../../contracts/index.ts';
import {
  fundraisingDb,
  present,
  type FundraisingContext,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';

const GIFT = 'fundraising.gift';

const keyOf = (platform: string, ref: string) => `${platform} ${ref}`;

interface Paid {
  readonly platform: string;
  readonly payment_ref: string | null;
}

/** Says of a payment whether the site has claimed Gift Aid on it, less any it gave back. */
export async function claimedByTheSite(
  tx: Tx,
  payments: readonly Paid[],
): Promise<(payment: Paid) => boolean> {
  const refs = [...new Set(present(payments.map((payment) => payment.payment_ref)))];
  const rows =
    refs.length === 0
      ? []
      : await fundraisingDb(tx)
          .selectFrom('fundraising.payment')
          .select((eb) => [
            'platform',
            'payment_ref',
            eb.fn.sum<string>('amount_minor').as('amount'),
          ])
          .where('kind', '=', 'gift_aid')
          .where('payment_ref', 'in', refs)
          .groupBy(['platform', 'payment_ref'])
          .execute();
  const claimed = new Set(
    rows
      .filter(({ amount }) => Number(amount) > 0)
      .map((row) => keyOf(row.platform, row.payment_ref ?? '')),
  );
  return ({ platform, payment_ref: ref }) => ref !== null && claimed.has(keyOf(platform, ref));
}

/**
 * Keeps the gifts some payments became off the charity's own claims, once a
 * file says the site has claimed on them. One on a claim that was sent has
 * its tax given back on the next. One on a claim still being made up has to
 * come off it first, because somebody is about to send it.
 */
export async function barClaimedThere(
  deps: Pick<FundraisingDependencies, 'refuse'>,
  tx: Tx,
  context: FundraisingContext,
  platform: string,
  refs: readonly string[],
): Promise<void> {
  if (refs.length === 0) return;
  const db = fundraisingDb(tx);
  // Somebody may be recording one as a gift at this moment, and would not see that it is claimed.
  await db
    .selectFrom('fundraising.payment')
    .select('id')
    .where('platform', '=', platform)
    .where('payment_ref', 'in', [...new Set(refs)])
    .where('kind', 'in', [...incomingKinds])
    .orderBy('id')
    .forUpdate()
    .execute();
  // A file can say that Gift Aid came and went back again.
  const claimed = await claimedByTheSite(
    tx,
    refs.map((ref) => ({ platform, payment_ref: ref })),
  );
  const still = [...new Set(refs)].filter((ref) => claimed({ platform, payment_ref: ref }));
  if (still.length === 0) return;
  const gifts = await db
    .selectFrom('fundraising.payment as p')
    .innerJoin(`${GIFT} as g`, 'g.id', 'p.gift_id')
    .select(['g.id', 'g.donor_party_id', 'p.payment_ref'])
    .where('p.platform', '=', platform)
    .where('p.payment_ref', 'in', still)
    .where('p.kind', 'in', [...incomingKinds])
    .where('g.status', '=', 'recorded')
    // Any other reason keeps it off a claim just as well.
    .where('g.gift_aid_bar', 'is', null)
    .orderBy('g.id')
    // Nobody puts one on a claim until this is done.
    .forUpdate('g')
    .execute();
  if (gifts.length === 0) return;
  const ids = gifts.map(({ id }) => id);
  const drafted = new Set(
    (
      await db
        .selectFrom('fundraising.claim_line as l')
        .innerJoin('fundraising.claim as c', 'c.id', 'l.claim_id')
        .select('l.gift_id')
        .where('l.gift_id', 'in', ids)
        .where('c.status', '=', 'draft')
        .union(
          db
            .selectFrom('fundraising.small_line as s')
            .innerJoin('fundraising.claim as c', 'c.id', 's.claim_id')
            .select('s.gift_id')
            .where('s.gift_id', 'in', ids)
            .where('c.status', '=', 'draft'),
        )
        .execute()
    ).map((line) => line.gift_id),
  );
  if (drafted.size > 0) {
    throw deps.refuse(
      409,
      claimingThere(
        present(gifts.filter(({ id }) => drafted.has(id)).map((gift) => gift.payment_ref)),
      ),
    );
  }
  await db
    .updateTable(GIFT)
    .set({ gift_aid_bar: 'platform', updated_by: context.membership.id })
    .where('id', 'in', ids)
    .execute();
  for (const gift of gifts) {
    await context.audit.record({
      action: 'fundraising.gift.changed',
      entityId: gift.id,
      ...(gift.donor_party_id === null ? {} : { subjectPartyId: gift.donor_party_id }),
      changes: { [`${GIFT}.gift_aid_bar`]: { before: null, after: 'platform' } },
    });
  }
}
