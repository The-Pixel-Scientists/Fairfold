// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money that reached the bank in one go, and how it adds up: a service's
// payout with the payments, fees and refunds in it, or gifts recorded by
// hand, such as cash and cheques, that were paid in together.

import { currencyOf } from '@pixel-scientists/domain/platform';

import {
  arrivalOf,
  daysAfter,
  fundraisingMessages,
  fundraisingRefusals,
  GIFTS_PAGE_SIZE,
  incomingKinds,
  MAX_PAID_IN,
  openTaxYears,
  PAY_IN_DAYS,
  taxYearDays,
  taxYearOf,
  type Deposit,
  type DepositFilter,
  type DepositKind,
  type DepositList,
  type DepositPart,
  type DepositRow,
  type DepositState,
  type PaidInInput,
  type PaymentPlatform,
  type PaymentRow,
  type ToPayIn,
  type ToPayInFilter,
} from '../../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  shownPage,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';
import { latestGifts } from '../gifts.ts';
import { readSettings } from '../settings.ts';
import { giftsStanding, readAidFacts } from '../standing.ts';
import { paymentsIn } from './list.ts';

const DEPOSIT = 'fundraising.deposit';

export interface DepositParams {
  readonly params: { readonly depositId: string };
}

/** The ways to give whose gifts reach the bank with others, as one amount. */
export async function togetherMethods(tx: Tx): Promise<string[]> {
  const { words } = await readSettings(tx);
  return words.methods.filter((method) => arrivalOf(method) === 'together').map(({ key }) => key);
}

const deposits = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom(`${DEPOSIT} as d`)
    .leftJoin('fundraising.payment_source as s', 's.id', 'd.source_id');

const columns = (query: ReturnType<typeof deposits>) =>
  query.select((eb) => [
    'd.id',
    'd.kind',
    'd.platform',
    'd.source_id',
    's.name as source_name',
    eb.cast<string>('d.arrived_on', 'text').as('arrived_on'),
    'd.amount_minor',
    'd.fee_minor',
    'd.currency',
    'd.reference',
    'd.status',
    'd.listed_at',
    'd.matched_at',
    eb
      .selectFrom('fundraising.payment as p')
      .select((inner) => inner.fn.countAll<string>().as('n'))
      .whereRef('p.deposit_id', '=', 'd.id')
      .where('p.status', '=', 'waiting')
      .as('waiting'),
    eb
      .selectFrom('fundraising.payment as p')
      .select((inner) => inner.fn.countAll<string>().as('n'))
      .whereRef('p.deposit_id', '=', 'd.id')
      .where('p.status', '=', 'recorded')
      .where('p.kind', 'in', [...incomingKinds])
      .as('recorded'),
    eb
      .selectFrom('fundraising.gift as g')
      .select((inner) => inner.fn.countAll<string>().as('n'))
      .whereRef('g.deposit_id', '=', 'd.id')
      .as('handed'),
  ]);

type Listed = Awaited<ReturnType<ReturnType<typeof columns>['execute']>>[number];

const stateOf = (row: Listed): DepositState =>
  row.status === 'coming'
    ? 'coming'
    : row.status === 'failed'
      ? 'failed'
      : row.kind === 'paid_in' || row.matched_at !== null
        ? 'matched'
        : 'open';

const rowOf = (row: Listed): DepositRow => ({
  id: row.id,
  kind: row.kind as DepositKind,
  platform: row.platform as PaymentPlatform | null,
  source: row.source_id === null ? null : { id: row.source_id, name: row.source_name ?? '' },
  arrivedOn: row.arrived_on,
  amountMinor: Number(row.amount_minor),
  currency: currencyOf(row.currency),
  reference: row.reference,
  state: stateOf(row),
  gifts: Number(row.recorded ?? 0) + Number(row.handed ?? 0),
  waiting: Number(row.waiting ?? 0),
});

/** The order the parts are shown in: money in, money out, then the rest. */
const PARTS: readonly DepositPart['kind'][] = [
  'payment',
  'gift_aid',
  'dispute_won',
  'refund',
  'dispute',
  'failure',
  'left_out',
  'other',
  'fee',
  'unlisted',
];

/** How a payout adds up. What the service did not list is a part of its own, so the parts always do. */
export function partsOf(amountMinor: number, payments: readonly PaymentRow[]): DepositPart[] {
  const parts = new Map<DepositPart['kind'], DepositPart>();
  const add = (kind: DepositPart['kind'], amount: number) => {
    const had = parts.get(kind) ?? { kind, count: 0, amountMinor: 0 };
    parts.set(kind, { kind, count: had.count + 1, amountMinor: had.amountMinor + amount });
  };
  for (const payment of payments) {
    add(
      payment.kind === 'payment' && payment.status === 'left_out' ? 'left_out' : payment.kind,
      payment.amountMinor,
    );
    if (payment.feeMinor !== 0) add('fee', -payment.feeMinor);
  }
  const listed = [...parts.values()].reduce((sum, part) => sum + part.amountMinor, 0);
  if (listed !== amountMinor) add('unlisted', amountMinor - listed);
  return PARTS.flatMap((kind) => parts.get(kind) ?? []);
}

export function depositHandlers(deps: FundraisingDependencies) {
  const refuse = (reason: keyof typeof fundraisingRefusals) =>
    deps.refuse(409, fundraisingRefusals[reason]);
  const field = fieldProblem(deps);

  async function listDeposits({
    tx,
    input: { query },
  }: Args<{ query: DepositFilter }>): Promise<DepositList> {
    let found = deposits(tx);
    if (query.show === 'coming' || query.show === 'failed') {
      found = found.where('d.status', '=', query.show);
    } else if (query.show === 'open') {
      found = found
        .where('d.status', '=', 'arrived')
        .where('d.kind', '=', 'payout')
        .where('d.matched_at', 'is', null);
    } else if (query.show === 'matched') {
      found = found.where((eb) =>
        eb.or([eb('d.kind', '=', 'paid_in'), eb('d.matched_at', 'is not', null)]),
      );
    }
    const { total } = await found
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    const page = shownPage(Number(total), query.page, GIFTS_PAGE_SIZE);
    const rows = await columns(found)
      .orderBy('d.arrived_on', 'desc')
      .orderBy('d.id')
      .limit(GIFTS_PAGE_SIZE)
      .offset((page - 1) * GIFTS_PAGE_SIZE)
      .execute();
    return { deposits: rows.map(rowOf), total: Number(total), page, pageSize: GIFTS_PAGE_SIZE };
  }

  /** Why a paying-in stays as it is, or null where it can be undone. */
  async function whyItStays(
    tx: Tx,
    depositId: string,
  ): Promise<'paidInBack' | 'paidInClaimed' | 'paidInSent' | null> {
    const gifts = await fundraisingDb(tx)
      .selectFrom('fundraising.gift')
      .select(['id', 'status'])
      .where('deposit_id', '=', depositId)
      .execute();
    if (gifts.length === 0) return (await deps.sentToAccounts(tx, depositId)) ? 'paidInSent' : null;
    // It came in and went back, and without the paying-in it would only have gone back.
    if (gifts.some(({ status }) => status !== 'recorded')) return 'paidInBack';
    const claimed = await fundraisingDb(tx)
      .selectFrom('fundraising.small_line')
      .select('id')
      .where(
        'gift_id',
        'in',
        gifts.map(({ id }) => id),
      )
      .limit(1)
      .executeTakeFirst();
    // Small donations are claimed only on money that was banked.
    if (claimed !== undefined) return 'paidInClaimed';
    return (await deps.sentToAccounts(tx, depositId)) ? 'paidInSent' : null;
  }

  /** `named` is whether to say who paid what is still waiting, which is for those who record gifts. */
  async function readDeposit(tx: Tx, depositId: string, named = true): Promise<Deposit> {
    const row = await columns(deposits(tx)).where('d.id', '=', depositId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const described = rowOf(row);
    if (described.kind === 'payout') {
      const payments = await paymentsIn(deps, tx, depositId, named);
      return {
        ...described,
        listed: row.listed_at !== null,
        // Until the service has said, nothing is known to be missing.
        parts: row.listed_at === null ? [] : partsOf(described.amountMinor, payments),
        payments,
        handed: [],
        stays: fundraisingRefusals.paidInMistake,
      };
    }
    const gifts = giftsStanding(tx, await readAidFacts(deps, tx)).where(
      'gift.deposit_id',
      '=',
      depositId,
    );
    const handed = await latestGifts(deps, tx, gifts, MAX_PAID_IN);
    const fee = Number(row.fee_minor);
    const why = await whyItStays(tx, depositId);
    return {
      ...described,
      listed: true,
      parts: [
        { kind: 'payment', count: handed.length, amountMinor: described.amountMinor + fee },
        ...(fee === 0 ? [] : [{ kind: 'fee' as const, count: 1, amountMinor: -fee }]),
      ],
      payments: [],
      handed,
      stays: why === null ? null : fundraisingRefusals[why],
    };
  }

  const getDeposit = ({ tx, context, input }: Args<DepositParams>): Promise<Deposit> =>
    readDeposit(
      tx,
      input.params.depositId,
      context.membership.permissions.has('fundraising.gifts.manage'),
    );

  /** What a giving site's file says of some gifts it brought in, where no payout has them yet. */
  async function broughtBySites(tx: Tx, giftIds: readonly string[]): Promise<ToPayIn['fromSites']> {
    if (giftIds.length === 0) return [];
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.payment as p')
      .leftJoin('fundraising.payment as aid', (join) =>
        join
          .onRef('aid.platform', '=', 'p.platform')
          .onRef('aid.payment_ref', '=', 'p.external_id')
          .on('aid.kind', '=', 'gift_aid')
          .on('aid.deposit_id', 'is', null),
      )
      .select((eb) => [
        'p.gift_id',
        'p.platform',
        'p.fee_minor',
        eb.fn.sum<string | null>('aid.amount_minor').as('gift_aid'),
      ])
      .where('p.gift_id', 'in', [...giftIds])
      .where('p.kind', '=', 'payment')
      .where('p.source_id', 'is', null)
      .where('p.deposit_id', 'is', null)
      .groupBy(['p.id', 'p.gift_id', 'p.platform', 'p.fee_minor'])
      .orderBy('p.id')
      .execute();
    return rows.flatMap((row) =>
      row.gift_id === null
        ? []
        : [
            {
              giftId: row.gift_id,
              platform: row.platform as PaymentPlatform,
              feeMinor: Number(row.fee_minor),
              giftAidMinor: Number(row.gift_aid ?? 0),
            },
          ],
    );
  }

  async function listToPayIn({
    tx,
    input: { query },
  }: Args<{ query: ToPayInFilter }>): Promise<ToPayIn> {
    const today = await deps.today(tx);
    const recent = daysAfter(today, -PAY_IN_DAYS);
    const { smallDonations } = await readSettings(tx);
    const oldest = taxYearDays(openTaxYears(today).at(-1) ?? taxYearOf(today)).startsOn;
    const since = recent;
    const small =
      smallDonations.on && smallDonations.methods.length > 0 && oldest < recent
        ? { since: oldest, methods: smallDonations.methods }
        : null;
    const smallSince = small?.since ?? null;
    const methods = await togetherMethods(tx);
    if (methods.length === 0)
      return { gifts: [], fromSites: [], since, smallSince, more: false, older: 0 };
    const leftOver = await leftOfPaidIn(tx);
    let gifts = giftsStanding(tx, await readAidFacts(deps, tx))
      .where('gift.status', '=', 'recorded')
      .where('gift.method_key', 'in', methods)
      .where('gift.deposit_id', 'is', null)
      .where((eb) => eb('gift.id', 'not in', paidGifts(tx)));
    if (leftOver.size > 0) gifts = gifts.where('gift.id', 'not in', [...leftOver]);
    let older = 0;
    if (query.all !== 'yes') {
      let before = gifts.where('gift.received_on', '<', since);
      if (small === null) gifts = gifts.where('gift.received_on', '>=', since);
      else {
        // Small donations are listed for as long as they can still be claimed on.
        before = before.where((eb) =>
          eb.or([
            eb('gift.received_on', '<', small.since),
            eb('gift.method_key', 'not in', small.methods),
          ]),
        );
        gifts = gifts.where((eb) =>
          eb.or([
            eb('gift.received_on', '>=', since),
            eb.and([
              eb('gift.received_on', '>=', small.since),
              eb('gift.method_key', 'in', small.methods),
            ]),
          ]),
        );
      }
      const { n } = await before
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      older = Number(n);
    }
    const rows = await latestGifts(deps, tx, gifts, MAX_PAID_IN + 1);
    const shown = rows.slice(0, MAX_PAID_IN);
    return {
      gifts: shown,
      fromSites: await broughtBySites(
        tx,
        shown.map(({ id }) => id),
      ),
      since,
      smallSince,
      more: rows.length > MAX_PAID_IN,
      older,
    };
  }

  async function payIn({
    tx,
    context,
    input: { body },
  }: Args<{ body: PaidInInput }>): Promise<Deposit> {
    if (body.arrivedOn > (await deps.today(tx))) {
      throw field('arrivedOn', fundraisingMessages.paidInOn);
    }
    const db = fundraisingDb(tx);
    const gifts = await db
      .selectFrom('fundraising.gift as g')
      .select(['g.id', 'g.amount_minor', 'g.currency', 'g.status', 'g.deposit_id'])
      .where('g.id', 'in', body.giftIds)
      .orderBy('g.id')
      .forUpdate('g')
      .execute();
    if (gifts.length !== body.giftIds.length || gifts.some(({ status }) => status !== 'recorded')) {
      throw field('giftIds', fundraisingMessages.paidInGifts);
    }
    // Asked only now the gifts are held, so a payment matched to one a moment ago counts.
    const paid = await paidGifts(tx).where('p.gift_id', 'in', body.giftIds).execute();
    const leftOver = await leftOfPaidIn(tx);
    if (
      paid.length > 0 ||
      gifts.some((gift) => gift.deposit_id !== null || leftOver.has(gift.id))
    ) {
      throw refuse('paidInTaken');
    }
    const [currency, ...others] = new Set(gifts.map((gift) => gift.currency));
    if (currency === undefined || others.length > 0) throw refuse('paidInCurrency');
    const amount = gifts.reduce((sum, gift) => sum + Number(gift.amount_minor), 0) - body.feeMinor;
    if (amount <= 0) throw field('feeMinor', fundraisingMessages.paidInFee);
    const { id } = await db
      .insertInto(DEPOSIT)
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        kind: 'paid_in',
        arrived_on: body.arrivedOn,
        amount_minor: amount,
        fee_minor: body.feeMinor,
        currency,
        reference: body.reference,
        status: 'arrived',
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .updateTable('fundraising.gift')
      .set({ deposit_id: id, updated_by: context.membership.id })
      .where('id', 'in', body.giftIds)
      .execute();
    await context.audit.record({
      action: 'fundraising.deposit.paid_in',
      entityId: id,
      changes: {
        [`${DEPOSIT}.arrived_on`]: { after: body.arrivedOn },
        [`${DEPOSIT}.amount_minor`]: { after: amount },
        [`${DEPOSIT}.currency`]: { after: currency },
      },
    });
    return readDeposit(tx, id);
  }

  async function undoPayIn({ tx, context, input }: Args<DepositParams>): Promise<undefined> {
    const { depositId } = input.params;
    const db = fundraisingDb(tx);
    const row = await db
      .selectFrom(DEPOSIT)
      .select(['kind', 'amount_minor'])
      .where('id', '=', depositId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.kind !== 'paid_in') throw refuse('paidInMistake');
    // Nobody takes one out, or claims on it, between looking and undoing.
    await db
      .selectFrom('fundraising.gift')
      .select('id')
      .where('deposit_id', '=', depositId)
      .orderBy('id')
      .forUpdate()
      .execute();
    const why = await whyItStays(tx, depositId);
    if (why !== null) throw refuse(why);
    await db
      .updateTable('fundraising.gift')
      .set({ deposit_id: null, updated_by: context.membership.id })
      .where('deposit_id', '=', depositId)
      .execute();
    await db.deleteFrom(DEPOSIT).where('id', '=', depositId).execute();
    await context.audit.record({
      action: 'fundraising.deposit.undone',
      entityId: depositId,
      changes: { [`${DEPOSIT}.amount_minor`]: { before: Number(row.amount_minor) } },
    });
    return undefined;
  }

  return { listDeposits, getDeposit, readDeposit, listToPayIn, payIn, undoPayIn };
}

/**
 * What was left of gifts that were paid in before part of them went back. That
 * money is in the bank already, on the slip the whole gift was on.
 */
async function leftOfPaidIn(tx: Tx): Promise<ReadonlySet<string>> {
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.gift as g')
    .innerJoin('fundraising.gift as was', 'was.id', 'g.replaces_id')
    .select(['g.id', 'was.id as was_id', 'was.deposit_id'])
    .execute();
  const before = new Map(rows.map((row) => [row.id, row]));
  const banked = (id: string): boolean => {
    const row = before.get(id);
    return row !== undefined && (row.deposit_id !== null || banked(row.was_id));
  };
  return new Set(rows.flatMap(({ id }) => (banked(id) ? [id] : [])));
}

/**
 * The gifts a payout brings to the bank. One from a file that names no payout
 * is paid in by hand, because nothing else says when it arrived.
 */
export const paidGifts = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.payment as p')
    .select('p.gift_id')
    .where('p.gift_id', 'is not', null)
    .where('p.kind', 'in', [...incomingKinds])
    .where((eb) => eb.or([eb('p.source_id', 'is not', null), eb('p.deposit_id', 'is not', null)]));
