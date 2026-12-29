// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { greeting, GREETED_NAME_MAX, holdsAddress } from './typed-names.ts';

describe('holdsAddress', () => {
  it.each([
    'Dr Priya Shah',
    'Dr. Priya Shah',
    'J.R. Shah',
    'J. R. Shah',
    'Shah, Priya (Mrs)',
    'Seán Ó Briain',
    "Niamh O'Connor-Lloyd Jr.",
    '山田 太郎',
    'के. आर. नारायणन',
  ])('lets a name through: %s', (name) => {
    expect(holdsAddress(name)).toBe(false);
  });

  it.each([
    'priya@example.org',
    'Priya https://example.test/x',
    'Priya www.example.test',
    'Priya WWW.example',
    'Priya example.test',
    'Priya account-check.example',
    'Priya example。test',
    'Priya \\\\server\\share',
    'Priya example\u2024test',
    'Priya example\uFE52test',
    'Priya ｗｗｗ．example',
    'Priya example.भारत',
    'J.Smith',
    'Priya Shah (she/her)',
  ])('finds an address: %s', (name) => {
    expect(holdsAddress(name)).toBe(true);
  });
});

describe('greeting', () => {
  it('greets by a name of an ordinary length', () => {
    expect(greeting(' Dr. Priya Shah ')).toBe('Hello Dr. Priya Shah,');
    expect(greeting('P'.repeat(GREETED_NAME_MAX))).toBe(`Hello ${'P'.repeat(GREETED_NAME_MAX)},`);
  });

  it('greets nobody by name where the name is long, empty or holds an address', () => {
    expect(greeting('P'.repeat(GREETED_NAME_MAX + 1))).toBe('Hello,');
    expect(greeting('  ')).toBe('Hello,');
    expect(greeting('Priya example.test')).toBe('Hello,');
  });

  it('greets nobody by name where the text does not read as a name', () => {
    expect(greeting('Re: Priya Shah')).toBe('Hello,');
    expect(greeting('Re： Priya Shah')).toBe('Hello,');
    expect(greeting('Priya Shah, flat 12')).toBe('Hello,');
    expect(greeting('Priya Shah ١٢')).toBe('Hello,');
    expect(greeting('Priya Shah 3rd')).toBe('Hello Priya Shah 3rd,');
  });
});
