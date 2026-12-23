// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one file inside a zip archive (ADR 0031), from archives built here:
// what it unpacks, and every shape it refuses.

import { describe, expect, it } from 'vitest';

import { zipOf } from './fixtures/zip.test.ts';
import { Refused } from './parse.ts';
import { isZip, onlyFile } from './unzip.ts';

const TEXT = 'Charity Number,Charity Name\r\n'.repeat(200);

describe('a zip of one file', () => {
  it.each([
    ['compressed', 8],
    ['stored', 0],
  ] as const)('unpacks a %s file', async (_name, method) => {
    const archive = zipOf([['register.csv', TEXT]], { method });
    expect(isZip(archive)).toBe(true);
    expect((await onlyFile(archive, 1_000_000)).toString()).toBe(TEXT);
  });

  it('knows a CSV is not one', () => {
    expect(isZip(Buffer.from(TEXT))).toBe(false);
    expect(isZip(Buffer.alloc(0))).toBe(false);
  });

  it('stops at the most it may unpack, whatever size the archive claims', async () => {
    const archive = zipOf([['register.csv', TEXT]]);
    await expect(onlyFile(archive, 100)).rejects.toThrow(Refused);
    await expect(
      onlyFile(zipOf([['register.csv', TEXT]], { claimedSize: 10 }), 100),
    ).rejects.toThrow(Refused);
  });

  it('refuses two files, an encrypted one, and an archive cut short', async () => {
    const two = zipOf([
      ['a.csv', TEXT],
      ['b.csv', TEXT],
    ]);
    const encrypted = zipOf([['a.csv', TEXT]], { flags: 1 });
    const whole = zipOf([['a.csv', TEXT]]);
    for (const archive of [two, encrypted, whole.subarray(0, 40), whole.subarray(20)]) {
      await expect(onlyFile(archive, 1_000_000)).rejects.toThrow(Refused);
    }
  });
});
