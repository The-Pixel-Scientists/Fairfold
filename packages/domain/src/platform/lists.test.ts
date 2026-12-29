// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { csvCell, csvText } from './lists.ts';

describe('csvCell', () => {
  it.each([
    ['a negative number', -12.5, '-12.5'],
    ['a negative whole number', -3, '-3'],
    ['minus zero', -0, '0'],
    ['a refund in pounds and pence', '-12.50', '-12.50'],
    ['an overspend with no pence', '-500', '-500'],
    ['a large negative amount', '-1234567.89', '-1234567.89'],
  ])('writes %s plain, so a spreadsheet adds it up', (_name, cell, expected) => {
    expect(csvCell(cell)).toBe(expected);
  });

  it.each([
    ['a sum', '-2+3', "'-2+3"],
    ['a command', '-2+3+cmd|x!A0', "'-2+3+cmd|x!A0"],
    ['a minus sign alone', '-', "'-"],
    ['a number with an exponent', '-1e5', "'-1e5"],
    ['a number with two points', '-1.2.3', "'-1.2.3"],
    ['a number with a space first', ' -12.50', "' -12.50"],
    ['a number with a line after it', '-12.50\n=1+1', `"'-12.50\n=1+1"`],
    ['a number with a currency sign', '-£12.50', "'-£12.50"],
    ['a number with a full-width minus sign', '－12.50', "'－12.50"],
    ['a phone number', '+447700900123', "'+447700900123"],
    ['a number that is not one', Number.NEGATIVE_INFINITY, "'-Infinity"],
    ['an equals sign', '=1+1', "'=1+1"],
    ['an at sign', '@SUM(A1)', "'@SUM(A1)"],
    ['a tab', '\t=1+1', "'\t=1+1"],
    ['a carriage return', '\r=1+1', `"'\r=1+1"`],
  ])('still writes %s as text', (_name, cell, expected) => {
    expect(csvCell(cell)).toBe(expected);
  });
});

describe('csvText', () => {
  it('keeps negative amounts as numbers beside text that is made safe', () => {
    expect(
      csvText(
        ['Fund', 'Free'],
        [
          ['General', '1000.00'],
          ['-Winter appeal', '-500.00'],
          ['=Hardship', -250],
        ],
      ),
    ).toBe("\uFEFFFund,Free\r\nGeneral,1000.00\r\n'-Winter appeal,-500.00\r\n'=Hardship,-250\r\n");
  });
});
