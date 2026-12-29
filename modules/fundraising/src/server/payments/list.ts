// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments as the console shows them: what waits, whose each probably is,
// and what money that went back does to the gift it was.

import { currencyOf } from '@pixel-scientists/domain/platform';

import {
  PAYMENTS_PAGE_SIZE,
  type MatchPayment,
  type PaymentFilter,
  type PaymentKind,
  type PaymentList,
  type PaymentPlatform,
  type PaymentRow,
  type PaymentStatus,
} from '../../contracts/index.ts';
import {
  fundraisingDb,
  pattern,
  present,
  shownPage,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';
import { campaignNames, fundNames, namedOf } from '../gifts.ts';
import { asWork, decideHandlers } from './decide.ts';
import { briefGifts, matchPayments, readReturns } from './match.ts';

const listed = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.payment as p')
    .leftJoin('fundraising.payment_source as s', 's.id', 'p.source_id')
    .leftJoin('fundraising.gift_import as i', 'i.id', 'p.import_id')
    .leftJoin('fundraising.deposit as d', 'd.id', 'p.deposit_id');

const columns = (query: ReturnType<typeof listed>) =>
  query.select((eb) => [
    'p.id',
    'p.platform',
    'p.source_id',
    'p.import_id',
    'p.kind',
    'p.external_id',
    'p.payment_ref',
    'p.payer_ref',
    eb.cast<string>('p.taken_on', 'text').as('taken_on'),
    'p.amount_minor',
    'p.fee_minor',
    'p.currency',
    'p.payer_name',
    'p.payer_email',
    'p.detail',
    'p.status',
    'p.gift_id',
    'p.deposit_id',
    eb.cast<string | null>('d.arrived_on', 'text').as('arrived_on'),
    'd.status as deposit_status',
    's.name as source_name',
    eb.cast<string | null>('s.start_on', 'text').as('start_on'),
    eb.fn.coalesce('s.campaign_id', 'i.campaign_id').as('campaign_id'),
    eb.fn.coalesce('s.fund_id', 'i.fund_id').as('fund_id'),
  ]);

type Listed = Awaited<ReturnType<ReturnType<typeof columns>['execute']>>[number];

export async function describePayments(
  deps: FundraisingDependencies,
  tx: Tx,
  rows: readonly Listed[],
  /** Whether to say who paid, which is for those who record gifts. */
  named = true,
): Promise<PaymentRow[]> {
  if (rows.length === 0) return [];
  const waiting = named
    ? rows.filter(({ status }) => status === 'waiting').map((row) => asWork(row))
    : [];
  const matches = await matchPayments(deps, tx, waiting);
  const returns = await readReturns(
    tx,
    waiting.filter(({ id }) => !matches.has(id)),
  );
  const gifts = await briefGifts(deps, tx, [
    ...rows.map((row) => row.gift_id),
    ...[...returns.values()].map(({ giftId }) => giftId),
  ]);
  const giftOf = (id: string | null) => (id === null ? null : (gifts.get(id) ?? null));
  const campaigns = await campaignNames(
    tx,
    rows.map((row) => row.campaign_id),
  );
  const funds = await fundNames(
    deps,
    tx,
    rows.map((row) => row.fund_id),
  );
  return rows.map((row) => {
    const match = matches.get(row.id);
    const back = returns.get(row.id);
    return {
      id: row.id,
      platform: row.platform as PaymentPlatform,
      source: row.source_id === null ? null : { id: row.source_id, name: row.source_name ?? '' },
      kind: row.kind as PaymentKind,
      status: row.status as PaymentStatus,
      takenOn: row.taken_on,
      amountMinor: Number(row.amount_minor),
      feeMinor: Number(row.fee_minor),
      currency: currencyOf(row.currency),
      payerName: named ? row.payer_name : '',
      payerEmail: named ? row.payer_email : '',
      detail: named ? row.detail : '',
      reference: row.external_id,
      gift: giftOf(row.gift_id),
      payout:
        row.deposit_id === null || row.arrived_on === null || row.deposit_status === 'failed'
          ? null
          : { id: row.deposit_id, on: row.arrived_on, coming: row.deposit_status === 'coming' },
      beforeStart: row.kind === 'payment' && row.start_on !== null && row.taken_on < row.start_on,
      match:
        match === undefined
          ? null
          : {
              ...match,
              campaign: namedOf(campaigns, row.campaign_id),
              fund: namedOf(funds, row.fund_id),
            },
      back:
        back === undefined
          ? null
          : {
              effect: back.effect,
              gift: giftOf(back.giftId),
              leftMinor: back.leftMinor,
              claimed: back.claimed,
            },
    };
  });
}

/** The payments in one deposit, latest first. */
export async function paymentsIn(
  deps: FundraisingDependencies,
  tx: Tx,
  depositId: string,
  named: boolean,
): Promise<PaymentRow[]> {
  return describePayments(
    deps,
    tx,
    await columns(listed(tx))
      .where('p.deposit_id', '=', depositId)
      .orderBy('p.taken_on', 'desc')
      .orderBy('p.id')
      .execute(),
    named,
  );
}

export function paymentListHandlers(deps: FundraisingDependencies) {
  const { matchTo, bringBack, ...decide } = decideHandlers(deps);

  async function readPayment(tx: Tx, paymentId: string): Promise<PaymentRow> {
    const [row] = await describePayments(
      deps,
      tx,
      await columns(listed(tx)).where('p.id', '=', paymentId).execute(),
    );
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function listPayments({
    tx,
    input: { query },
  }: Args<{ query: PaymentFilter }>): Promise<PaymentList> {
    let found = listed(tx);
    if (query.show !== 'all') found = found.where('p.status', '=', query.show);
    if (query.source !== undefined) found = found.where('p.source_id', '=', query.source);
    if (query.payout !== undefined) found = found.where('p.deposit_id', '=', query.payout);
    if (query.q !== '') {
      const words = pattern(query.q);
      const donors = present(await deps.search(tx, query.q));
      found = found.where((eb) =>
        eb.or([
          eb('p.payer_name', 'ilike', words),
          eb('p.payer_email', 'ilike', words),
          eb('p.detail', 'ilike', words),
          eb('p.external_id', 'ilike', words),
          ...(donors.length === 0
            ? []
            : [
                eb(
                  'p.gift_id',
                  'in',
                  fundraisingDb(tx)
                    .selectFrom('fundraising.gift')
                    .select('id')
                    .where('donor_party_id', 'in', donors),
                ),
              ]),
        ]),
      );
    }
    const { total } = await found
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    const page = shownPage(Number(total), query.page, PAYMENTS_PAGE_SIZE);
    const rows = await columns(found)
      .orderBy('p.taken_on', 'desc')
      .orderBy('p.id')
      .limit(PAYMENTS_PAGE_SIZE)
      .offset((page - 1) * PAYMENTS_PAGE_SIZE)
      .execute();
    const source = await fundraisingDb(tx)
      .selectFrom('fundraising.payment_source')
      .select('id')
      .limit(1)
      .executeTakeFirst();
    return {
      payments: await describePayments(deps, tx, rows),
      total: Number(total),
      page,
      pageSize: PAYMENTS_PAGE_SIZE,
      connected: source !== undefined || Number(total) > 0,
    };
  }

  async function matchPayment(
    args: Args<{ readonly params: { readonly paymentId: string }; readonly body: MatchPayment }>,
  ): Promise<PaymentRow> {
    await matchTo(args);
    return readPayment(args.tx, args.input.params.paymentId);
  }

  async function bringPaymentBack(
    args: Args<{ readonly params: { readonly paymentId: string } }>,
  ): Promise<PaymentRow> {
    await bringBack(args);
    return readPayment(args.tx, args.input.params.paymentId);
  }

  return { ...decide, listPayments, matchPayment, bringPaymentBack };
}
