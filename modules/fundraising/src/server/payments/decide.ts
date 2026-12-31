// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What somebody says a payment was. It becomes a gift, it is a gift that
// was recorded by hand, or it is not a gift at all. Money that went back
// takes the gift out, or leaves a smaller one in its place, and the next
// Gift Aid claim gives back any tax that was claimed on it.
//
// The payer's name, address and words are emptied once the payment is a
// gift: the donor's own record holds them from then on.

import {
  fundraisingMessages,
  fundraisingRefusals,
  incomingKinds,
  returnedKinds,
  type MatchPayment,
  type PaymentKind,
  type PaymentsDone,
  type RecordPayments,
  type LeavePaymentsOut,
  type SomePayments,
  type VoidReason,
} from '../../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  isErased,
  present,
  refusing,
  type Args,
  type FundraisingContext,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';
import { checkMoney } from '../money.ts';
import { addDonors, donorKey } from '../new-donors.ts';
import { smallClaimsOf } from '../small-donations.ts';
import { stillThanks, thankingLetters } from '../thanking.ts';
import { readReturns, type WaitingPayment } from './match.ts';
import { writeReceipts, type ReceiptGift } from './receipts.ts';
import { claimedByTheSite } from './site-aid.ts';

const PAYMENT = 'fundraising.payment';
const GIFT = 'fundraising.gift';

type Audit = FundraisingContext['audit'];

/** A payment as it is worked on. */
export interface PaymentWork extends WaitingPayment {
  readonly status: string;
  readonly source_id: string | null;
  readonly import_id: string | null;
  readonly gift_id: string | null;
  readonly deposit_id: string | null;
  readonly detail: string;
}

export const paymentWork = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom(PAYMENT)
    .select((eb) => [
      'id',
      'platform',
      'source_id',
      'import_id',
      'kind',
      'external_id',
      'payment_ref',
      'payer_ref',
      eb.cast<string>('taken_on', 'text').as('taken_on'),
      'amount_minor',
      'currency',
      'payer_name',
      'payer_email',
      'detail',
      'status',
      'gift_id',
      'deposit_id',
    ]);

type WorkRow = Awaited<ReturnType<ReturnType<typeof paymentWork>['execute']>>[number];

export const asWork = (row: WorkRow): PaymentWork => ({
  ...row,
  amount_minor: Number(row.amount_minor),
});

const GONE = { payer_name: '', payer_email: '', detail: '' } as const;

/** A service's id for a payment, as a gift's own reference. */
const referenceOf = ({ external_id: id }: WaitingPayment): string => id.slice(0, 60).trimEnd();

export interface NewGift {
  readonly donorId: string | null;
  readonly promiseId: string | null;
  readonly campaignId: string | null;
  readonly fundId: string | null;
  readonly methodKey: string;
  /** Whether the site it came through claims Gift Aid on it. */
  readonly claimedThere: boolean;
}

/** What a receipt says about the gift a payment was made into. */
export const receiptGift = (payment: PaymentWork, gift: NewGift, giftId: string): ReceiptGift => ({
  giftId,
  donorId: gift.donorId,
  receivedOn: payment.taken_on,
  amountMinor: payment.amount_minor,
  currency: payment.currency,
  methodKey: gift.methodKey,
  campaignId: gift.campaignId,
  reference: referenceOf(payment),
});

/** Makes the gift a payment was, and says the payment has been dealt with. */
export async function makeGift(
  tx: Tx,
  payment: PaymentWork,
  gift: NewGift,
  by: { readonly membershipId: string; readonly audit: Audit; readonly alone: boolean },
): Promise<string> {
  const db = fundraisingDb(tx);
  const { id } = await db
    .insertInto(GIFT)
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      donor_party_id: gift.donorId,
      received_on: payment.taken_on,
      amount_minor: payment.amount_minor,
      currency: payment.currency,
      method_key: gift.methodKey,
      reference: referenceOf(payment),
      campaign_id: gift.campaignId,
      fund_id: gift.fundId,
      promise_id: gift.promiseId,
      note: payment.detail,
      ...(gift.claimedThere ? { gift_aid_bar: 'platform' } : {}),
      created_by: by.membershipId,
      updated_by: by.membershipId,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  const { numUpdatedRows: changed } = await db
    .updateTable(PAYMENT)
    .set((eb) => ({
      status: 'recorded',
      gift_id: id,
      ...GONE,
      decided_at: eb.fn<Date>('now', []),
      ...(by.alone ? {} : { decided_by: by.membershipId }),
    }))
    .where('id', '=', payment.id)
    .where('status', '=', 'waiting')
    .executeTakeFirst();
  // Both callers hold its lock. A second gift for the same money must never be kept.
  if (changed !== 1n) throw new Error('A payment was already dealt with.');
  await by.audit.record({
    action: 'fundraising.gift.recorded',
    entityId: id,
    ...(gift.donorId === null ? {} : { subjectPartyId: gift.donorId }),
    changes: {
      [`${GIFT}.received_on`]: { before: null, after: payment.taken_on },
      [`${GIFT}.amount_minor`]: { before: null, after: payment.amount_minor },
      [`${GIFT}.currency`]: { before: null, after: payment.currency },
      [`${GIFT}.method_key`]: { before: null, after: gift.methodKey },
      [`${GIFT}.donor_party_id`]: { before: null, after: gift.donorId },
    },
  });
  await by.audit.record({
    action: 'fundraising.payment.recorded',
    entityId: payment.id,
    changes: {
      [`${PAYMENT}.status`]: { before: payment.status, after: 'recorded' },
      [`${PAYMENT}.gift_id`]: { after: id },
    },
  });
  return id;
}

/**
 * Says of each payout that every payment in it has been dealt with, where
 * that is so. From then on what is in it is fixed, and the accounts have it.
 */
export async function settleDeposits(tx: Tx): Promise<void> {
  await fundraisingDb(tx)
    .updateTable('fundraising.deposit as d')
    .set((eb) => ({ matched_at: eb.fn<Date>('now', []) }))
    .where('d.kind', '=', 'payout')
    .where('d.status', '=', 'arrived')
    .where('d.listed_at', 'is not', null)
    .where('d.matched_at', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('fundraising.payment as p')
            .select('p.id')
            .whereRef('p.deposit_id', '=', 'd.id')
            .where('p.status', '=', 'waiting'),
        ),
      ),
    )
    .execute();
}

/** Money that went back from payments that were never gifts, which leaves nothing to do. */
export async function leaveOutReturns(tx: Tx): Promise<void> {
  await fundraisingDb(tx)
    .updateTable('fundraising.payment as r')
    .set((eb) => ({ status: 'left_out', decided_at: eb.fn<Date>('now', []) }))
    .where('r.status', '=', 'waiting')
    .where('r.kind', 'in', [...returnedKinds])
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('fundraising.payment as p')
          .select('p.id')
          .whereRef('p.platform', '=', 'r.platform')
          .whereRef('p.payment_ref', '=', 'r.payment_ref')
          .where('p.kind', 'in', [...incomingKinds])
          .where('p.status', '=', 'left_out'),
      ),
    )
    .execute();
}

const isIn = (kind: string): boolean => incomingKinds.includes(kind as PaymentKind);
const isBack = (kind: string): boolean => returnedKinds.includes(kind as PaymentKind);

const REASONS: Readonly<Partial<Record<string, VoidReason>>> = {
  refund: 'refunded',
  dispute: 'disputed',
  failure: 'bounced',
};

export function decideHandlers(deps: FundraisingDependencies) {
  const refuse = (reason: keyof typeof fundraisingRefusals) =>
    deps.refuse(409, fundraisingRefusals[reason]);
  const refused = refusing(deps, fundraisingRefusals);
  const field = fieldProblem(deps);

  /** The payments asked for, locked in one order so that two people never wait for each other. */
  async function locked(tx: Tx, ids: readonly string[]): Promise<Map<string, PaymentWork>> {
    const rows = await paymentWork(tx)
      .where('id', 'in', [...ids])
      .orderBy('id')
      .forUpdate()
      .execute();
    if (rows.length !== ids.length) throw refuse('paymentGone');
    return new Map(rows.map((row) => [row.id, asWork(row)]));
  }

  async function lockedOne(tx: Tx, id: string): Promise<PaymentWork> {
    const row = await paymentWork(tx).where('id', '=', id).forUpdate().executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return asWork(row);
  }

  const claimOn = async (tx: Tx, giftId: string): Promise<string | null> =>
    (
      await fundraisingDb(tx)
        .selectFrom('fundraising.gift_aid')
        .select('claim_status')
        .where('gift_id', '=', giftId)
        .executeTakeFirst()
    )?.claim_status ?? null;

  /** How each payment's gift is recorded, as the connection or the file it came from says. */
  async function origins(tx: Tx, payments: Iterable<PaymentWork>) {
    const db = fundraisingDb(tx);
    const rows = [...payments];
    const sources = present(rows.map((payment) => payment.source_id));
    const files = present(rows.map((payment) => payment.import_id));
    const connected =
      sources.length === 0
        ? []
        : await db
            .selectFrom('fundraising.payment_source')
            .select(['id', 'method_key', 'receipts', 'practice'])
            .where('id', 'in', sources)
            .execute();
    // No money moved in a service's practice mode, so nothing in it is a gift.
    if (connected.some(({ practice }) => practice)) throw refuse('practiceNotGifts');
    const imported =
      files.length === 0
        ? []
        : await db
            .selectFrom('fundraising.gift_import')
            .select(['id', 'method_key', 'claims_gift_aid', 'receipts'])
            .where('id', 'in', files)
            .execute();
    const found = new Map([
      ...connected.map(
        (row) =>
          [
            row.id,
            {
              methodKey: row.method_key,
              claimedThere: false,
              receipts: row.receipts,
            },
          ] as const,
      ),
      ...imported.map(
        (row) =>
          [
            row.id,
            {
              methodKey: row.method_key ?? 'platform',
              claimedThere: row.claims_gift_aid,
              receipts: row.receipts,
            },
          ] as const,
      ),
    ]);
    const siteClaimed = await claimedByTheSite(
      tx,
      rows.filter((payment) => payment.import_id !== null),
    );
    return (payment: PaymentWork) => {
      const origin = found.get(payment.source_id ?? payment.import_id ?? '') ?? {
        methodKey: 'platform',
        claimedThere: false,
        receipts: false,
      };
      return { ...origin, claimedThere: origin.claimedThere || siteClaimed(payment) };
    };
  }

  async function recordPayments({
    tx,
    context,
    input: { body },
  }: Args<{ body: RecordPayments }>): Promise<PaymentsDone> {
    const payments = await locked(
      tx,
      body.payments.map(({ paymentId }) => paymentId),
    );
    const wanted = body.payments;
    const donors = await deps.supporters(tx, present(wanted.map(({ donorId }) => donorId)));
    const promised = present(wanted.map(({ promiseId }) => promiseId));
    const promises = new Map(
      promised.length === 0
        ? []
        : (
            await fundraisingDb(tx)
              .selectFrom('fundraising.promise')
              .select(['id', 'donor_party_id', 'currency'])
              .where('id', 'in', promised)
              .execute()
          ).map((promise) => [promise.id, promise]),
    );
    const checked = new Set<string>();
    for (const [index, row] of wanted.entries()) {
      const payment = payments.get(row.paymentId);
      if (payment === undefined) throw refuse('paymentGone');
      if (payment.status !== 'waiting') throw refuse('paymentDone');
      if (!isIn(payment.kind)) throw refuse('paymentNotIn');
      if (row.donorId !== null && (!donors.has(row.donorId) || row.newDonor !== null)) {
        throw field(`payments.${String(index)}.donorId`, fundraisingMessages.donor);
      }
      if (row.promiseId !== null) {
        const promise = promises.get(row.promiseId);
        if (promise?.donor_party_id !== row.donorId || promise.currency !== payment.currency) {
          throw field(`payments.${String(index)}.promiseId`, fundraisingMessages.promise);
        }
      }
      const { currency } = payment;
      const money = JSON.stringify([currency, row.campaignId, row.fundId]);
      if (checked.has(money)) continue;
      checked.add(money);
      await checkMoney(
        {
          ...deps,
          refuse: (status, detail, errors) =>
            detail === fundraisingMessages.currency
              ? refuse('paymentCurrency')
              : deps.refuse(status, detail, errors),
        },
        tx,
        { currency, campaignId: row.campaignId, fundId: row.fundId },
        null,
      );
    }
    const added = await addDonors(
      deps,
      tx,
      context,
      wanted.flatMap(({ newDonor }) => (newDonor === null ? [] : [newDonor])),
    );
    const originOf = await origins(tx, payments.values());
    const toReceipt: ReceiptGift[] = [];
    for (const row of wanted) {
      const payment = payments.get(row.paymentId);
      if (payment === undefined) continue;
      const { receipts, ...origin } = originOf(payment);
      const gift = {
        donorId: row.newDonor === null ? row.donorId : (added.get(donorKey(row.newDonor)) ?? null),
        promiseId: row.promiseId,
        campaignId: row.campaignId,
        fundId: row.fundId,
        ...origin,
      };
      const giftId = await refused(() =>
        makeGift(tx, payment, gift, {
          membershipId: context.membership.id,
          audit: context.audit,
          alone: false,
        }),
      );
      // Money won back is a gift the donor has had a receipt for, or was asked for back.
      if (receipts && payment.kind === 'payment')
        toReceipt.push(receiptGift(payment, gift, giftId));
    }
    await writeReceipts(deps, tx, toReceipt, {
      membershipId: context.membership.id,
      audit: (event) => context.audit.record(event),
      queue: (letterId) => deps.queueLetter(tx, context, letterId),
    });
    await settleDeposits(tx);
    return { payments: wanted.length };
  }

  /** Takes a gift out, and says when the money went back. */
  async function takeOut(
    tx: Tx,
    context: FundraisingContext,
    giftId: string,
    reason: VoidReason,
    on: string | null,
  ): Promise<void> {
    const gift = await fundraisingDb(tx)
      .updateTable(GIFT)
      .set((eb) => ({
        status: 'voided',
        void_reason: reason,
        given_back_on: on,
        voided_at: eb.fn<Date>('now', []),
        voided_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', giftId)
      .where('status', '=', 'recorded')
      .returning('donor_party_id')
      .executeTakeFirst();
    if (gift === undefined) return;
    await context.audit.record({
      action: 'fundraising.gift.voided',
      entityId: giftId,
      ...(gift.donor_party_id === null ? {} : { subjectPartyId: gift.donor_party_id }),
      changes: {
        [`${GIFT}.status`]: { before: 'recorded', after: 'voided' },
        [`${GIFT}.void_reason`]: { after: reason },
        ...(on === null ? {} : { [`${GIFT}.given_back_on`]: { after: on } }),
      },
    });
  }

  /** Records what is left of a gift once part of it went back, in place of the whole of it. */
  async function keepRest(
    tx: Tx,
    context: FundraisingContext,
    giftId: string,
    leftMinor: number,
  ): Promise<string> {
    const db = fundraisingDb(tx);
    const gift = await db
      .selectFrom(GIFT)
      .selectAll()
      .select((eb) => eb.cast<string>('received_on', 'text').as('received_on'))
      .where('id', '=', giftId)
      .executeTakeFirstOrThrow();
    // Nothing more is written about somebody who was erased, so what is left names nobody.
    const erased = gift.donor_party_id !== null && (await isErased(tx, gift.donor_party_id));
    const donorId = erased ? null : gift.donor_party_id;
    const thanked = await db
      .selectFrom('fundraising.letter_gift as t')
      .innerJoin(thankingLetters(db).as('l'), 'l.id', 't.letter_id')
      .innerJoin('fundraising.gift as g', 'g.id', 't.gift_id')
      .select('t.id')
      .where('t.gift_id', '=', giftId)
      .where(stillThanks)
      .limit(1)
      .executeTakeFirst();
    const { id } = await db
      .insertInto(GIFT)
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        donor_party_id: donorId,
        received_on: gift.received_on,
        amount_minor: leftMinor,
        currency: gift.currency,
        method_key: gift.method_key,
        reference: gift.reference,
        campaign_id: gift.campaign_id,
        fund_id: gift.fund_id,
        restriction: gift.restriction,
        promise_id: erased ? null : gift.promise_id,
        legacy_id: gift.legacy_id,
        ask_id: gift.ask_id,
        benefit_minor: Math.min(Number(gift.benefit_minor), leftMinor),
        gift_aid_bar: gift.gift_aid_bar,
        // Nobody is thanked twice for the same gift.
        thanks_wanted: gift.thanks_wanted && thanked === undefined && !erased,
        note: gift.note,
        import_id: gift.import_id,
        replaces_id: giftId,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    // A declaration made for the one gift covers what is left of it.
    const own = await db
      .selectFrom('fundraising.declaration')
      .selectAll()
      .select((eb) => [
        eb.cast<string>('given_on', 'text').as('given_on'),
        eb.cast<string | null>('confirmed_on', 'text').as('confirmed_on'),
      ])
      .where('gift_id', '=', giftId)
      .where('ended_on', 'is', null)
      .where('emptied_at', 'is', null)
      .executeTakeFirst();
    if (own !== undefined && !erased) {
      const declaration = await db
        .insertInto('fundraising.declaration')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          donor_party_id: own.donor_party_id,
          way: own.way,
          given_on: own.given_on,
          gift_id: id,
          wording: own.wording,
          title: own.title,
          first_name: own.first_name,
          last_name: own.last_name,
          house: own.house,
          address: own.address,
          postcode: own.postcode,
          overseas: own.overseas,
          confirmed_on: own.confirmed_on,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'fundraising.declaration.recorded',
        entityId: declaration.id,
        changes: { 'fundraising.declaration.gift_id': { after: id } },
      });
    }
    await context.audit.record({
      action: 'fundraising.gift.recorded',
      entityId: id,
      ...(donorId === null ? {} : { subjectPartyId: donorId }),
      changes: {
        [`${GIFT}.replaces_id`]: { after: giftId },
        [`${GIFT}.amount_minor`]: { before: null, after: leftMinor },
        [`${GIFT}.currency`]: { before: null, after: gift.currency },
      },
    });
    return id;
  }

  const giftOf = (tx: Tx, giftId: string) =>
    fundraisingDb(tx)
      .selectFrom(GIFT)
      .select(['donor_party_id', 'deposit_id'])
      .where('id', '=', giftId)
      // Nobody pays it in, or puts it on a claim, until this is done.
      .forUpdate()
      .executeTakeFirstOrThrow();

  const ofErased = async (tx: Tx, giftId: string): Promise<boolean> => {
    const { donor_party_id: donorId } = await giftOf(tx, giftId);
    return donorId !== null && isErased(tx, donorId);
  };

  /** Refuses to say otherwise of a payment once its payout has been added up. */
  async function checkOpen(tx: Tx, payment: PaymentWork): Promise<void> {
    if (payment.deposit_id === null) return;
    const deposit = await fundraisingDb(tx)
      .selectFrom('fundraising.deposit')
      .select('matched_at')
      .where('id', '=', payment.deposit_id)
      .executeTakeFirst();
    if ((deposit?.matched_at ?? null) !== null) throw refuse('paymentMatched');
  }

  async function decided(
    tx: Tx,
    context: FundraisingContext,
    payment: PaymentWork,
    to: { readonly status: 'recorded' | 'left_out' | 'waiting'; readonly giftId?: string },
    action:
      | 'fundraising.payment.left_out'
      | 'fundraising.payment.matched'
      | 'fundraising.payment.given_back'
      | 'fundraising.payment.brought_back',
  ): Promise<void> {
    const { status, giftId = null } = to;
    const forget = giftId !== null && payment.payer_ref !== null && (await ofErased(tx, giftId));
    await refused(() =>
      fundraisingDb(tx)
        .updateTable(PAYMENT)
        .set((eb) => ({
          status,
          gift_id: giftId,
          ...(status === 'recorded' ? GONE : {}),
          ...(forget ? { payer_ref: null } : {}),
          decided_at: status === 'waiting' ? null : eb.fn<Date>('now', []),
          decided_by: status === 'waiting' ? null : context.membership.id,
        }))
        .where('id', '=', payment.id)
        .execute(),
    );
    await context.audit.record({
      action,
      entityId: payment.id,
      changes: {
        [`${PAYMENT}.status`]: { before: payment.status, after: status },
        ...(giftId === null ? {} : { [`${PAYMENT}.gift_id`]: { after: giftId } }),
      },
    });
  }

  async function leavePaymentsOut({
    tx,
    context,
    input: { body },
  }: Args<{ body: LeavePaymentsOut }>): Promise<PaymentsDone> {
    const payments = await locked(tx, body.paymentIds);
    const back = await readReturns(
      tx,
      [...payments.values()].filter(({ kind }) => isBack(kind)),
    );
    const done = new Set<string>();
    for (const payment of payments.values()) {
      if (done.has(payment.id)) continue;
      if (payment.status === 'left_out' || payment.status === 'none') throw refuse('paymentDone');
      if (isBack(payment.kind)) {
        if (payment.status !== 'waiting') throw refuse('paymentDone');
        const parent = back.get(payment.id);
        if (parent?.effect === 'payment_first' && parent.paymentId !== null) {
          // Paid and given back whole before anybody looked, so neither was ever a gift.
          const whole = payments.get(parent.paymentId) ?? (await lockedOne(tx, parent.paymentId));
          if (whole.amount_minor + payment.amount_minor > 0) throw refuse('paymentFirst');
          if (!done.has(whole.id)) {
            // Somebody may have recorded it since this read what became of it.
            if (whole.status !== 'waiting') throw refuse('paymentDone');
            await decided(
              tx,
              context,
              whole,
              { status: 'left_out' },
              'fundraising.payment.left_out',
            );
            done.add(whole.id);
          }
        } else if (parent?.effect === 'on_draft') {
          throw refuse('paymentInDraft');
        } else if (
          (parent?.effect === 'take_out' || parent?.effect === 'reduce') &&
          !payments.has(parent.paymentId ?? '')
        ) {
          // Left out, the gift would go on counting money that is no longer here.
          throw refuse('paymentPutRight');
        }
      }
      if (payment.gift_id !== null) {
        // Somebody recorded it after this list was opened, and their gift is not undone unseen.
        if (body.takeOut !== true) throw refuse('paymentDone');
        await checkOpen(tx, payment);
        // Locks the gift, so that what is read of its claims next still holds.
        if ((await giftOf(tx, payment.gift_id)).deposit_id !== null) throw refuse('giftPaidIn');
        if (
          (await claimOn(tx, payment.gift_id)) === 'draft' ||
          (await smallClaimsOf(tx, payment.gift_id)).some(({ status }) => status === 'draft')
        ) {
          throw refuse('paymentInDraft');
        }
        await takeOut(tx, context, payment.gift_id, 'mistake', null);
      }
      await decided(tx, context, payment, { status: 'left_out' }, 'fundraising.payment.left_out');
      done.add(payment.id);
    }
    await leaveOutReturns(tx);
    await settleDeposits(tx);
    return { payments: body.paymentIds.length };
  }

  async function givePaymentsBack({
    tx,
    context,
    input: { body },
  }: Args<{ body: SomePayments }>): Promise<PaymentsDone> {
    const payments = await locked(tx, body.paymentIds);
    // Oldest first, and each worked out after the one before it: two refunds of one payment both count.
    const inOrder = [...payments.values()].toSorted(
      (a, b) => a.taken_on.localeCompare(b.taken_on) || a.id.localeCompare(b.id),
    );
    for (const payment of inOrder) {
      if (payment.status !== 'waiting') throw refuse('paymentDone');
      const reason = REASONS[payment.kind];
      if (reason === undefined) throw refuse('paymentNotBack');
      const before = (await readReturns(tx, [payment])).get(payment.id);
      if ((before?.giftId ?? null) !== null) await giftOf(tx, before?.giftId ?? '');
      const change = (await readReturns(tx, [payment])).get(payment.id);
      if (change === undefined || change.effect === 'unknown') throw refuse('paymentUnknown');
      if (change.effect === 'payment_first') throw refuse('paymentFirst');
      if (change.effect === 'on_draft') throw refuse('paymentInDraft');
      if (change.effect === 'differs') throw refuse('paymentDiffers');
      if (change.byHand && change.giftId !== null) {
        // Tied to the gift, so what went out follows the fund it had come in for.
        await decided(
          tx,
          context,
          payment,
          { status: 'recorded', giftId: change.giftId },
          'fundraising.payment.given_back',
        );
        continue;
      }
      if (change.effect === 'nothing' || change.giftId === null || change.paymentId === null) {
        await decided(tx, context, payment, { status: 'left_out' }, 'fundraising.payment.left_out');
        continue;
      }
      await takeOut(tx, context, change.giftId, reason, payment.taken_on);
      if (change.effect === 'reduce') {
        const rest = await keepRest(tx, context, change.giftId, change.leftMinor);
        await fundraisingDb(tx)
          .updateTable(PAYMENT)
          .set({ gift_id: rest })
          .where('id', '=', change.paymentId)
          .execute();
      }
      await decided(
        tx,
        context,
        payment,
        { status: 'recorded', giftId: change.giftId },
        'fundraising.payment.given_back',
      );
    }
    await settleDeposits(tx);
    return { payments: body.paymentIds.length };
  }

  /**
   * Money that went back from a payment nobody ever read, because it was paid
   * before the first day asked for. A person says which gift it was, and that
   * gift is then given back as any other is.
   */
  async function tieReturn(
    tx: Tx,
    context: FundraisingContext,
    payment: PaymentWork,
    giftId: string,
  ): Promise<void> {
    const reason = REASONS[payment.kind];
    if (reason === undefined) throw refuse('paymentNotBack');
    if ((await readReturns(tx, [payment])).get(payment.id)?.effect !== 'unknown') {
      throw refuse('paymentHasGift');
    }
    const gift = await fundraisingDb(tx)
      .selectFrom(GIFT)
      .select((eb) => [
        'amount_minor',
        'currency',
        'status',
        'void_reason',
        eb.cast<string>('received_on', 'text').as('received_on'),
      ])
      .where('id', '=', giftId)
      .forUpdate()
      .executeTakeFirst();
    const tied = await fundraisingDb(tx)
      .selectFrom(PAYMENT)
      .select('id')
      .where('gift_id', '=', giftId)
      .limit(1)
      .executeTakeFirst();
    const leftMinor = Number(gift?.amount_minor ?? 0) + payment.amount_minor;
    const byHand = gift?.status === 'voided' && gift.void_reason !== 'mistake' && leftMinor === 0;
    if (
      gift === undefined ||
      tied !== undefined ||
      gift.currency !== payment.currency ||
      gift.received_on > payment.taken_on ||
      leftMinor < 0 ||
      (gift.status !== 'recorded' && !byHand)
    ) {
      throw field('giftId', fundraisingMessages.returnGift);
    }
    if (gift.status === 'recorded') {
      if (
        (await claimOn(tx, giftId)) === 'draft' ||
        (await smallClaimsOf(tx, giftId)).some(({ status }) => status === 'draft')
      ) {
        throw refuse('paymentInDraft');
      }
      await takeOut(tx, context, giftId, reason, payment.taken_on);
      if (leftMinor > 0) await keepRest(tx, context, giftId, leftMinor);
    }
    await decided(
      tx,
      context,
      payment,
      { status: 'recorded', giftId },
      'fundraising.payment.given_back',
    );
    await settleDeposits(tx);
  }

  async function matchTo({
    tx,
    context,
    input: { params, body },
  }: Args<{
    readonly params: { readonly paymentId: string };
    readonly body: MatchPayment;
  }>): Promise<void> {
    const payment = await lockedOne(tx, params.paymentId);
    if (payment.status !== 'waiting') throw refuse('paymentDone');
    if (isBack(payment.kind)) {
      await tieReturn(tx, context, payment, body.giftId);
      return;
    }
    if (!isIn(payment.kind)) throw refuse('paymentNotIn');
    const gift = await fundraisingDb(tx)
      .selectFrom(GIFT)
      .select([
        'amount_minor',
        'currency',
        'status',
        'deposit_id',
        'donor_party_id',
        'gift_aid_bar',
      ])
      .where('id', '=', body.giftId)
      .forUpdate()
      .executeTakeFirst();
    if (
      gift?.status !== 'recorded' ||
      Number(gift.amount_minor) !== payment.amount_minor ||
      gift.currency !== payment.currency
    ) {
      throw field('giftId', fundraisingMessages.paymentGift);
    }
    if (gift.deposit_id !== null) throw refuse('giftPaidIn');
    if ((await origins(tx, [payment]))(payment).claimedThere) {
      const small = await smallClaimsOf(tx, body.giftId);
      const claim =
        (await claimOn(tx, body.giftId)) ??
        small.find(({ status }) => status === 'draft')?.status ??
        small[0]?.status ??
        null;
      if (claim !== null) throw refuse(claim === 'draft' ? 'paymentInDraft' : 'paymentClaimed');
      await fundraisingDb(tx)
        .updateTable(GIFT)
        .set({ gift_aid_bar: 'platform', updated_by: context.membership.id })
        .where('id', '=', body.giftId)
        .execute();
      await context.audit.record({
        action: 'fundraising.gift.changed',
        entityId: body.giftId,
        ...(gift.donor_party_id === null ? {} : { subjectPartyId: gift.donor_party_id }),
        changes: { [`${GIFT}.gift_aid_bar`]: { before: gift.gift_aid_bar, after: 'platform' } },
      });
    }
    await decided(
      tx,
      context,
      payment,
      { status: 'recorded', giftId: body.giftId },
      'fundraising.payment.matched',
    );
    await settleDeposits(tx);
  }

  async function bringBack({
    tx,
    context,
    input: { params },
  }: Args<{ readonly params: { readonly paymentId: string } }>): Promise<void> {
    const payment = await lockedOne(tx, params.paymentId);
    if (payment.status !== 'left_out') throw refuse('paymentDone');
    await checkOpen(tx, payment);
    await decided(tx, context, payment, { status: 'waiting' }, 'fundraising.payment.brought_back');
    if (!isIn(payment.kind) || payment.payment_ref === null) return;
    // What went back of it was left out by itself, because it was no gift. Now it may be one.
    const returns = await paymentWork(tx)
      .where('platform', '=', payment.platform)
      .where('payment_ref', '=', payment.payment_ref)
      .where('kind', 'in', [...returnedKinds])
      .where('status', '=', 'left_out')
      .where('decided_by', 'is', null)
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const row of returns) {
      const back = asWork(row);
      await checkOpen(tx, back);
      await decided(tx, context, back, { status: 'waiting' }, 'fundraising.payment.brought_back');
    }
  }

  return { recordPayments, leavePaymentsOut, givePaymentsBack, matchTo, bringBack };
}
