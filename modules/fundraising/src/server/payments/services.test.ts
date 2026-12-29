// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fairfold makes of each service's answers. The answers are written
// from the services' published descriptions, not copied from an account.

import { describe, expect, it } from 'vitest';

import { minorOf } from './amounts.ts';
import { gocardlessClient } from './gocardless.ts';
import { paypalClient, paypalEntry, paypalPayout } from './paypal.ts';
import { askService, halving, ServiceFailure, type Missing, type ServiceKey } from './service.ts';
import { stripeClient, stripeEntry } from './stripe.ts';

const key: ServiceKey = { accountName: 'app-1', secret: 'sealed-elsewhere', practice: false };
const day = (value: string) => new Date(`${value}T00:00:00Z`);
const seconds = (value: string) => day(value).getTime() / 1000;
/** Nothing has been read before. */
const none: Missing = (ids) => Promise.resolve(new Set(ids));
const butNot =
  (...known: string[]): Missing =>
  (ids) =>
    Promise.resolve(new Set(ids.filter((id) => !known.includes(id))));

type Sent = { readonly url: URL; readonly init: RequestInit | undefined };

/** A service that answers by path, and remembers what it was asked. */
function standIn(answers: (sent: Sent) => unknown) {
  const sent: Sent[] = [];
  const send: typeof fetch = (input, init) => {
    const one = { url: new URL(input as string), init };
    sent.push(one);
    const answer = answers(one);
    return Promise.resolve(answer instanceof Response ? answer : Response.json(answer));
  };
  return { send, sent };
}

const failure = async (work: Promise<unknown>): Promise<ServiceFailure> => {
  const reason: unknown = await work.then(
    () => undefined,
    (error: unknown) => error,
  );
  if (!(reason instanceof ServiceFailure)) throw new Error('It did not fail as a service does.');
  return reason;
};

describe('an amount as a service writes it', () => {
  it('is read in the minor units of its currency', () => {
    expect(minorOf('12.5', 'GBP')).toBe(1250);
    expect(minorOf('-0.30', 'GBP')).toBe(-30);
    expect(minorOf('1200', 'JPY')).toBe(1200);
    expect(Object.is(minorOf('-0.00', 'GBP'), 0)).toBe(true);
  });

  it('is refused rather than rounded', () => {
    expect(minorOf('1.005', 'GBP')).toBeNull();
    expect(minorOf('1,200.00', 'GBP')).toBeNull();
    expect(minorOf('5.00', 'XXX')).toBeNull();
  });
});

describe('a service that says no', () => {
  const ask = (answer: Response | Error) =>
    failure(
      askService(
        () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)),
        { safeParse: () => ({ success: false }) },
        new URL('https://api.example.com/'),
        {},
      ),
    );

  it('stops the connection only where a person has to put it right', async () => {
    expect(await ask(new Response('', { status: 401 }))).toMatchObject({
      problem: 'key_refused',
      then: 'stops',
    });
    expect(await ask(new Response('', { status: 403 }))).toMatchObject({
      problem: 'not_allowed',
      then: 'stops',
    });
    expect(await ask(new Response('', { status: 503 }))).toMatchObject({
      problem: 'unreachable',
      then: 'later',
    });
    expect(await ask(new Error('no route'))).toMatchObject({
      problem: 'unreachable',
      then: 'later',
    });
    expect(await ask(Response.json({ odd: true }))).toMatchObject({
      problem: 'unreadable',
      then: 'later',
    });
  });

  it('is asked for less where its answer is too large to take', async () => {
    const tooLarge = new TypeError('fetch failed', {
      cause: Object.assign(new Error('too large'), { code: 'body_too_large' }),
    });
    expect(await ask(tooLarge)).toMatchObject({ problem: 'too_much' });
    const sizes: number[] = [];
    const got = await halving(40, (size) => {
      sizes.push(size);
      return size > 10
        ? Promise.reject(new ServiceFailure('too_much', 'later'))
        : Promise.resolve(size);
    });
    expect([got, sizes]).toEqual([10, [40, 20, 10]]);
    expect(
      await failure(halving(2, () => Promise.reject(new ServiceFailure('too_much', 'later')))),
    ).toMatchObject({ problem: 'too_much' });
  });

  it('is waited for as long as it asks', async () => {
    const busy = new Response('', { status: 429, headers: { 'retry-after': '7' } });
    expect(await ask(busy)).toMatchObject({ problem: 'busy', then: 'later', waitSeconds: 7 });
    expect(await ask(new Response('', { status: 429 }))).toMatchObject({ waitSeconds: 60 });
  });
});

describe('Stripe', () => {
  const charge = {
    id: 'txn_1',
    type: 'charge',
    reporting_category: 'charge',
    amount: 2000,
    fee: 50,
    net: 1950,
    currency: 'gbp',
    created: seconds('2026-12-01'),
    description: 'Winter appeal',
    source: {
      id: 'ch_1',
      object: 'charge',
      customer: 'cus_1',
      billing_details: { name: 'Ada  Morgan', email: 'ada@example.org' },
    },
  };

  it('says who gave, what they gave before the fee, and the payment it was', () => {
    expect(stripeEntry(charge)).toEqual({
      externalId: 'txn_1',
      kind: 'payment',
      paymentRef: 'ch_1',
      payerRef: 'cus_1',
      takenAt: day('2026-12-01'),
      amountMinor: 2000,
      feeMinor: 50,
      currency: 'GBP',
      payerName: 'Ada Morgan',
      payerEmail: 'ada@example.org',
      detail: 'Winter appeal',
    });
  });

  it('says who gave from the customer, where a monthly payment does not', () => {
    const source = {
      id: 'ch_1',
      billing_details: { name: null, email: null },
      customer: { id: 'cus_1', name: 'Ada Morgan', email: 'ada@example.org' },
    };
    expect(stripeEntry({ ...charge, source })).toMatchObject({
      payerRef: 'cus_1',
      payerName: 'Ada Morgan',
      payerEmail: 'ada@example.org',
    });
  });

  it.each([
    [403, 'and never asks for them again, because the key may not see them', 3],
    [400, 'and asks for them again on the next page', 4],
  ])('is read without its customers after a %i, %s', async (status, _, asked) => {
    const { send, sent } = standIn(({ url }) =>
      url.searchParams.getAll('expand[]').includes('data.source.customer')
        ? new Response('{}', { status })
        : { data: [charge], has_more: false },
    );
    const client = stripeClient({ key, fetch: send });
    expect((await client.read(day('2026-12-01'), day('2026-12-02'), none)).entries).toHaveLength(1);
    await client.read(day('2026-12-02'), day('2026-12-03'), none);
    expect(sent).toHaveLength(asked);
  });

  it('ties a refund and a disputed card to the payment they are about', () => {
    const back = { ...charge, amount: -2000, fee: 0, net: -2000 };
    expect(
      stripeEntry({ ...back, type: 'refund', source: { id: 're_1', charge: 'ch_1' } }),
    ).toMatchObject({ kind: 'refund', paymentRef: 'ch_1', payerName: '', payerEmail: '' });
    const dispute = { ...back, type: 'adjustment', source: { id: 'dp_1', charge: { id: 'ch_1' } } };
    expect(stripeEntry({ ...dispute, reporting_category: 'dispute' })).toMatchObject({
      kind: 'dispute',
      paymentRef: 'ch_1',
    });
    expect(
      stripeEntry({ ...dispute, amount: 2000, reporting_category: 'dispute_reversal' }),
    ).toMatchObject({ kind: 'dispute_won', paymentRef: 'ch_1' });
  });

  it('leaves out the payout itself, and never takes something it does not know for a gift', () => {
    expect(stripeEntry({ ...charge, type: 'payout', amount: -1950 })).toBeNull();
    expect(stripeEntry({ ...charge, type: 'something_new' })).toMatchObject({ kind: 'other' });
  });

  it('reads every page, with the key in a header and nowhere else', async () => {
    const { send, sent } = standIn(({ url }) =>
      url.searchParams.has('starting_after')
        ? { data: [{ ...charge, id: 'txn_2' }], has_more: false }
        : { data: [charge], has_more: true },
    );
    const read = await stripeClient({ key, fetch: send }).read(
      day('2026-12-01'),
      day('2026-12-02'),
      none,
    );
    expect(read.entries.map(({ externalId }) => externalId)).toEqual(['txn_1', 'txn_2']);
    expect(sent.map(({ init }) => init?.method ?? 'GET')).toEqual(['GET', 'GET']);
    expect(sent[1]?.url.searchParams.get('starting_after')).toBe('txn_1');
    expect(sent.some(({ url }) => url.href.includes(key.secret))).toBe(false);
    expect(new Headers(sent[0]?.init?.headers).get('authorization')).toBe(`Bearer ${key.secret}`);
  });

  it('says what is in a payout once Stripe has worked it out', async () => {
    const payout = {
      id: 'po_1',
      amount: 1950,
      arrival_date: seconds('2026-12-04'),
      automatic: true,
      created: seconds('2026-12-02'),
      currency: 'gbp',
      status: 'paid',
      reconciliation_status: 'completed',
    };
    const contents = (change: object) => {
      const { send } = standIn(({ url }) =>
        url.pathname.endsWith('/po_1')
          ? { ...payout, ...change }
          : { data: [{ ...charge, type: 'payout', amount: -1950 }, charge], has_more: false },
      );
      return stripeClient({ key, fetch: send }).contents('po_1', none);
    };
    expect(await contents({})).toMatchObject({ ids: ['txn_1'], entries: [{ kind: 'payment' }] });
    expect(await contents({ reconciliation_status: 'in_progress' })).toBeNull();
    expect(await contents({ automatic: false })).toBe('not_said');
  });
});

describe('PayPal', () => {
  const info = {
    transaction_id: '8AB12345CD678901E',
    transaction_event_code: 'T0013',
    transaction_initiation_date: '2026-12-01T09:30:00+0000',
    transaction_amount: { currency_code: 'GBP', value: '25.00' },
    fee_amount: { currency_code: 'GBP', value: '-0.65' },
    transaction_status: 'S',
    transaction_subject: 'Winter appeal',
  };
  const payer = {
    email_address: 'ada@example.org',
    payer_name: { given_name: 'Ada', surname: 'Morgan' },
  };
  const entry = (change: object) =>
    paypalEntry({ transaction_info: { ...info, ...change }, payer_info: payer });

  it('says who gave and what PayPal kept', () => {
    expect(entry({})).toMatchObject({
      kind: 'payment',
      paymentRef: info.transaction_id,
      amountMinor: 2500,
      feeMinor: 65,
      payerName: 'Ada Morgan',
      payerEmail: 'ada@example.org',
      detail: 'Winter appeal',
    });
  });

  it('gives back the fee with a refund, and ties it to the payment', () => {
    expect(
      entry({
        transaction_id: 'R1',
        paypal_reference_id: info.transaction_id,
        transaction_event_code: 'T1107',
        transaction_amount: { currency_code: 'GBP', value: '-25.00' },
        fee_amount: { currency_code: 'GBP', value: '0.65' },
      }),
    ).toMatchObject({
      kind: 'refund',
      paymentRef: info.transaction_id,
      amountMinor: -2500,
      feeMinor: -65,
    });
  });

  it('waits for a payment that has not cleared', () => {
    expect(entry({ transaction_status: 'P' })).toBeNull();
  });

  it('leaves out money in a currency Fairfold does not know', () => {
    const roubles = { transaction_amount: { currency_code: 'RUB', value: '25.00' } };
    expect(entry(roubles)).toBeNull();
    expect(
      paypalPayout({ transaction_info: { ...info, ...roubles, transaction_event_code: 'T0400' } }),
    ).toBeNull();
  });

  const search = (answers: (url: URL) => unknown, scope?: string) =>
    paypalClient({
      key,
      fetch: standIn(({ url }) =>
        url.pathname.endsWith('/token') ? { access_token: 'for-a-while', scope } : answers(url),
      ).send,
    }).read(day('2026-12-01'), day('2026-12-08'), none);

  it('says since when a payment has been waiting to clear', async () => {
    const waiting = { ...info, transaction_id: 'P1', transaction_status: 'P' };
    const read = await search(() => ({
      transaction_details: [{ transaction_info: info }, { transaction_info: waiting }],
      total_pages: 1,
    }));
    expect(read.entries).toHaveLength(1);
    expect(read.pendingSince).toEqual(new Date(info.transaction_initiation_date));
  });

  it('asks about fewer days where it is refused a week, and says how far it got', async () => {
    const read = await search((url) => {
      const span = (name: string) => Date.parse(url.searchParams.get(name) ?? '');
      return span('end_date') - span('start_date') > 4 * 86_400_000
        ? new Response('{}', { status: 400 })
        : { transaction_details: [{ transaction_info: info }], total_pages: 1 };
    });
    expect(read.entries).toHaveLength(1);
    expect(read.reached).toEqual(new Date('2026-12-04T12:00:00Z'));
  });

  it('is not used with an app that may not search transactions', async () => {
    const nothing = () => ({ transaction_details: [], total_pages: 0 });
    const may = 'https://uri.paypal.com/services/reporting/search/read';
    expect(await failure(search(nothing, 'openid'))).toMatchObject({ problem: 'not_allowed' });
    expect(await search(nothing, `openid ${may}`)).toMatchObject({ entries: [] });
  });

  it('takes a withdrawal for a payout and not a gift', () => {
    const out = {
      transaction_info: {
        ...info,
        transaction_event_code: 'T0400',
        transaction_amount: { currency_code: 'GBP', value: '-24.35' },
      },
    };
    expect(paypalEntry(out)).toBeNull();
    expect(paypalPayout(out)).toMatchObject({ amountMinor: 2435, status: 'arrived' });
  });

  it('signs in once, and against the practice service for a practice account', async () => {
    const { send, sent } = standIn(({ url }) =>
      url.pathname.endsWith('/token')
        ? { access_token: 'for-a-while' }
        : { transaction_details: [{ transaction_info: info, payer_info: payer }], total_pages: 2 },
    );
    const client = paypalClient({ key: { ...key, practice: true }, fetch: send });
    const read = await client.read(day('2026-12-01'), day('2026-12-02'), none);
    expect(read.entries).toHaveLength(2);
    expect(sent.map(({ url }) => url.pathname)).toEqual([
      '/v1/oauth2/token',
      '/v1/reporting/transactions',
      '/v1/reporting/transactions',
    ]);
    expect(new Set(sent.map(({ url }) => url.host))).toEqual(new Set(['api-m.sandbox.paypal.com']));
  });
});

describe('GoCardless', () => {
  const payment = (id: string) => ({
    id,
    amount: 1000,
    charge_date: '2026-12-01',
    currency: 'GBP',
    description: 'Monthly gift',
    status: 'confirmed',
    links: { mandate: 'MD1' },
  });
  const event = (id: string, action: string, on: string) => ({
    id: `EV-${id}-${action}`,
    action,
    created_at: `${on}T10:00:00.000Z`,
    links: { payment: id },
  });
  const people = {
    '/mandates/MD1': { mandates: { id: 'MD1', links: { customer: 'CU1' } } },
    '/customers/CU1': {
      customers: { id: 'CU1', given_name: 'Ada', family_name: 'Morgan', email: 'ada@example.org' },
    },
  };
  const service = (answers: Readonly<Record<string, unknown>>) =>
    standIn(({ url }) => {
      const known: Readonly<Record<string, unknown>> = { ...people, ...answers };
      const about = `${url.pathname}?${url.searchParams.get('resource_type') ?? ''}`;
      return known[about] ?? known[url.pathname] ?? new Response('', { status: 404 });
    });
  const read = (happened: readonly object[], missing: Missing, refunds: readonly object[] = []) => {
    const { send, sent } = service({
      '/events?payments': {
        events: happened,
        linked: { payments: [payment('PM1'), payment('PM2')] },
      },
      '/events?refunds': { events: refunds },
      '/refunds/RF1': {
        refunds: {
          id: 'RF1',
          amount: 400,
          created_at: '2026-12-05T09:00:00.000Z',
          currency: 'GBP',
          links: { payment: 'PM1', mandate: 'MD1' },
        },
      },
    });
    const client = gocardlessClient({ key, fetch: send });
    return client
      .read(day('2026-12-01'), day('2026-12-08'), missing)
      .then(({ entries }) => ({ entries, sent }));
  };

  it('counts a payment once it is confirmed, whose it was, and once only', async () => {
    const { entries, sent } = await read(
      [
        event('PM1', 'paid_out', '2026-12-04'),
        event('PM1', 'confirmed', '2026-12-02'),
        event('PM2', 'confirmed', '2026-12-02'),
      ],
      none,
    );
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      externalId: 'PM1',
      kind: 'payment',
      payerRef: 'MD1',
      amountMinor: 1000,
      payerName: 'Ada Morgan',
      payerEmail: 'ada@example.org',
      detail: 'Monthly gift',
    });
    expect(sent.filter(({ url }) => url.pathname === '/customers/CU1')).toHaveLength(1);
  });

  it('says nothing of one that failed before it ever came in', async () => {
    const { entries } = await read([event('PM1', 'failed', '2026-12-02')], none);
    expect(entries).toEqual([]);
  });

  it('takes money back where a payment it had already counted fails or is claimed back', async () => {
    const { entries } = await read(
      [event('PM1', 'failed', '2026-12-03'), event('PM2', 'charged_back', '2026-12-03')],
      butNot('PM1', 'PM2'),
    );
    expect(entries).toMatchObject([
      { externalId: 'PM1:failed', kind: 'failure', paymentRef: 'PM1', amountMinor: -1000 },
      { externalId: 'PM2:charged_back', kind: 'dispute', paymentRef: 'PM2', amountMinor: -1000 },
    ]);
  });

  it('counts one that failed late and then came in after all', async () => {
    const happened = [
      event('PM1', 'confirmed', '2026-12-02'),
      event('PM1', 'failed', '2026-12-03'),
      event('PM1', 'confirmed', '2026-12-06'),
      event('PM1', 'paid_out', '2026-12-07'),
    ];
    const ids = ['PM1', 'PM1:failed', 'PM1:2'];
    expect((await read(happened, none)).entries).toMatchObject(
      [1000, -1000, 1000].map((amountMinor, index) => ({ externalId: ids[index], amountMinor })),
    );
    // Its failure was read some weeks before.
    const later = await read(happened.slice(2), butNot('PM1', 'PM1:failed'));
    expect(later.entries).toMatchObject([{ externalId: 'PM1:2', kind: 'payment' }]);
    // Reading the same days again finds nothing new.
    const again = await read(happened, butNot(...ids));
    expect(again.entries.map(({ externalId }) => externalId)).toEqual(['PM1:failed']);
  });

  it('takes a payment from somebody who was removed since, without their name', async () => {
    const { send } = service({
      '/events?payments': {
        events: [event('PM3', 'confirmed', '2026-12-02')],
        linked: { payments: [{ ...payment('PM3'), links: { mandate: 'MD-GONE' } }] },
      },
      '/events?refunds': { events: [] },
    });
    const { entries } = await gocardlessClient({ key, fetch: send }).read(
      day('2026-12-01'),
      day('2026-12-08'),
      none,
    );
    expect(entries).toMatchObject([{ externalId: 'PM3', payerName: '', amountMinor: 1000 }]);
  });

  it('looks up only so many people at once, and starts there the next time', async () => {
    const many = Array.from({ length: 60 }, (_, index) => `PX${String(100 + index)}`);
    const { send } = service({
      '/events?payments': {
        events: many.map((id) => event(id, 'confirmed', '2026-12-02')),
        linked: { payments: many.map((id) => ({ ...payment(id), links: { mandate: `M-${id}` } })) },
      },
      '/events?refunds': { events: [] },
    });
    const kept: string[] = [];
    const reads = async () => {
      const got = await gocardlessClient({ key, fetch: send }).read(
        day('2026-12-01'),
        day('2026-12-08'),
        butNot(...kept),
      );
      kept.push(...got.entries.map(({ externalId }) => externalId));
      return got.reached;
    };
    expect(await reads()).toEqual(new Date('2026-12-02T10:00:00Z'));
    expect(await reads()).toBeUndefined();
    expect(kept.toSorted()).toEqual(many);
  });

  it('finds a payout that came to nothing, which its list leaves out', async () => {
    const paidOut = (id: string, action: string, on: string, payout: string) => ({
      ...event(id, action, on),
      links: { payment: id, payout },
    });
    const payout = { created_at: '2026-12-05T00:00:00.000Z', currency: 'GBP', status: 'paid' };
    const { send, sent } = service({
      '/events?payments': {
        events: [
          event('PM1', 'confirmed', '2026-12-02'),
          paidOut('PM1', 'paid_out', '2026-12-05', 'PO-BELOW'),
          event('PM1', 'charged_back', '2026-12-04'),
          paidOut('PM1', 'chargeback_settled', '2026-12-05', 'PO-BELOW'),
          paidOut('PM2', 'paid_out', '2026-12-05', 'PO-USUAL'),
          paidOut('PM2', 'paid_out', '2026-12-05', 'PO-GONE'),
        ],
        linked: { payments: [payment('PM1'), payment('PM2')] },
      },
      '/events?refunds': { events: [] },
      '/payouts/PO-BELOW': {
        payouts: {
          ...payout,
          id: 'PO-BELOW',
          amount: -49,
          arrival_date: null,
          reference: 'UNPAID',
        },
      },
      '/payouts/PO-USUAL': {
        payouts: { ...payout, id: 'PO-USUAL', amount: 980, arrival_date: '2026-12-07' },
      },
    });
    const got = await gocardlessClient({ key, fetch: send }).read(
      day('2026-12-01'),
      day('2026-12-08'),
      none,
    );
    // Its 49p is not on any bank statement: a later payout is that much smaller.
    expect(got.payouts).toEqual([
      {
        externalId: 'PO-BELOW',
        madeAt: day('2026-12-05'),
        arrivesOn: '2026-12-05',
        amountMinor: 0,
        currency: 'GBP',
        reference: 'UNPAID',
        status: 'arrived',
      },
    ]);
    expect(sent.filter(({ url }) => url.pathname === '/payouts/PO-BELOW')).toHaveLength(1);
  });

  // As its sandbox tells it: a refund is created, paid, fails, and only then comes back.
  const refundEvent = (action: string, on: string, payout?: string) => ({
    id: `EV-RF1-${action}`,
    action,
    created_at: `${on}T10:00:00.000Z`,
    links: { refund: 'RF1', payment: 'PM1', mandate: 'MD1', payout },
  });
  const refundAs = (status: string) => ({
    '/events?payments': { events: [] },
    '/refunds/RF1': {
      refunds: {
        id: 'RF1',
        amount: 500,
        created_at: '2026-12-02T10:00:00.000Z',
        currency: 'GBP',
        status,
        links: { payment: 'PM1', mandate: 'MD1' },
      },
    },
  });
  const readRefund = async (status: string, events: readonly object[], more: object = {}) =>
    gocardlessClient({
      key,
      fetch: service({ ...refundAs(status), '/events?refunds': { events }, ...more }).send,
    }).read(day('2026-12-01'), day('2026-12-08'), butNot('PM1'));

  it('reads no refund that has not gone, or was cancelled before it went', async () => {
    const created = refundEvent('created', '2026-12-02');
    expect((await readRefund('created', [created])).entries).toEqual([]);
    const cancelled = refundEvent('cancelled', '2026-12-03');
    expect((await readRefund('cancelled', [created, cancelled])).entries).toEqual([]);
    expect((await readRefund('paid', [created])).entries).toHaveLength(1);
  });

  it('gives the money back once a refund is returned, and not as soon as it fails', async () => {
    const failed = [
      refundEvent('created', '2026-12-02'),
      refundEvent('paid', '2026-12-03'),
      refundEvent('failed', '2026-12-04'),
    ];
    expect((await readRefund('bounced', failed)).entries).toMatchObject([{ externalId: 'RF1' }]);
    const returned = refundEvent('funds_returned', '2026-12-05', 'PO-GONE');
    expect((await readRefund('funds_returned', [...failed, returned])).entries).toMatchObject([
      { externalId: 'RF1', kind: 'refund', amountMinor: -500, paymentRef: 'PM1' },
      { externalId: 'RF1:returned', kind: 'dispute_won', amountMinor: 500, paymentRef: 'PM1' },
    ]);
  });

  it('finds a payout with nothing in it but refunds, and says what is in it', async () => {
    const payout = {
      id: 'PO-REFUNDS',
      amount: 0,
      arrival_date: null,
      created_at: '2026-12-05T00:00:00.000Z',
      currency: 'GBP',
      reference: 'SETTLED',
      status: 'paid',
    };
    const links = { payment: 'PM1', mandate: 'MD1', refund: 'RF1' };
    const more = {
      '/payouts/PO-REFUNDS': { payouts: payout },
      '/payout_items': {
        payout_items: [
          { type: 'payment_refunded', amount: '-500.0', links },
          { type: 'refund_funds_returned', amount: '500.0', links },
        ],
      },
    };
    const settled = refundEvent('refund_settled', '2026-12-05', 'PO-REFUNDS');
    const { payouts } = await readRefund('funds_returned', [settled], more);
    expect(payouts).toMatchObject([
      { externalId: 'PO-REFUNDS', amountMinor: 0, status: 'arrived' },
    ]);
    const client = gocardlessClient({
      key,
      fetch: service({ ...refundAs('funds_returned'), ...more }).send,
    });
    expect(await client.contents('PO-REFUNDS', butNot('PM1'))).toMatchObject({
      ids: expect.arrayContaining(['RF1', 'RF1:returned']) as string[],
      entries: [
        { externalId: 'RF1', amountMinor: -500 },
        { externalId: 'RF1:returned', kind: 'dispute_won', amountMinor: 500 },
      ],
    });
  });

  it('dates a payment no later than the day it was confirmed, though it was tried again since', async () => {
    const { send } = service({
      '/events?payments': {
        events: [event('PM1', 'confirmed', '2026-12-02')],
        linked: { payments: [{ ...payment('PM1'), charge_date: '2026-12-20' }] },
      },
      '/events?refunds': { events: [] },
    });
    const { entries } = await gocardlessClient({ key, fetch: send }).read(
      day('2026-12-01'),
      day('2026-12-08'),
      none,
    );
    expect(entries).toMatchObject([{ takenAt: new Date('2026-12-02T10:00:00Z') }]);
  });

  it('ties a refund to its payment', async () => {
    const { entries } = await read([], none, [
      {
        id: 'EV9',
        action: 'created',
        created_at: '2026-12-05T09:00:00.000Z',
        links: { refund: 'RF1' },
      },
    ]);
    expect(entries).toMatchObject([
      { externalId: 'RF1', kind: 'refund', paymentRef: 'PM1', amountMinor: -400 },
    ]);
  });

  it('ties a refund to the second try where the first had failed', async () => {
    const refund = {
      id: 'EV9',
      action: 'created',
      created_at: '2026-12-05T09:00:00.000Z',
      links: { refund: 'RF1' },
    };
    const tries = [
      event('PM1', 'confirmed', '2026-12-02'),
      event('PM1', 'failed', '2026-12-03'),
      event('PM1', 'confirmed', '2026-12-04'),
    ];
    const refundIn = async (happened: readonly object[], missing: Missing) =>
      (await read(happened, missing, [refund])).entries.find(({ kind }) => kind === 'refund');
    expect(await refundIn(tries, none)).toMatchObject({ paymentRef: 'PM1:2' });
    // The second try was read some weeks before.
    expect(await refundIn([], butNot('PM1', 'PM1:failed', 'PM1:2'))).toMatchObject({
      paymentRef: 'PM1:2',
    });
  });

  it('adds up the fees of a payout, tenths of a penny and all', async () => {
    const { send } = service({
      '/payouts/PO1': {
        payouts: {
          id: 'PO1',
          amount: 1970,
          arrival_date: '2026-12-06',
          created_at: '2026-12-04T00:00:00.000Z',
          currency: 'GBP',
          status: 'paid',
        },
      },
      '/payout_items': {
        payout_items: [
          { type: 'payment_paid_out', amount: '1000.0', links: { payment: 'PM1' } },
          { type: 'payment_paid_out', amount: '1000.0', links: { payment: 'PM2' } },
          { type: 'gocardless_fee', amount: '-15.4', links: { payment: 'PM1' } },
          { type: 'gocardless_fee', amount: '-14.6', links: { payment: 'PM2' } },
        ],
      },
      '/payments/PM2': { payments: payment('PM2') },
    });
    const contents = await gocardlessClient({ key, fetch: send }).contents('PO1', butNot('PM1'));
    expect(contents).toMatchObject({
      ids: ['PM1', 'PM2', 'PO1:fees'],
      entries: [
        { externalId: 'PM2', kind: 'payment' },
        { externalId: 'PO1:fees', kind: 'fee', amountMinor: -30 },
      ],
    });
  });

  it('asks the practice service with a practice key', async () => {
    const { send, sent } = service({ '/payouts': { payouts: [] } });
    await gocardlessClient({ key: { ...key, practice: true }, fetch: send }).payouts('2026-12-10');
    expect(sent[0]?.url.host).toBe('api-sandbox.gocardless.com');
    expect(sent[0]?.url.searchParams.get('created_at[gte]')).toBe('2026-11-30T00:00:00.000Z');
  });
});
