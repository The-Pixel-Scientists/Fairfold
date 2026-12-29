// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { codeFrom, codesFromFile, readCodes, writeCodes } from './code-list.ts';

describe('a list of codes typed or pasted', () => {
  it('reads a code and a name to a line, however they are separated', () => {
    expect(readCodes('4000, Grants awarded\n\n2200\tGrants, payable\r\n1200;"Bank, main"')).toEqual(
      {
        codes: [
          { code: '4000', name: 'Grants awarded' },
          { code: '2200', name: 'Grants, payable' },
          { code: '1200', name: 'Bank, main' },
        ],
        lines: [1, 3, 4],
      },
    );
  });

  it('gives a name with no code one made from it, and shows only the name again', () => {
    const { codes } = readCodes('Grants & awards\nExpenses:Café');
    expect(codes).toEqual([
      { code: 'Grants - awards', name: 'Grants & awards' },
      { code: 'Expenses:Cafe', name: 'Expenses:Café' },
    ]);
    expect(writeCodes(codes)).toBe('Grants & awards\nExpenses:Café');
  });

  it.each([
    [{ code: '4000', name: 'Grants, restricted' }],
    [{ code: 'Grants- restricted', name: 'Grants, restricted' }],
    [{ code: '4000', name: '4000' }],
  ])('writes %o so that it reads back the same', (code) => {
    expect(readCodes(writeCodes([code])).codes).toEqual([code]);
  });

  it('makes a code no longer than one may be', () => {
    expect(codeFrom('é'.repeat(300))).toBe('e'.repeat(100));
  });
});

describe('a list of codes from a file', () => {
  it('finds the two columns by their headings', () => {
    expect(
      codesFromFile(
        '*Type,*Code,*Name\r\nExpense,4000,"Grants, restricted"\r\n,,\r\nBank,1200,Main',
      ),
    ).toBe('4000, Grants, restricted\n1200, Main');
  });

  it('takes the first two where none is known', () => {
    expect(codesFromFile('4000;Grants;x\n1200;Main;y')).toBe('4000, Grants\n1200, Main');
  });

  it('takes names alone from a package that has no codes', () => {
    expect(codesFromFile('Full name,Type\nGrants,Expenses\nMain account,Bank')).toBe(
      'Grants\nMain account',
    );
  });

  it('keeps a semicolon, a tab or a comma inside quotation marks in the name', () => {
    expect(
      codesFromFile('Code;Name\r\n4000;"Grants; restricted"\r\n4010;"Gifts, ""in kind"""\r\n'),
    ).toBe('4000, Grants; restricted\n4010, Gifts, "in kind"');
    expect(codesFromFile('Code\tName\n4000\t"Grants\trestricted"\n1200\tMain')).toBe(
      '4000, Grants restricted\n1200, Main',
    );
    // What the box holds reads back as the same codes and names.
    expect(readCodes('4000, Grants; restricted').codes).toEqual([
      { code: '4000', name: 'Grants; restricted' },
    ]);
  });
});
