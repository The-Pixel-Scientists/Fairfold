// SPDX-License-Identifier: AGPL-3.0-or-later

import { todayIn } from '@pixel-scientists/domain/platform';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  aidStandingHelp,
  fundraisingMessages,
  type FundraisingOverview,
  type GiftImport,
  type ToThank,
} from '../contracts/index.ts';
import {
  ada,
  ask,
  ASK,
  choices,
  fundraiser,
  formReads,
  gift,
  GIFT,
  giftRow,
  id,
  ok,
  refused,
  open,
  page,
  promise,
  PROMISE,
  session,
  settings,
  stubFetch,
  TODAY,
  trust,
  winter,
} from './harness.test.tsx';

/** Today where the organisation is, which a session in these tests puts in the UK. */
const today = () => todayIn('Europe/London');

const nothing: FundraisingOverview['todo'] = {
  toThank: 0,
  thanksLate: 0,
  unnamed: 0,
  missed: 0,
  asksLate: 0,
  legaciesLate: 0,
  campaignsOver: 0,
  unconfirmed: 0,
  undeclared: 0,
  lettersFailed: 0,
  paymentsToCheck: 0,
  sourcesStopped: 0,
};

const overview = (change: Partial<FundraisingOverview> = {}): FundraisingOverview => ({
  currency: 'GBP',
  today: TODAY,
  year: { startsOn: '2026-04-01', endsOn: '2027-03-31' },
  raisedMinor: 150_000,
  lastYearToDateMinor: 100_000,
  gifts: 12,
  donors: 8,
  newDonors: 3,
  months: [
    { month: '2026-04', amountMinor: 150_000, yearBeforeMinor: 100_000 },
    { month: '2027-03', amountMinor: 0, yearBeforeMinor: 20_000 },
  ],
  methods: [
    { method: { key: 'transfer', label: 'Bank transfer' }, amountMinor: 150_000, gifts: 12 },
  ],
  regular: { givers: 2, yearlyMinor: 48_000 },
  pipeline: { asks: 1, amountMinor: 4_000_000, likelyMinor: 1_600_000 },
  legacies: { open: 0, toComeMinor: 0 },
  giftAid: { readyGifts: 4, readyTaxMinor: 5_000 },
  campaigns: [],
  todo: nothing,
  coming: [],
  warnDays: 30,
  ...change,
});

describe('the landing page', () => {
  it('says what needs doing, with a way to each, and what is coming', async () => {
    stubFetch({
      'GET /fundraising-overview': ok(
        overview({
          todo: { ...nothing, thanksLate: 1, missed: 2 },
          coming: [
            {
              kind: 'decision',
              recordId: ASK,
              title: 'Three years of the minibus',
              about: 'The Marram Trust',
              on: '2026-12-01',
              late: true,
              amountMinor: 4_000_000,
              currency: 'GBP',
            },
          ],
        }),
      ),
    });
    open('/fundraising', session());
    expect(await screen.findByText('1 supporter has waited too long for a thank-you')).toBeTruthy();
    expect(screen.getByText('2 regular gifts and pledges have a payment missing')).toBeTruthy();
    expect(screen.queryByText(/legacy was expected/)).toBeNull();
    expect(
      screen
        .getByRole('link', { name: '1 supporter has waited too long for a thank-you' })
        .getAttribute('href'),
    ).toBe('/fundraising/thanks?show=late');
    const row = within(screen.getByRole('row', { name: /Three years of the minibus/ }));
    expect(row.getByText('Late')).toBeTruthy();
    expect(row.getByText('£40,000')).toBeTruthy();
    // Someone who may only look is offered nothing to do.
    expect(screen.queryByRole('link', { name: 'Record a gift' })).toBeNull();
  });

  it('is refused to someone who may not read the records', async () => {
    stubFetch({});
    open('/fundraising', { ...session(), permissions: [] });
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

const history = {
  [`GET /gifts/${GIFT}/history`]: ok({ events: [], nextCursor: null }),
};

describe('a gift', () => {
  it('is recorded from an ask they said yes to, with what the ask was for', async () => {
    const sent = stubFetch({
      ...formReads,
      ...history,
      [`GET /fundraising-asks/${ASK}`]: ok(
        ask({ stage: { key: 'won', label: 'Said yes', outcome: 'won' }, campaign: winter }),
      ),
      [`GET /promised-gifts?donor=${trust.id}&show=live`]: ok({
        ...page,
        promises: [],
        yearly: [],
        missed: [],
      }),
      [`GET /fundraising-asks?party=${trust.id}&show=all`]: ok({ ...page, asks: [] }),
      'GET /legacies?show=open': ok({ ...page, legacies: [], toCome: [] }),
      'POST /gifts': ok(gift({ donor: trust }), 201),
      [`GET /gifts/${GIFT}`]: ok(gift({ donor: trust })),
    });
    open(`/fundraising/gifts/new?ask=${ASK}`, fundraiser);
    const record = await screen.findByRole('button', { name: 'Record gift' });
    await userEvent.click(record);
    expect((await screen.findAllByText(fundraisingMessages.amount)).length).toBeGreaterThan(0);
    expect(sent.to('POST /gifts')).toEqual([]);

    const [amount] = screen.getAllByLabelText('Amount');
    if (amount === undefined) throw new Error('There is no amount to fill in.');
    await userEvent.type(amount, '15,000');
    await userEvent.selectOptions(screen.getByLabelText('How it was paid'), 'Bank transfer');
    await userEvent.click(record);
    expect(await screen.findByRole('heading', { level: 1, name: /The Marram Trust/ })).toBeTruthy();
    expect(sent.to('POST /gifts')).toMatchObject([
      {
        donorId: trust.id,
        receivedOn: TODAY,
        amountMinor: 1_500_000,
        methodKey: 'transfer',
        campaignId: winter.id,
        askId: ASK,
        promiseId: null,
        thanksWanted: true,
      },
    ]);
  });

  it('like one that is there already is recorded once somebody says it is another', async () => {
    const reads = {
      ...formReads,
      ...history,
      'GET /legacies?show=open': ok({ ...page, legacies: [], toCome: [] }),
      [`GET /gifts/${GIFT}`]: ok(gift({ donor: trust })),
    };
    stubFetch({
      ...reads,
      'POST /gifts': refused(fundraisingMessages.giftAlike, [
        { field: 'another', message: fundraisingMessages.giftAlike },
      ]),
    });
    open('/fundraising/gifts/new', fundraiser);
    const record = await screen.findByRole('button', { name: 'Record gift' });
    expect(screen.queryByRole('checkbox', { name: /^This is another gift/ })).toBeNull();
    await userEvent.type(screen.getAllByLabelText('Amount')[0] ?? document.body, '20');
    await userEvent.selectOptions(screen.getByLabelText('How it was paid'), 'Bank transfer');
    await userEvent.click(record);
    const another = await screen.findByRole('checkbox', { name: /^This is another gift/ });
    expect(screen.getAllByText(fundraisingMessages.giftAlike)).toHaveLength(1);

    const sent = stubFetch({ ...reads, 'POST /gifts': ok(gift({ donor: trust }), 201) });
    await userEvent.click(another);
    await userEvent.click(record);
    expect(await screen.findByRole('heading', { level: 1, name: /The Marram Trust/ })).toBeTruthy();
    expect(sent.to('POST /gifts')).toMatchObject([{ amountMinor: 2000, another: true }]);
  });

  it('from somebody since erased says so, with no link to a page that is not there', async () => {
    stubFetch({
      [`GET /gifts/${GIFT}`]: ok(
        gift({ donor: { id: trust.id, name: '', kind: 'person' }, fixed: true }),
      ),
    });
    open(`/fundraising/gifts/${GIFT}`, fundraiser);
    expect(
      await screen.findByRole('heading', { level: 1, name: /from someone no longer on record$/ }),
    ).toBeTruthy();
    expect(screen.getByText('Someone no longer on record')).toBeTruthy();
    expect(document.querySelector(`a[href*="${trust.id}"]`)).toBeNull();
  });

  it.each([
    ['undeclared', 'You could claim'],
    ['ready', 'You can claim'],
  ] as const)('that is %s says "%s" of its tax', async (standing, words) => {
    stubFetch({ [`GET /gifts/${GIFT}`]: ok(gift({ aid: standing, taxMinor: 1_250 })) });
    open(`/fundraising/gifts/${GIFT}`, fundraiser);
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByText('£12.50')).toBeTruthy();
    // The button says what it takes out, as the question it opens does.
    await userEvent.click(screen.getByRole('button', { name: 'Take out gift' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Take out this gift' })).getByRole('button', {
        name: 'Take out gift',
      }),
    ).toBeTruthy();
  });

  it('that is taken out asks for the day the money went back, unless it was a mistake', async () => {
    const path = `POST /gifts/${GIFT}/void`;
    const sent = stubFetch({
      [`GET /gifts/${GIFT}`]: ok(gift()),
      [path]: ok(gift({ aid: 'none', voidReason: 'bounced', givenBackOn: today() })),
    });
    open(`/fundraising/gifts/${GIFT}`, fundraiser);
    await userEvent.click(await screen.findByRole('button', { name: 'Take out gift' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Take out this gift' }));
    const why = dialog.getByLabelText('Why');
    await userEvent.selectOptions(why, 'Recorded by mistake');
    expect(dialog.queryByText('The day the money went back')).toBeNull();
    await userEvent.selectOptions(why, 'The payment did not go through');
    expect(dialog.getByText('The day the money went back')).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Take out gift' }));
    expect(await screen.findByText('Gift taken out.')).toBeTruthy();
    expect(sent.to(path)).toEqual([{ reason: 'bounced', givenBackOn: today() }]);
  });

  it.each([
    [true, 'Due in the bank'],
    [false, 'Reached the bank'],
  ])('in a payout still coming (%s) says "%s"', async (coming, words) => {
    const deposit = { id: id(70), on: '2026-12-31', coming };
    stubFetch({ [`GET /gifts/${GIFT}`]: ok(gift({ deposit })) });
    open(`/fundraising/gifts/${GIFT}`, fundraiser);
    expect(await screen.findByText(words)).toBeTruthy();
  });

  it('that was claimed on and then paid back says which claim gives the tax back', async () => {
    stubFetch({
      [`GET /gifts/${GIFT}`]: ok(
        gift({
          aid: 'none',
          voidReason: 'refunded',
          claim: { id: id(60), number: 7, status: 'settled' },
          givenBack: { id: id(61), number: 8 },
          fixed: true,
        }),
      ),
    });
    open(`/fundraising/gifts/${GIFT}`, fundraiser);
    expect((await screen.findAllByText(/Paid back to the donor/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /claim 8/ }).getAttribute('href')).toBe(
      `/fundraising/gift-aid/claims/${id(61)}`,
    );
    expect(screen.queryByText(aidStandingHelp.none ?? '')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take out gift' })).toBeNull();
  });
});

describe('importing gifts', () => {
  const csv = [
    'Date,Name,Email,Amount,Reference',
    '10/12/2026,Ada Morgan,ada@example.org,25.00,GP-1',
    '10/12/2026,Oona Tweddle,oona@example.org,40.00,GP-2',
    '10/12/2026,Oona Tweddle,oona@example.org,40.00,GP-2',
    '10/12/2026,A Friend,,5.00,GP-3',
    'soon,Someone,,5.00,GP-4',
  ].join('\n');
  const unknown = { donor: null, by: 'none', duplicate: false, promiseId: null };

  it('shows who each one is from, and records only what a person kept', async () => {
    const sent = stubFetch({
      ...formReads,
      'GET /gift-imports': ok({ imports: [] }),
      'POST /gift-imports/check': ok({
        rows: [
          { donor: ada, by: 'email', duplicate: false, promiseId: PROMISE },
          unknown,
          unknown,
          unknown,
        ],
      }),
      'POST /gift-imports': ok(
        { id: id(70), fileName: 'page.csv', gifts: 2, at: '2026-12-22T10:00:00.000Z' },
        201,
      ),
    });
    open('/fundraising/gifts/import', fundraiser);
    const file = new File([csv], 'page.csv', { type: 'text/csv' });
    await userEvent.upload(await screen.findByLabelText('CSV file'), file);
    expect((await screen.findByLabelText<HTMLSelectElement>('Amount')).value).toBe('3');
    await userEvent.selectOptions(screen.getByLabelText('How they were paid'), 'Cash');
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));

    const found = await screen.findByText('3 gifts to record, £70 in all');
    // The button that checked the file has gone, so the keyboard goes to what was found.
    expect(document.activeElement?.contains(found)).toBe(true);
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
    expect(screen.getByText('Row 6: “soon” is not a day we can read.')).toBeTruthy();
    const choice = (line: number) =>
      screen.getByLabelText<HTMLSelectElement>(`Row ${String(line)}, record it as from`);
    expect([2, 3, 4, 5].map((line) => choice(line).value)).toEqual([
      'found',
      'new',
      'skip',
      'unnamed',
    ]);
    await userEvent.selectOptions(choice(3), 'Leave this row out');
    expect(sent.to('POST /gift-imports')).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Record 2 gifts' }));

    expect(await screen.findByText('2 gifts recorded from page.csv')).toBeTruthy();
    const [body] = sent.to('POST /gift-imports') as [GiftImport];
    expect(body).toMatchObject({ fileName: 'page.csv', methodKey: 'cash', currency: 'GBP' });
    expect(body.rows).toMatchObject([
      { donorId: ada.id, newDonor: null, promiseId: PROMISE, amountMinor: 2_500, note: '' },
      { donorId: null, newDonor: null, promiseId: null, note: 'The file named A Friend.' },
    ]);
  });

  it('says why a file cannot be used', async () => {
    stubFetch({ ...formReads, 'GET /gift-imports': ok({ imports: [] }) });
    open('/fundraising/gifts/import', fundraiser);
    const check = await screen.findByRole('button', { name: 'Check the file' });
    await userEvent.click(check);
    expect((await screen.findAllByText('Choose the file to import.')).length).toBeGreaterThan(0);
    const empty = new File(['\r\n\r\n'], 'empty.csv', { type: 'text/csv' });
    await userEvent.upload(screen.getByLabelText('CSV file'), empty);
    await userEvent.click(check);
    expect(
      (await screen.findAllByText('This file is empty. Choose another.')).length,
    ).toBeGreaterThan(0);
    const file = new File(['When,Amount\nsoon,5'], 'page.csv', { type: 'text/csv' });
    await userEvent.upload(screen.getByLabelText('CSV file'), file);
    await userEvent.click(check);
    expect((await screen.findAllByText('Choose the column it is in.')).length).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText('Day it came in'), 'Column 1: When');
    await userEvent.selectOptions(screen.getByLabelText('How they were paid'), 'Cash');
    await userEvent.click(check);
    expect((await screen.findAllByText(/^No row could be read\. On row 2/)).length).toBeGreaterThan(
      0,
    );
  });

  it('adds nobody for someone who may not add people', async () => {
    stubFetch({
      ...formReads,
      'GET /fundraising-choices': ok({ ...choices, mayAddPeople: false }),
      'GET /gift-imports': ok({ imports: [] }),
      'POST /gift-imports/check': ok({ rows: [unknown] }),
    });
    open('/fundraising/gifts/import', fundraiser);
    const file = new File([csv.split('\n').slice(0, 2).join('\n')], 'page.csv');
    await userEvent.upload(await screen.findByLabelText('CSV file'), file);
    await userEvent.selectOptions(await screen.findByLabelText('How they were paid'), 'Cash');
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));
    const choice = await screen.findByLabelText('Row 2, record it as from');
    expect(within(choice).queryByRole('option', { name: /^Add/ })).toBeNull();
    expect((choice as HTMLSelectElement).value).toBe('unnamed');
  });
});

describe('thanking donors', () => {
  const waiting = (change: Partial<ToThank> = {}): ToThank => ({
    donor: ada,
    greeting: 'Ada',
    gifts: [
      {
        id: GIFT,
        receivedOn: '2026-12-10',
        amountMinor: 5_000,
        currency: 'GBP',
        campaign: null,
      },
    ],
    late: true,
    first: false,
    people: [{ id: ada.id, name: ada.name }],
    ...change,
  });
  const nobody = waiting({
    donor: trust,
    greeting: trust.name,
    gifts: [{ ...waiting().gifts[0], id: id(80) } as ToThank['gifts'][number]],
    people: [],
  });
  const thanks = (donors = [waiting(), nobody]) => ({
    'GET /fundraising-settings': ok(settings),
    'GET /supporter-thanks?show=all': ok({
      ...page,
      donors,
      total: donors.length,
      organisation: 'Northfield Foundation',
    }),
  });

  it('emails those it can, in words someone read first', async () => {
    const sent = stubFetch({
      ...thanks(),
      'POST /supporter-thanks': ok({ letters: 1, gifts: 1 }),
    });
    open('/fundraising/thanks', fundraiser);
    await userEvent.click(await screen.findByLabelText('Choose Ada Morgan'));
    await userEvent.click(screen.getByLabelText('Choose The Marram Trust'));
    await userEvent.click(screen.getByRole('button', { name: 'Email them' }));
    expect(await screen.findByText('1 person cannot be emailed')).toBeTruthy();
    const letter = screen.getByLabelText<HTMLTextAreaElement>('Letter');
    expect(letter.value).toContain('Dear Ada,');
    expect(letter.value).toContain('£50 on 10 December 2026');
    await userEvent.type(letter, ' See you in June.');
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 email' }));
    expect(await screen.findByText(/^1 thank-you on the way/)).toBeTruthy();
    expect(sent.to('POST /supporter-thanks')).toMatchObject([
      {
        way: 'email',
        templateKey: 'thank_you',
        letters: [{ donorId: ada.id, giftIds: [GIFT], personId: ada.id }],
      },
    ]);
    expect(JSON.stringify(sent.to('POST /supporter-thanks'))).toContain('See you in June.');
  });

  it('notes a thank-you that was said another way', async () => {
    const sent = stubFetch({
      ...thanks(),
      'POST /supporter-thanks': ok({ letters: 1, gifts: 1 }),
    });
    open('/fundraising/thanks', fundraiser);
    await userEvent.click(await screen.findByLabelText('Choose The Marram Trust'));
    await userEvent.click(screen.getByRole('button', { name: 'I thanked them already' }));
    expect(await screen.findByText('1 donor marked as thanked.')).toBeTruthy();
    expect(sent.to('POST /supporter-thanks')).toEqual([
      {
        way: 'noted',
        templateKey: null,
        letters: [
          { donorId: trust.id, giftIds: [id(80)], personId: null, subject: null, body: null },
        ],
      },
    ]);
    await waitFor(() => {
      expect(sent.to('GET /supporter-thanks?show=all')).toHaveLength(2);
    });
  });
});

describe('a regular gift', () => {
  const path = `/fundraising/promises/${PROMISE}`;
  const reads = (value = promise()) => ({
    [`GET /promised-gifts/${PROMISE}`]: ok(value),
    [`GET /gifts?promise=${PROMISE}`]: ok({ ...page, gifts: [giftRow()], total: 1, totals: [] }),
  });

  it('with a payment missing can be let go', async () => {
    const key = `POST /promised-gifts/${PROMISE}/waive`;
    const sent = stubFetch({
      ...reads(),
      [key]: ok(promise({ state: 'on_track', missedMinor: 0, waivedMinor: 2_000 })),
    });
    open(path, fundraiser);
    expect((await screen.findAllByText('Payment missed')).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: /^Stop waiting/ }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /^Stop waiting/ }),
    );
    expect(await screen.findByText(/£20 is no longer waited for/)).toBeTruthy();
    expect(screen.queryByText('Payment missed')).toBeNull();
    expect(sent.to(key)).toHaveLength(1);
  });

  it('stops for a reason, which it asks for', async () => {
    const key = `POST /promised-gifts/${PROMISE}/stop`;
    const sent = stubFetch({
      ...reads(),
      [key]: ok(
        promise({
          state: 'stopped',
          stoppedOn: '2026-12-22',
          stopReason: 'Moved away.',
          next: null,
        }),
      ),
    });
    open(path, fundraiser);
    await userEvent.click(await screen.findByRole('button', { name: /^Stop (it|promise)/ }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Stop promise' }));
    expect((await dialog.findAllByText(fundraisingMessages.stopReason)).length).toBeGreaterThan(0);
    await userEvent.type(dialog.getByLabelText('Why'), 'Moved away.');
    await userEvent.click(dialog.getByRole('button', { name: 'Stop promise' }));
    expect((await screen.findAllByText('Stopped')).length).toBeGreaterThan(0);
    expect(sent.to(key)).toMatchObject([{ reason: 'Moved away.' }]);
  });
});
