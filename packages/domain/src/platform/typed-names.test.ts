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
});
