// SPDX-License-Identifier: AGPL-3.0-or-later

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { isLongText, LongText } from './LongText.tsx';

const LONG = 'The organisation asked to move the second payment. '.repeat(10).trim();

describe('isLongText', () => {
  it('counts lines and characters against the lines it may show', () => {
    expect(isLongText('Short.')).toBe(false);
    expect(isLongText('one\ntwo\nthree\nfour')).toBe(false);
    expect(isLongText('one\ntwo\nthree\nfour\nfive')).toBe(true);
    expect(isLongText('x'.repeat(320))).toBe(false);
    expect(isLongText('x'.repeat(321))).toBe(true);
    expect(isLongText('x'.repeat(321), 8)).toBe(false);
  });
});

describe('LongText', () => {
  it('shows a short text whole, with no button', () => {
    const { container } = render(<LongText>A short note.</LongText>);

    expect(screen.getByText('A short note.').tagName).toBe('P');
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('.line-clamp-4')).toBeNull();
  });

  it('cuts a long text to its lines, keeps all of it in the page, and opens and closes it', async () => {
    const user = userEvent.setup();
    render(<LongText label="the reason">{LONG}</LongText>);

    const text = screen.getByText(LONG);
    const button = screen.getByRole('button', { name: 'Show all of the reason' });
    expect(text.className).toContain('line-clamp-4');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-controls')).toBe(text.id);

    await user.click(button);
    expect(text.className).not.toContain('line-clamp-4');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.textContent).toContain('Show less');

    await user.click(button);
    expect(text.className).toContain('line-clamp-4');
  });

  it('keeps line breaks, wraps long words, and sits in the element asked for', () => {
    render(
      <LongText as="span" lines={3}>
        {'one\ntwo\nthree\nfour'}
      </LongText>,
    );

    const text = screen.getByText(/one/);
    expect(text.tagName).toBe('SPAN');
    expect(text.className).toContain('whitespace-pre-line');
    expect(text.className).toContain('wrap-anywhere');
    expect(text.className).toContain('line-clamp-3');
    expect(text.parentElement?.tagName).toBe('SPAN');
  });
});
