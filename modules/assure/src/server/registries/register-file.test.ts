// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The charity registers' files (ADR 0031), read from invented charities in
// the layouts the two regulators publish: which columns are taken, what is
// left out, and what refuses a file whole.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { Refused } from './parse.ts';
import { checkRegister, dayOf, MIN_CHARITIES, penceOf, registerRows } from './register-file.ts';

const file = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}.csv`, import.meta.url), 'utf8');

const OSCR = file('oscr-register');
const FORMER = file('oscr-former-register');
const CCNI = file('ccni-register');

describe('a register file', () => {
  it("reads OSCR's charities by the columns' names", () => {
    expect(registerRows('oscr', OSCR)).toEqual([
      {
        identifier: 'SC999001',
        name: 'Invented Glen Community Trust',
        status: 'registered',
        registered_on: '2006-04-01',
        removed_on: null,
        accounts_period_end: '2026-03-31',
        income_minor: 12_500_000,
        expenditure_minor: 11_825_000,
      },
      {
        identifier: 'SC999002',
        name: 'Invented Harbour Players, The "Quay" Group',
        status: 'registered',
        registered_on: '2019-09-14',
        removed_on: null,
        accounts_period_end: null,
        income_minor: null,
        expenditure_minor: null,
      },
      // An income below zero is one we cannot show as an amount, so it is left out.
      expect.objectContaining({
        identifier: 'SC999003',
        accounts_period_end: '2025-12-31',
        income_minor: null,
        expenditure_minor: 120_000,
      }),
    ]);
  });

  it("reads the names OSCR's own field list gives the same columns", () => {
    const documented = OSCR.replace('Registered Date', 'Registration Date')
      .replace('Most recent year income', 'Income')
      .replace('Most recent year expenditure', 'Expenditure');
    expect(registerRows('oscr', documented)).toEqual(registerRows('oscr', OSCR));
  });

  it('reads former charities as removed, with the day they left', () => {
    expect(registerRows('oscr', FORMER, true)[0]).toMatchObject({
      identifier: 'SC999004',
      status: 'removed',
      registered_on: '1992-01-01',
      removed_on: '2024-06-30',
    });
  });

  it("reads CCNI's charities, and leaves out the parts of one", () => {
    expect(registerRows('ccni', CCNI)).toEqual([
      {
        identifier: '199901',
        name: 'Invented Lough Trust',
        status: 'registered',
        registered_on: '2014-05-12',
        removed_on: null,
        accounts_period_end: '2026-03-31',
        income_minor: 4_250_000,
        expenditure_minor: 4_010_050,
      },
      expect.objectContaining({ identifier: '199902', status: 'removed', removed_on: null }),
    ]);
  });

  it('never takes an address, wherever the file puts it', () => {
    const rows = JSON.stringify([registerRows('oscr', OSCR), registerRows('ccni', CCNI)]);
    expect(rows).not.toMatch(/Invented Street|Invented Road|Testtown|ZZ1/);
  });

  it.each([
    ['a missing column', OSCR.replace('Year End', 'Something else')],
    ['a row of the wrong width', `${OSCR}"SC999009","Short"\r\n`],
    ["a number that is not the register's", OSCR.replace('SC999003', '999003')],
    ['a blank name', OSCR.replace('Invented Moorland Fund', ' ')],
    ['an open quote', `${OSCR}"SC999009`],
    ['a web page', '<!doctype html><title>Not found</title>'],
    ['nothing', ''],
  ])('refuses %s', (_name, body) => {
    expect(() => registerRows('oscr', body)).toThrow(Refused);
  });

  it('refuses a file of former charities that does not say when they left', () => {
    expect(() => registerRows('oscr', OSCR, true)).toThrow(Refused);
  });
});

describe('dates and amounts', () => {
  it.each([
    ['31/03/2026', '2026-03-31'],
    ['1/4/2026 00:00:00', '2026-04-01'],
    ['2026-03-31T00:00:00', '2026-03-31'],
    ['31 March 2026', '2026-03-31'],
    ['5 Sept 2026', '2026-09-05'],
    ['31/02/2026', null],
    ['03/2026', null],
    ['', null],
  ])('reads %j as %j', (cell, day) => {
    expect(dayOf(cell)).toBe(day);
  });

  it.each([
    ['125000', 12_500_000],
    ['£1,250.5', 125_050],
    ['0', 0],
    ['-1', null],
    ['1e9', null],
    ['', null],
    ['999999999999', null],
  ])('reads %j as %j pence', (cell, pence) => {
    expect(penceOf(cell)).toBe(pence);
  });
});

describe('a whole register', () => {
  const files = { current: OSCR, former: FORMER };

  it('keeps a charity that left and came back as registered', () => {
    const checked = checkRegister('oscr', files, null, 1);
    expect(checked).toMatchObject({ ok: true });
    const rows = checked.ok ? checked.rows : [];
    expect(rows).toHaveLength(4);
    expect(rows.find(({ identifier }) => identifier === 'SC999001')).toMatchObject({
      status: 'registered',
      registered_on: '2006-04-01',
    });
  });

  it('refuses a part file, one far smaller than the last, and the same charity twice', () => {
    expect(checkRegister('oscr', files, null)).toEqual({
      ok: false,
      failure: 'register_too_small',
    });
    expect(MIN_CHARITIES.oscr).toBeGreaterThan(MIN_CHARITIES.ccni);
    expect(checkRegister('oscr', files, 5, 1)).toEqual({ ok: false, failure: 'register_shrank' });
    expect(checkRegister('oscr', files, 4, 1)).toMatchObject({ ok: true });
    const twice = OSCR.replace('SC999003', 'SC999002');
    expect(checkRegister('oscr', { current: twice, former: null }, null, 1)).toEqual({
      ok: false,
      failure: 'register_refused',
    });
  });
});
