// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { refusalOf } from './upload-scan.ts';

const file = { name: 'Accounts.pdf', bytes: 12_000_000 };
const found = { verdict: 'clean', type: 'application/pdf', bytes: 12_000_000 } as const;

describe('why a file sent in parts is not taken', () => {
  it.each([
    ['nothing, when it is what its name says', found, null],
    ['a virus, whatever else it is', { ...found, verdict: 'infected', type: null }, 'infected'],
    ['a scan that could not read it', { ...found, verdict: 'error' }, 'not_checked'],
    ['a size other than was promised', { ...found, bytes: 11_999_999 }, 'not_checked'],
    ['a type we do not take, or a macro', { ...found, type: null }, 'type_not_allowed'],
    ['a name of another type', { ...found, type: 'image/png' }, 'wrong_extension'],
  ] as const)('%s', (_, inspection, refusal) => {
    expect(refusalOf(inspection, file)).toBe(refusal);
  });
});
