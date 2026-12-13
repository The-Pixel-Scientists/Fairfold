// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { nameOf } from './Outline.tsx';

const content = (body: string) => ({
  id: 'f_note',
  type: 'content' as const,
  body,
  conditions: [],
});

describe('a question row’s name', () => {
  it('shows short text to read whole', () => {
    expect(
      nameOf(
        content(
          'Five questions, about two minutes. We do not ask your name, and we only publish totals.',
        ),
      ),
    ).toBe(
      'Five questions, about two minutes. We do not ask your name, and we only publish totals.',
    );
  });

  it('cuts long text at a word and ends it with an ellipsis', () => {
    const name = nameOf(content(`${'word '.repeat(40)}end`));
    expect(name.endsWith('word…')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(121);
  });

  it('joins lines of text to read into one', () => {
    expect(nameOf(content('First line.\n\nSecond line.'))).toBe('First line. Second line.');
  });
});
