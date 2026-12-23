// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { cellsOf, votersIn } from './voterText.ts';

describe('people pasted for a register', () => {
  it('takes an address on each line, with or without a name', () => {
    expect(votersIn('a@example.org\nb@example.org, Bea Voter\n\n').voters).toEqual([
      { email: 'a@example.org', name: '' },
      { email: 'b@example.org', name: 'Bea Voter' },
    ]);
  });

  it('reads the columns of a CSV by their headings, and leaves the rest out', () => {
    const text =
      'Ref,First name,Last name,Email address,Phone\r\n7,Cal,"Voter, Jr",c@example.org,01632 960001\r\n';
    expect(votersIn(text)).toEqual({
      voters: [{ email: 'c@example.org', name: 'Cal Voter, Jr' }],
      unread: [],
      repeated: 0,
    });
  });

  it("reads a mail program's list", () => {
    expect(votersIn('Dee Voter <d@example.org>').voters).toEqual([
      { email: 'd@example.org', name: 'Dee Voter' },
    ]);
  });

  it('says which lines hold no address, and counts one person once', () => {
    expect(votersIn('e@example.org\nnot an address\nE@example.org')).toEqual({
      voters: [{ email: 'e@example.org', name: '' }],
      unread: [2],
      repeated: 1,
    });
  });

  it('keeps commas and quotes inside a quoted cell', () => {
    expect(cellsOf('"one, two","say ""yes""";three')).toEqual(['one, two', 'say "yes"', 'three']);
  });
});
