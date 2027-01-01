// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  fundraisingMessages,
  giftAidWording,
  shippedFundraisingSettings,
  type ClaimSchedule,
  type Declaration,
  type FundraisingSettingsInput,
  type GiftAid,
  type SavedFundraisingSettings,
  type Supporter,
} from '../contracts/index.ts';
import {
  ada,
  claim,
  CLAIM,
  claimer,
  formReads,
  fundraiser,
  GIFT,
  gift,
  giftRow,
  id,
  ok,
  open,
  page,
  session,
  settings,
  stubFetch,
  TODAY,
} from './harness.test.tsx';

const aid = (change: Partial<GiftAid> = {}): GiftAid => ({
  charityName: 'Northfield Foundation',
  ready: {
    gifts: 4,
    donationsMinor: 20_000,
    taxMinor: 5_000,
    adjustmentMinor: 0,
    claimBy: '2031-03-31',
  },
  held: [{ standing: 'undeclared', gifts: 3, donors: 2, donationsMinor: 9_000, taxMinor: 2_250 }],
  declarations: { donors: 6, unconfirmed: 0 },
  claims: [],
  ...change,
});

/** The names of the files a page saves, in order. */
function savedFiles(): string[] {
  const saved: string[] = [];
  // jsdom has neither, and the page's own code needs the rest of URL as it is.
  Object.assign(URL, {
    createObjectURL: () => 'blob:file',
    revokeObjectURL: () => undefined,
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });
  return saved;
}

const claimPath = `/fundraising/gift-aid/claims/${CLAIM}`;
const readClaim = `GET /gift-aid-claims/${CLAIM}`;

describe('Gift Aid', () => {
  it('says what is ready and what holds the rest up, and starts a claim', async () => {
    const sent = stubFetch({
      'GET /gift-aid': ok(aid()),
      'POST /gift-aid-claims': ok(claim(), 201),
      [readClaim]: ok(claim()),
    });
    open('/fundraising/gift-aid', claimer);
    expect((await screen.findByRole('link', { name: 'No declaration' })).getAttribute('href')).toBe(
      '/fundraising/gifts?aid=undeclared',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Start a claim' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Start claim' }),
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Claim 7' })).toBeTruthy();
    expect(sent.to('POST /gift-aid-claims')).toHaveLength(1);
  });

  it('says who can start a claim to someone who may not', async () => {
    stubFetch({ 'GET /gift-aid': ok(aid()) });
    open('/fundraising/gift-aid', fundraiser);
    expect(await screen.findByText('You cannot start a claim')).toBeTruthy();
    expect(screen.getByText(/Whoever makes your organisation’s Gift Aid claims can/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start a claim' })).toBeNull();
  });

  it('waits for the charity’s name, and offers no claim to someone who may not make one', async () => {
    stubFetch({ 'GET /gift-aid': ok(aid({ charityName: '' })) });
    open('/fundraising/gift-aid', session());
    expect(await screen.findByText('Say what HMRC knows your charity as')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Enter it in settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start a claim' })).toBeNull();
  });
});

describe('a claim', () => {
  const schedule: ClaimSchedule = {
    number: 7,
    charityName: 'Northfield Foundation',
    firstGiftOn: '2026-12-10',
    totalMinor: 5_000,
    adjustmentMinor: 250,
    lines: [
      {
        title: 'Ms',
        firstName: 'Ada',
        lastName: 'Morgan',
        house: '4',
        postcode: 'NF6 7RS',
        date: '10/12/26',
        amount: '50.00',
      },
    ],
  };

  it('gives a file laid out as HMRC wants it, and says what to do with it', async () => {
    stubFetch({
      [readClaim]: ok(claim()),
      [`GET /gift-aid-claims/${CLAIM}/schedule?layout=donor`]: ok(schedule),
    });
    const saved = savedFiles();
    open(claimPath, claimer);
    expect(await screen.findByText(/^Enter £2\.50 as tax claimed too much before/)).toBeTruthy();
    // A gift whose tax goes back stays on, and a name that was removed says so.
    expect(screen.getAllByRole('button', { name: /^Take off/ })).toHaveLength(1);
    expect(screen.getByText('Name removed when its time was up')).toBeTruthy();
    await userEvent.click(screen.getByLabelText('One for each donor in a financial year'));
    await userEvent.click(screen.getByRole('button', { name: 'Download the gifts' }));
    expect(await screen.findByText('1 line downloaded.')).toBeTruthy();
    // One line for each donor, and the name says so.
    expect(saved).toEqual(['gift-aid-claim-7-by-donor.csv']);
  });

  it('gives a big claim a file at a time, because a browser drops many at once', async () => {
    const [line] = schedule.lines;
    if (line === undefined) throw new Error('No line.');
    const lines = Array.from({ length: 1001 }, () => line);
    stubFetch({
      [readClaim]: ok(claim()),
      [`GET /gift-aid-claims/${CLAIM}/schedule?layout=gift`]: ok({ ...schedule, lines }),
    });
    const saved = savedFiles();
    open(claimPath, claimer);
    await userEvent.click(await screen.findByRole('button', { name: 'Download the gifts' }));
    expect(await screen.findByText(/so this claim is in 2 files/)).toBeTruthy();
    expect(saved).toEqual([]);
    const list = within(screen.getByRole('list', { name: 'Files to download' }));
    expect(list.getByText('1,000 lines, £50,000')).toBeTruthy();
    await userEvent.click(list.getByRole('button', { name: 'Download part 2' }));
    expect(saved).toEqual(['gift-aid-claim-7-part-2.csv']);
    expect(list.getAllByText('Downloaded')).toHaveLength(1);
    // The other layout is other files.
    await userEvent.click(screen.getByLabelText('One for each donor in a financial year'));
    expect(screen.queryByRole('list', { name: 'Files to download' })).toBeNull();
  });

  it('is recorded as sent, and says where HMRC paid something else', async () => {
    const key = `POST /gift-aid-claims/${CLAIM}/sent`;
    let now = claim();
    const sent = stubFetch({
      [readClaim]: () => ok(now),
      [key]: () => {
        now = claim({ status: 'sent', sentOn: TODAY });
        return ok(now);
      },
    });
    open(claimPath, claimer);
    await userEvent.click(await screen.findByRole('button', { name: 'Record as sent' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText(/^HMRC’s reference/), 'R68-1');
    await userEvent.click(dialog.getByRole('button', { name: 'Record as sent' }));
    expect(await screen.findByText('Claim recorded as sent.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Record what HMRC paid' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Take off/ })).toBeNull();
    expect(sent.to(key)).toMatchObject([{ hmrcReference: 'R68-1', note: '' }]);
  });

  it('reads with nothing to change for someone who may only look', async () => {
    stubFetch({ [readClaim]: ok(claim({ status: 'settled', receivedMinor: 900 })) });
    open(claimPath, session());
    expect(await screen.findByText('HMRC paid a different amount')).toBeTruthy();
    // A gift's link says whose gift it is, not only its date.
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toContain(
      'Gift of 10 December 2026 from Ms Ada Morgan',
    );
    expect(screen.queryByRole('button', { name: 'Download the gifts' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo the payment' })).toBeNull();
  });
});

const declaration: Declaration = {
  id: id(20),
  donorId: ada.id,
  way: 'spoken',
  givenOn: '2026-12-01',
  giftId: null,
  fromOn: '2022-12-01',
  wording: 'I want to Gift Aid this.',
  person: {
    title: 'Ms',
    firstName: 'Ada',
    lastName: 'Morgan',
    house: '4',
    address: '',
    postcode: 'NF6 7RS',
    overseas: false,
  },
  confirmedOn: null,
  endedOn: null,
  keepUntil: null,
  recordedAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
};

const supporter = (change: Partial<Supporter> = {}): Supporter => ({
  supporter: ada,
  gifts: 1,
  givenMinor: 5_000,
  thisYearMinor: 5_000,
  lastGiftOn: '2026-12-10',
  regular: false,
  declared: false,
  mayEmail: null,
  currency: 'GBP',
  firstGiftOn: '2026-12-10',
  years: [{ startsOn: '2026-04-01', amountMinor: 5_000, gifts: 1 }],
  recentGifts: [giftRow({ aid: 'undeclared' })],
  promises: [],
  asks: [],
  legacies: [],
  declarations: [],
  letters: [],
  contact: null,
  undeclaredTaxMinor: 1_250,
  ...change,
});

const readSupporter = `GET /supporters/${ada.id}`;
/** What a form about Ada reads: whether fundraising has a record of her, then the record. */
const findsAda = {
  [`GET /supporters?show=all&sort=given&supporter=${ada.id}`]: ok({
    supporters: [],
    total: 1,
    page: 1,
    pageSize: 50,
    currency: 'GBP',
    givenMinor: 0,
  }),
  [readSupporter]: ok(supporter()),
};

describe('a declaration', () => {
  it('starts from the donor, keeps the words they agreed to and needs a home address', async () => {
    const sent = stubFetch({
      ...formReads,
      ...findsAda,
      'POST /gift-aid-declarations': ok(declaration, 201),
    });
    open(`/fundraising/gift-aid/declarations/new?donor=${ada.id}`, fundraiser);
    const record = await screen.findByRole('button', { name: 'Record declaration' });
    expect(screen.getByLabelText<HTMLInputElement>('First name').value).toBe('Ada');
    await userEvent.click(record);
    expect((await screen.findAllByText(fundraisingMessages.house)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(fundraisingMessages.postcode).length).toBeGreaterThan(0);
    await userEvent.type(screen.getByLabelText('House name or number'), '4');
    await userEvent.type(screen.getByLabelText('Postcode'), 'nf67rs');
    await userEvent.click(record);
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada Morgan' })).toBeTruthy();
    expect(sent.to('POST /gift-aid-declarations')).toMatchObject([
      {
        donorId: ada.id,
        way: 'paper',
        giftId: null,
        wording: giftAidWording(settings.giftAid.wordingAll, 'Northfield Foundation'),
        firstName: 'Ada',
        lastName: 'Morgan',
        postcode: 'NF6 7RS',
        confirmedOn: null,
      },
    ]);
  });
});

describe('a declaration before the charity’s name is known', () => {
  const unnamed = { ...settings, giftAid: { ...settings.giftAid, charityName: '' } };
  const reads = { ...formReads, 'GET /fundraising-settings': ok(unnamed) };
  const from = `/fundraising/gift-aid/declarations/new?donor=${ada.id}&gift=${GIFT}`;

  it('goes to the settings and comes back with the same donor and gift', async () => {
    stubFetch({
      ...reads,
      ...findsAda,
      'PUT /fundraising-settings': (body) => ok({ ...(body as object), updatedAt: null }),
    });
    open(from, fundraiser);
    await userEvent.click(await screen.findByRole('link', { name: 'Enter it in settings' }));
    await userEvent.type(
      await screen.findByLabelText('Charity name, as HMRC knows it'),
      'The Northfield Foundation',
    );
    expect(screen.queryByRole('link', { name: 'Go back to the declaration' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save Gift Aid details' }));
    const back = await screen.findByRole('link', { name: 'Go back to the declaration' });
    expect(back.getAttribute('href')).toBe(from);
  });

  it('sends someone who may not change the settings to a person who can', async () => {
    stubFetch({ ...reads, ...findsAda });
    open(from, claimer);
    expect(await screen.findByText(/Ask someone who can change/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Enter it in settings' })).toBeNull();
  });
});

describe('a supporter', () => {
  it('has what they gave, what they agreed to, and what a declaration would bring', async () => {
    stubFetch({
      [readSupporter]: ok(
        supporter({
          declarations: [declaration],
          contact: [
            {
              personId: ada.id,
              name: ada.name,
              purpose: 'News for supporters',
              email: true,
              post: false,
              phone: false,
              sms: false,
            },
          ],
        }),
      ),
    });
    open(`/fundraising/supporters/${ada.id}`, fundraiser);
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada Morgan' })).toBeTruthy();
    const row = within(screen.getByRole('row', { name: /News for supporters/ }));
    expect(row.getAllByText('No')).toHaveLength(3);
    expect(row.getByText('Yes')).toBeTruthy();
    expect(screen.getAllByText(/£12\.50/).length).toBeGreaterThan(0);
  });

  it('says that nobody has chosen which purposes cover asking for money', async () => {
    stubFetch({ [readSupporter]: ok(supporter()) });
    open(`/fundraising/supporters/${ada.id}`, fundraiser);
    await screen.findByRole('heading', { level: 1, name: 'Ada Morgan' });
    expect(screen.getByRole('link', { name: /settings/i }).getAttribute('href')).toBe(
      '/fundraising/settings',
    );
  });
});

describe('the settings', () => {
  it('are saved a part at a time, with the rest as it was', async () => {
    const sent = stubFetch({
      ...formReads,
      'PUT /fundraising-settings': (body) => ok({ ...(body as object), updatedAt: null }),
    });
    open('/fundraising/settings', fundraiser);
    const name = await screen.findByLabelText('Charity name, as HMRC knows it');
    await userEvent.clear(name);
    await userEvent.type(name, 'The Northfield Foundation');
    await userEvent.click(screen.getByRole('button', { name: 'Save Gift Aid details' }));
    expect(await screen.findByText('Gift Aid details saved.')).toBeTruthy();
    const [saved] = sent.to('PUT /fundraising-settings') as [FundraisingSettingsInput];
    expect({ ...saved, updatedAt: settings.updatedAt }).toEqual({
      ...settings,
      giftAid: { ...shippedFundraisingSettings.giftAid, charityName: 'The Northfield Foundation' },
    });
  });

  it('keep what a colleague changed while the page was open', async () => {
    const [letter, ...others] = settings.letters;
    if (letter === undefined) throw new Error('No letter.');
    const theirs = [{ ...letter, subject: 'Their new subject' }, ...others];
    let kept: SavedFundraisingSettings = settings;
    let saves = 0;
    const sent = stubFetch({
      ...formReads,
      'GET /fundraising-settings': () => ok(kept),
      'PUT /fundraising-settings': (body) => {
        saves += 1;
        // They saved first, and both forms were filled in before that.
        if (saves === 1 || saves === 3)
          return { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } };
        kept = {
          ...settings,
          ...(body as FundraisingSettingsInput),
          updatedAt: `2026-12-01T11:0${String(saves)}:00.000Z`,
        };
        return ok(kept);
      },
    });
    open('/fundraising/settings', fundraiser);
    const name = await screen.findByLabelText('Charity name, as HMRC knows it');
    kept = {
      ...settings,
      letters: theirs,
      thankDays: 21,
      updatedAt: '2026-12-01T10:00:00.000Z',
    };
    await userEvent.type(name, ' Trust');
    await userEvent.click(screen.getByRole('button', { name: 'Save Gift Aid details' }));
    expect(await screen.findByText('Gift Aid details saved.')).toBeTruthy();
    expect(sent.to('PUT /fundraising-settings').at(-1)).toMatchObject({
      letters: theirs,
      giftAid: { charityName: 'Northfield Foundation Trust' },
    });

    // The reminders still show the old number of days, which must not go back over theirs.
    const late = screen.getByLabelText('Days before a promised payment counts as missed');
    await userEvent.clear(late);
    await userEvent.type(late, '9');
    await userEvent.click(screen.getByRole('button', { name: 'Save reminders' }));
    expect(await screen.findByText('Reminders saved.')).toBeTruthy();
    expect(sent.to('PUT /fundraising-settings').at(-1)).toMatchObject({
      thankDays: 21,
      lateDays: 9,
      giftAid: { charityName: 'Northfield Foundation Trust' },
    });
    expect(screen.getByLabelText<HTMLInputElement>('Days before a thank-you is late').value).toBe(
      '21',
    );
  });

  it('can be read by someone who may not change them', async () => {
    stubFetch(formReads);
    open('/fundraising/settings', session());
    expect(await screen.findByText('Northfield Foundation')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
  });
});

describe('the gifts list', () => {
  it('downloads every gift found, once that is on the audit log', async () => {
    const read = { ...page, gifts: [giftRow()], totals: [{ currency: 'GBP', amountMinor: 5_000 }] };
    const sent = stubFetch({
      ...formReads,
      'GET /gifts?q=ada&show=unthanked': ok({ ...read, total: 60 }),
      'GET /gifts?q=ada&show=unthanked&all=yes': ok({ ...read, total: 60, pageSize: 20_000 }),
      'POST /list-downloads': ok({ id: id(95) }),
    });
    const files = savedFiles();
    open('/fundraising/gifts?q=ada&show=unthanked', session('platform.lists.download'));
    await userEvent.click(await screen.findByRole('button', { name: 'Download CSV of 60 gifts' }));
    await waitFor(() => {
      expect(files).toHaveLength(1);
    });
    expect(files[0]).toMatch(/^gifts-.*\.csv$/);
    // What was searched for may be a name, so the log says only that there was a search.
    expect(sent.to('POST /list-downloads')).toEqual([
      { list: 'gifts', rows: 60, filters: ['show=unthanked'], searched: true },
    ]);
  });

  it('shows the estate a gift came from, and has a page’s worth to look through', async () => {
    stubFetch({
      ...formReads,
      'GET /gifts?show=all': ok({
        ...page,
        gifts: [
          gift({
            donor: null,
            estate: { id: id(90), name: 'Estate of Winifred Stobbs' },
            aid: 'none',
          }),
          giftRow({ id: id(91), donor: null, estate: null }),
        ],
        total: 60,
        totals: [{ currency: 'GBP', amountMinor: 300_000 }],
      }),
    });
    open('/fundraising/gifts', session());
    const estate = await screen.findByRole('link', { name: 'Estate of Winifred Stobbs' });
    expect(estate.getAttribute('href')).toBe(`/fundraising/legacies/${id(90)}`);
    expect(screen.getByText(/60 gifts/)).toBeTruthy();
    expect(screen.getByText(/£3,000/)).toBeTruthy();
  });
});
