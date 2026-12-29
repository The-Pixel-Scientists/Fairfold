// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { HeldAnswers, SaveStatus } from './SaveStatus.tsx';

describe('SaveStatus', () => {
  it('is a polite live region from the start, with nothing in it before the first save', () => {
    render(<SaveStatus state={{ status: 'idle' }} />);

    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
  });

  it('says it is saving', () => {
    render(<SaveStatus state={{ status: 'saving' }} />);

    expect(screen.getByRole('status').textContent).toBe('Saving…');
  });

  it('keeps when a draft was saved to itself as the page opens, and says the next save', () => {
    const { rerender } = render(
      <SaveStatus state={{ status: 'saved', at: new Date(2026, 9, 20, 14, 14) }} />,
    );
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('off');

    rerender(<SaveStatus state={{ status: 'saving' }} />);
    expect(screen.getByRole('status').getAttribute('aria-live')).toBeNull();
    rerender(<SaveStatus state={{ status: 'saved', at: new Date(2026, 9, 20, 14, 15) }} />);
    expect(screen.getByRole('status').getAttribute('aria-live')).toBeNull();
  });

  it('says when it saved, in the content style for times', () => {
    const { rerender } = render(
      <SaveStatus state={{ status: 'saved', at: new Date(2026, 9, 20, 14, 14) }} />,
    );
    expect(screen.getByRole('status').textContent).toBe('Saved at 2:14pm');

    rerender(<SaveStatus state={{ status: 'saved', at: new Date(2026, 9, 20, 9, 5) }} />);
    expect(screen.getByRole('status').textContent).toBe('Saved at 9:05am');

    rerender(<SaveStatus state={{ status: 'saved', at: new Date(2026, 9, 20, 17, 0) }} />);
    expect(screen.getByRole('status').textContent).toBe('Saved at 5pm');

    rerender(<SaveStatus state={{ status: 'saved', at: new Date(2026, 9, 20, 0, 30) }} />);
    expect(screen.getByRole('status').textContent).toBe('Saved at 12:30am');

    rerender(<SaveStatus state={{ status: 'saved', at: new Date(2026, 9, 20, 12, 0) }} />);
    expect(screen.getByRole('status').textContent).toBe('Saved at 12pm');
  });

  it('names the day of a save before today when dated, and not of one today', () => {
    const today = new Date();
    const { rerender } = render(
      <SaveStatus
        dated
        state={{ status: 'saved', at: new Date(today.getFullYear(), 0, 1, 14, 14) }}
      />,
    );
    const firstOfJanuary = today.getMonth() === 0 && today.getDate() === 1;
    expect(screen.getByRole('status').textContent).toBe(
      firstOfJanuary ? 'Saved at 2:14pm' : 'Saved on 1 January at 2:14pm',
    );

    rerender(<SaveStatus dated state={{ status: 'saved', at: new Date(2025, 9, 20, 9, 5) }} />);
    expect(screen.getByRole('status').textContent).toBe('Saved on 20 October 2025 at 9:05am');

    const now = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 17, 0);
    rerender(<SaveStatus dated state={{ status: 'saved', at: now }} />);
    expect(screen.getByRole('status').textContent).toBe('Saved at 5pm');
  });

  it('says it did not save, and what to do', () => {
    render(<SaveStatus state={{ status: 'failed' }} />);

    expect(screen.getByRole('status').textContent).toBe(
      'Not saved. Check your connection and try again',
    );
  });

  it('keeps one element as the state changes, so a screen reader announces each change', () => {
    const { rerender } = render(<SaveStatus state={{ status: 'saving' }} />);
    const region = screen.getByRole('status');

    rerender(<SaveStatus state={{ status: 'failed' }} />);

    expect(screen.getByRole('status')).toBe(region);
  });
});

describe('HeldAnswers', () => {
  const when = { id: 'f_when', question: 'When will the work start?', problem: 'Enter a date' };

  it('is a polite live region from the start, and says once that answers are held back', () => {
    const { rerender } = render(<HeldAnswers answers={[]} />);
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');

    rerender(<HeldAnswers answers={[when]} />);
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe('Some answers are not saved yet. Fix them to save them.');
    // A question takes no colon after it, and one on another screen has nothing to link to.
    expect(screen.getByRole('listitem').textContent).toBe('When will the work start? Enter a date');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('links to the field, and moves focus there', () => {
    render(
      <>
        <input id="f_when" aria-label="Start" />
        <HeldAnswers answers={[{ ...when, fieldId: 'f_when' }]} />
      </>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'When will the work start? Enter a date' }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Start' }));
  });

  it('leaves "Saved at" to the other answers while some are held back', () => {
    render(<SaveStatus partly state={{ status: 'saved', at: new Date(2026, 9, 20, 14, 14) }} />);
    expect(screen.getByRole('status').textContent).toBe('Your other answers were saved at 2:14pm');
  });
});
