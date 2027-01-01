// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fundsMessages, fundsRefusals } from '../contracts/index.ts';
import type { DueCharge } from '../contracts/index.ts';
import { rateOf, totalsIn, workedWords } from './ChargesPage.tsx';
import {
  chargeRules,
  dueCharge,
  dueCharges,
  FUND_CHARGE,
  GENERAL,
  id,
  manager,
  ok,
  open,
  refused,
  refusedOnce,
  rule,
  RULE,
  session,
  stubFetch,
} from './harness.test.tsx';

const DUE = 'GET /fund-charges-due';
const TAKE = 'POST /fund-charges-due';
const RULES = 'GET /fund-charge-rules';

const other = (overrides: Partial<DueCharge> = {}) =>
  dueCharge({
    fundChargeId: id(72),
    fund: { id: GENERAL, name: 'General fund' },
    baseMinor: 1_000_000,
    workedMinor: 3_750,
    ...overrides,
  });

const page = (...due: DueCharge[]) => ({
  [DUE]: ok(dueCharges(...due)),
  [RULES]: ok(chargeRules()),
});

const taken = (n: number, ...due: DueCharge[]) =>
  ok({ ...dueCharges(...due), taken: n, takenAt: '2026-12-22T10:00:00.000Z' });

const box = (fund: string) =>
  screen.findByRole('checkbox', {
    name: (name) => name.startsWith(`Take Administration from ${fund} for`),
  });
const press = () => userEvent.click(screen.getByRole('button', { name: 'Take these charges' }));
const confirm = async () => {
  const dialog = within(await screen.findByRole('dialog'));
  await userEvent.click(dialog.getByRole('button', { name: 'Take these charges' }));
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('how a charge is worked out', () => {
  it('is said in a line that can be checked on paper', () => {
    expect(workedWords(dueCharge({ baseMinor: 11_370_000 }))).toBe(
      '1.5% of £113,700 for a quarter of a year',
    );
    expect(
      workedWords(
        dueCharge({
          rule: rule({ basis: 'gifts', rate: 500, measured: null, countsGiftAid: true }),
          baseMinor: 200_000,
        }),
      ),
    ).toBe('5% of £2,000 in gifts and Gift Aid');
    expect(
      workedWords(
        dueCharge({
          rule: rule({
            basis: 'set',
            rate: null,
            amountMinor: 120_000,
            measured: null,
            every: 'month',
          }),
          baseMinor: null,
        }),
      ),
    ).toBe('£1,200 a year, for a twelfth of a year');
  });

  it('reads a share with up to two decimal places, and adds nothing across currencies', () => {
    expect(['1.5', '1.5%', '0.01', '100', ' 12.25 %'].map(rateOf)).toEqual([
      150, 150, 1, 10_000, 1_225,
    ]);
    expect(['', '0', '1.234', '100.01', '-1', 'one'].map(rateOf)).toEqual(
      Array<null>(6).fill(null),
    );
    expect(
      totalsIn([
        { currency: 'GBP', amountMinor: 100 },
        { currency: 'EUR', amountMinor: 250 },
        { currency: 'GBP', amountMinor: 200 },
      ]),
    ).toBe('£3 and €2.50');
  });
});

describe('charges that are due', () => {
  it('takes the ones ticked, after asking, and shows their total', async () => {
    const sent = stubFetch({ ...page(dueCharge(), other()), [TAKE]: taken(2) });
    open('/funds/charges', manager);
    await userEvent.click(await box('Coast fund'));
    expect(screen.getByText('1 charge ticked, £397.40 in all.')).toBeTruthy();
    await userEvent.click(await box('General fund'));
    expect(screen.getByText('2 charges ticked, £434.90 in all.')).toBeTruthy();
    await press();
    expect(await screen.findByRole('dialog', { name: 'Take 2 charges?' })).toBeTruthy();
    expect(sent.to(TAKE)).toHaveLength(0);
    await confirm();
    expect(
      await screen.findByText(
        '2 charges taken, £434.90 in all. Your finance team posts them to your accounts.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('No charges are due.')).toBeTruthy();
    expect(sent.to(TAKE)).toEqual([
      {
        on: '2026-12-22',
        charges: [
          {
            fundChargeId: FUND_CHARGE,
            from: '2026-07-01',
            workedMinor: 39_740,
            amountMinor: 39_740,
            note: '',
          },
          {
            fundChargeId: id(72),
            from: '2026-07-01',
            workedMinor: 3_750,
            amountMinor: 3_750,
            note: '',
          },
        ],
      },
    ]);
  });

  it('needs a reason for a changed amount, and sends both', async () => {
    const sent = stubFetch({ ...page(dueCharge()), [TAKE]: taken(1) });
    open('/funds/charges', manager);
    await userEvent.click(await box('Coast fund'));
    expect(screen.queryByLabelText(/^Why it is different/)).toBeNull();
    const amount = screen.getByRole('textbox', { name: /^Amount\s*for Coast fund/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, '300');
    expect(screen.getByText('1 charge ticked, £300 in all.')).toBeTruthy();
    await press();
    expect(await screen.findByRole('link', { name: fundsMessages.chargeNote })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.type(screen.getByLabelText(/^Why it is different/), 'Agreed with the donor.');
    await press();
    await confirm();
    await waitFor(() => {
      expect(sent.to(TAKE)).toHaveLength(1);
    });
    expect(sent.to(TAKE)[0]).toMatchObject({
      charges: [{ workedMinor: 39_740, amountMinor: 30_000, note: 'Agreed with the donor.' }],
    });
  });

  it('cannot tick a charge there is nothing to work out from', async () => {
    stubFetch(page(dueCharge({ baseMinor: null, workedMinor: null, latestFigure: null })));
    open('/funds/charges', manager);
    const link = await screen.findByRole('link', {
      name: /^Add a balance first\s*for Coast fund$/,
    });
    expect(link.getAttribute('href')).toBe(`/funds/${dueCharge().fund.id}`);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take these charges' })).toBeNull();
  });

  it('warns when a balance would be taken to have the charge in it', async () => {
    stubFetch(page(dueCharge({ latestFigure: '2026-12-22' }), other()));
    open('/funds/charges', manager);
    await userEvent.click(await box('General fund'));
    expect(screen.queryByText(/A newer balance/)).toBeNull();
    await userEvent.click(await box('Coast fund'));
    const notice = screen.getByText(/A newer balance/).closest<HTMLElement>('[data-part="notice"]');
    expect(notice?.textContent).toContain('Coast fund, balance for 22 December 2026');
    expect(notice?.textContent).not.toContain('General fund');
  });

  it('warns about the balance of the fund a charge is paid to', async () => {
    stubFetch(page(dueCharge({ latestFigurePaidTo: '2026-12-22' })));
    open('/funds/charges', manager);
    await userEvent.click(await box('Coast fund'));
    const notice = screen.getByText(/A newer balance/).closest<HTMLElement>('[data-part="notice"]');
    expect(notice?.textContent).toContain('General fund, balance for 22 December 2026');
    expect(notice?.textContent).not.toContain('Coast fund');
  });

  it('shows the new amounts when what is due has changed, and keeps the rows that have not', async () => {
    const answers = [
      ok(dueCharges(dueCharge(), other())),
      ok(dueCharges(dueCharge({ baseMinor: 10_000_000, workedMinor: 37_500 }), other())),
    ];
    stubFetch({
      ...page(),
      [DUE]: () => answers.shift() ?? refused('Once too often.'),
      [TAKE]: refused(fundsRefusals.chargeChanged),
    });
    open('/funds/charges', manager);
    await userEvent.click(await box('Coast fund'));
    await userEvent.click(await box('General fund'));
    await press();
    await confirm();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Nothing was taken');
    expect(alert.textContent).toContain(fundsRefusals.chargeChanged);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('1.5% of £100,000 for a quarter of a year')).toBeTruthy();
    expect(screen.getByText('1 charge ticked, £37.50 in all.')).toBeTruthy();
  });

  it('only shows them to someone who may not take them', async () => {
    stubFetch(page(dueCharge()));
    open('/funds/charges', session());
    expect(await screen.findByText('£397.40')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the charges an organisation sets', () => {
  it('adds one, asking only what its kind needs', async () => {
    const sent = stubFetch({ ...page(), 'POST /fund-charge-rules': ok(chargeRules()) });
    open('/funds/charges', manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a charge' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Name'), 'Running costs');
    expect(dialog.getByLabelText('Which day it is measured on')).toBeTruthy();
    await userEvent.selectOptions(dialog.getByLabelText('Worked out from'), 'gifts');
    expect(dialog.queryByLabelText('Which day it is measured on')).toBeNull();
    await userEvent.click(dialog.getByLabelText('Count Gift Aid as well as the gifts'));
    await userEvent.type(dialog.getByLabelText('Share, as a percentage'), '5.255');
    await userEvent.selectOptions(dialog.getByLabelText('How often'), 'year');
    await userEvent.selectOptions(dialog.getByLabelText(/^Paid to/), GENERAL);
    await userEvent.click(dialog.getByRole('button', { name: 'Add charge' }));
    expect(await dialog.findByRole('link', { name: fundsMessages.chargeRate })).toBeTruthy();
    await userEvent.clear(dialog.getByLabelText('Share, as a percentage'));
    await userEvent.type(dialog.getByLabelText('Share, as a percentage'), '5.25');
    await userEvent.click(dialog.getByRole('button', { name: 'Add charge' }));
    expect(await screen.findByText(/^Charge added\./)).toBeTruthy();
    expect(sent.to('POST /fund-charge-rules')).toEqual([
      {
        name: 'Running costs',
        currency: 'GBP',
        basis: 'gifts',
        rate: 525,
        amountMinor: null,
        measured: null,
        countsGiftAid: true,
        every: 'year',
        fromCapital: false,
        toFundId: GENERAL,
      },
    ]);
  });

  it('archives one, and says the funds on it go on being charged', async () => {
    const key = `PUT /fund-charge-rules/${RULE}`;
    const sent = stubFetch({
      ...page(),
      [key]: ok(chargeRules({ rules: [{ ...rule({ archived: true }), funds: 1 }] })),
    });
    open('/funds/charges', manager);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Archive\s*Administration$/ }),
    );
    expect(screen.getByText(/1 fund goes on being charged it/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Archive it' }));
    expect(await screen.findByText('Administration archived.')).toBeTruthy();
    expect(screen.getByText('Archived')).toBeTruthy();
    expect(sent.to(key)).toEqual([{ name: 'Administration', archived: true }]);
  });

  it('archives one that somebody has changed since only once the list shows what they did', async () => {
    const openedAt: (string | null)[] = [];
    const newer = rule({ name: 'Running costs', updatedAt: '2026-12-02T09:00:00.000Z' });
    let list = chargeRules();
    stubFetch({
      ...page(),
      [RULES]: () => ok(list),
      [`PUT /fund-charge-rules/${RULE}`]: refusedOnce(openedAt, chargeRules({ rules: [] })),
    });
    open('/funds/charges', manager);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Archive\s*Administration$/ }),
    );
    list = chargeRules({ rules: [{ ...newer, funds: 1 }] });
    await userEvent.click(screen.getByRole('button', { name: 'Archive it' }));
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(await screen.findByText('Archive Running costs?')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Archive it' }));
    await waitFor(() => {
      expect(openedAt).toEqual([rule().updatedAt, newer.updatedAt]);
    });
  });
});
