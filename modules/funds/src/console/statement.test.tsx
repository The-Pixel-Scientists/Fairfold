// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fundsMessages, fundsRefusals } from '../contracts/index.ts';
import type { Statement } from '../contracts/index.ts';
import {
  balance,
  balances,
  COAST,
  fund,
  id,
  lastYear,
  ok,
  open,
  period,
  refused,
  session,
  statement,
  stubFetch,
} from './harness.test.tsx';
import { firstDays, statementCsv } from './StatementPage.tsx';

const address = (from = '2026-04-01', to = '2026-12-31') =>
  `/funds/${COAST}/statement?from=${from}&to=${to}`;
const read = (from = '2026-04-01', to = '2026-12-31') => `GET ${address(from, to)}`;

const page = (found: Statement = statement()) => ({
  [`GET /funds/${COAST}`]: ok(fund()),
  [`GET /funds/${COAST}/accounts-figures`]: ok(balances([balance({ asAt: '2026-03-31' })])),
  'GET /fund-periods': ok({ periods: [period(), lastYear] }),
  [read()]: ok(found),
});

const person = {
  id: id(90),
  name: null,
  programme: 'Hardship Fund',
  awardedOn: '2026-08-01',
  awardMinor: 50_000,
  paidMinor: 50_000,
  toPayMinor: 0,
};

/** The statement of a fund that tells its capital apart: £4,000 of it at the start and £3,500 at the end. */
const withCapital = () =>
  statement({
    fund: { ...statement().fund, keepsCapital: true },
    opening: { totalMinor: 500_000, capitalMinor: 400_000 },
    lines: [
      { kind: 'spent', totalMinor: -70_000, capitalMinor: 0 },
      { kind: 'release', totalMinor: 0, capitalMinor: -50_000 },
    ],
    closing: { totalMinor: 430_000, capitalMinor: 350_000 },
  });

/** What a screen reader reads in each cell of a row. */
const cells = (row: HTMLElement) =>
  [...row.querySelectorAll('th, td')].map((cell) => {
    const copy = cell.cloneNode(true) as HTMLElement;
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return copy.textContent;
  });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('the days a statement starts with', () => {
  const periods = [period(), lastYear];

  it('are the last finished period, or quarter, that the balances reach back to', () => {
    const today = '2026-12-22';
    expect(firstDays('2025-03-31', periods, today)).toEqual({
      from: '2025-04-01',
      to: '2026-03-31',
    });
    // One day later, and the first day of that period has no balance before it.
    expect(firstDays('2025-04-01', periods, today)).toEqual({
      from: '2026-07-01',
      to: '2026-09-30',
    });
    expect(firstDays('2026-07-31', periods, today)).toEqual({ from: '2026-08-01', to: today });
    expect(firstDays('2025-01-31', [], '2027-02-10')).toEqual({
      from: '2026-10-01',
      to: '2026-12-31',
    });
  });

  it('are none until there is a balance from before today', () => {
    expect(firstDays(null, periods, '2026-12-22')).toBeNull();
    expect(firstDays('2026-12-22', periods, '2026-12-22')).toBeNull();
  });
});

describe('a donor statement', () => {
  it('shows what was in the fund, each line and what is in it now, with money out as minus', async () => {
    stubFetch(page());
    open(address(), session());
    const sheet = within(await screen.findByRole('article', { name: 'Coast fund' }));
    expect(sheet.getByText('Northfield Foundation')).toBeTruthy();
    expect(
      sheet.getByText('Statement for Tideline Trust, 1 April 2026 to 31 December 2026'),
    ).toBeTruthy();
    expect(sheet.getByText('To help people on the coast get online.')).toBeTruthy();
    const table = within(sheet.getByRole('table', { name: /^What was in the fund/ }));
    expect(table.getAllByRole('row').map(cells)).toEqual([
      ['What', 'Total'],
      ['In the fund at the start of 1 April 2026', '£5,000'],
      ['Gifts', '£1,200'],
      ['Paid out in grants and projects', 'minus £700'],
      ['Charges for looking after the fund', 'minus £50'],
      ['In the fund at the end of 31 December 2026', '£5,450'],
    ]);
    expect(sheet.getByText('1 July 2026 to 30 September 2026')).toBeTruthy();
    expect(sheet.getByText('£5,150')).toBeTruthy();
    expect(sheet.queryByText(/accounts showed a different sum/)).toBeNull();
  });

  it('keeps capital and what may be spent apart where both are known', async () => {
    stubFetch(page(withCapital()));
    open(address(), session());
    const table = within(await screen.findByRole('table', { name: /^What was in the fund/ }));
    expect(table.getAllByRole('row').map(cells)).toEqual([
      ['What', 'Capital', 'To spend', 'Total'],
      ['In the fund at the start of 1 April 2026', '£4,000', '£1,000', '£5,000'],
      ['Paid out in grants and projects', '£0', 'minus £700', 'minus £700'],
      ['Released from the capital to spend', 'minus £500', '£500', '£0'],
      ['In the fund at the end of 31 December 2026', '£3,500', '£800', '£4,300'],
    ]);
  });

  it('says that capital nobody has given is not known, and never 0', async () => {
    const found = statement({
      fund: { ...statement().fund, keepsCapital: true },
      freeMinor: null,
    });
    stubFetch(page(found));
    open(address(), session());
    expect(await screen.findByText('Not known')).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'Capital' })).toBeNull();
    // Only staff are told how to put it right.
    const notice = screen.getByText('How much of this fund is capital is not known');
    expect(notice.closest('.print\\:hidden')).toBeTruthy();
    expect(statementCsv(found)).toContain(',5000.00,Not known,Not known,');
  });

  it('never names a person who was given a grant', async () => {
    const found = statement({ awards: [person] });
    stubFetch(page(found));
    open(address(), session());
    const table = within(await screen.findByRole('table', { name: /^Awards from the fund/ }));
    expect(table.getByRole('rowheader').textContent).toBe('A personHardship Fund');
    expect(statementCsv(found)).toContain('Awards,A person,Hardship Fund,2026-08-01');
  });

  it('says so where more of a grant came back than was paid in the days', async () => {
    stubFetch(page(statement({ awards: [{ ...person, paidMinor: -364_000 }] })));
    open(address(), session());
    expect(await screen.findByText('£3,640 paid back')).toBeTruthy();
  });

  it('says when the accounts differed, and by how much', async () => {
    stubFetch(page(statement({ differences: [{ on: '2026-09-30', totalMinor: -12_050 }] })));
    open(address(), session());
    expect(await screen.findByText('30 September 2026: £120.50 less in the accounts')).toBeTruthy();
  });

  it('keeps everything meant for staff off the paper, and prints', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    stubFetch(page());
    open(address(), session());
    await userEvent.click(await screen.findByRole('button', { name: 'Print or save as PDF' }));
    expect(print).toHaveBeenCalledOnce();
    const sheet = screen.getByRole('article');
    for (const control of screen.getAllByRole('button')) {
      expect(sheet.contains(control)).toBe(false);
      expect(control.closest('.print\\:hidden')).toBeTruthy();
    }
    expect(within(sheet).queryByRole('link')).toBeNull();
  });

  it('opens at the last finished period, and at the days asked for after that', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T12:00:00Z') });
    const sent = stubFetch({
      ...page(),
      [`GET /funds/${COAST}/accounts-figures`]: ok(
        balances([balance(), balance({ id: id(62), asAt: '2025-03-31' })]),
      ),
      [read('2025-04-01', '2026-03-31')]: ok(statement({ from: '2025-04-01', to: '2026-03-31' })),
      [read('2025-04-01', '2026-06-30')]: ok(statement({ from: '2025-04-01', to: '2026-06-30' })),
    });
    open(`/funds/${COAST}/statement`, session());
    expect(await screen.findByText('In the fund at the end of 31 March 2026')).toBeTruthy();
    const month = screen.getAllByLabelText('Month')[1];
    if (month === undefined) throw new Error('There is no month for the last day.');
    await userEvent.clear(month);
    await userEvent.type(month, '2');
    await userEvent.clear(screen.getAllByLabelText('Year')[1] ?? month);
    await userEvent.click(screen.getByRole('button', { name: 'Show these days' }));
    expect(await screen.findByRole('link', { name: fundsMessages.statementTo })).toBeTruthy();
    await userEvent.clear(screen.getAllByLabelText('Day')[1] ?? month);
    await userEvent.type(screen.getAllByLabelText('Day')[1] ?? month, '30');
    await userEvent.clear(month);
    await userEvent.type(month, '6');
    await userEvent.type(screen.getAllByLabelText('Year')[1] ?? month, '2026');
    await userEvent.click(screen.getByRole('button', { name: 'Show these days' }));
    expect(await screen.findByText('In the fund at the end of 30 June 2026')).toBeTruthy();
    expect(window.location.search).toBe('?from=2025-04-01&to=2026-06-30');
    expect(sent.to(read('2025-04-01', '2026-06-30'))).toHaveLength(1);
  });

  it('says why there is none when the balances do not reach back that far', async () => {
    stubFetch({ ...page(), [read()]: refused(fundsRefusals.statementStart) });
    open(address(), session());
    expect(await screen.findByText(new RegExp(fundsRefusals.statementStart))).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Print or save as PDF' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show these days' })).toBeTruthy();
  });

  it('asks for a balance first where the fund has none', async () => {
    const sent = stubFetch({
      ...page(),
      [`GET /funds/${COAST}/accounts-figures`]: ok(balances()),
    });
    open(`/funds/${COAST}/statement`, session());
    expect(await screen.findByText('There is no balance to start from')).toBeTruthy();
    await waitFor(() => {
      expect(sent.to('GET /fund-periods')).toHaveLength(1);
    });
    expect(
      screen.getByRole('link', { name: "Go to the fund's balances" }).getAttribute('href'),
    ).toBe(`/funds/${COAST}`);
  });
});

describe('the statement as a file', () => {
  it('has the same lines and sums as the paper', () => {
    const lines = statementCsv(statement())
      .replace(/^\uFEFF/, '')
      .trimEnd()
      .split('\r\n');
    expect(lines).toEqual([
      'Part,What,Programme,Day,First day,Last day,Amount,Capital,To spend,Paid in these days,Still to pay,Currency',
      'Statement,Coast fund,,,2026-04-01,2026-12-31,,,,,,',
      'Fund,In the fund at the start of 1 April 2026,,,,,5000.00,,,,,GBP',
      'Fund,Gifts,,,,,1200.00,,,,,GBP',
      'Fund,Paid out in grants and projects,,,,,-700.00,,,,,GBP',
      'Fund,Charges for looking after the fund,,,,,-50.00,,,,,GBP',
      'Fund,In the fund at the end of 31 December 2026,,,,,5450.00,,,,,GBP',
      'Charges,Administration,,2026-10-05,2026-07-01,2026-09-30,50.00,,,,,GBP',
      'Awards,Larkspur Community Hall,Digital Inclusion Fund,2026-07-01,,,1000.00,,,700.00,300.00,GBP',
      'Left,Promised and not yet paid,,2026-12-31,,,300.00,,,,,GBP',
      'Left,Left to spend once that is paid,,2026-12-31,,,5150.00,,,,,GBP',
    ]);
  });

  it('tells capital apart, and shows a formula in a name as words', () => {
    const text = statementCsv(withCapital());
    expect(text).toContain('Released from the capital to spend,,,,,0.00,-500.00,500.00,');
    const [award] = statement().awards;
    const named = award === undefined ? [] : [{ ...award, name: '=1+1' }];
    expect(statementCsv(statement({ awards: named }))).toContain("Awards,'=1+1,");
  });
});
