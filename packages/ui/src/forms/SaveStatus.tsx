// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';

import { cx } from '../cx.ts';

export type SaveState =
  | { readonly status: 'idle' }
  | { readonly status: 'saving' }
  | { readonly status: 'saved'; readonly at: Date }
  | { readonly status: 'failed' };

export interface SaveStatusProps {
  state: SaveState;
  /** Name the day too when it saved before today, for a draft kept for days ("Saved on 10 December at 2:14pm"). */
  dated?: boolean;
  className?: string;
}

/** As the content style guide writes a time: "2:14pm", and "2pm" on the hour. */
function clockTime(time: Date): string {
  const hours = time.getHours();
  const minutes = time.getMinutes();
  const hour = hours % 12 === 0 ? 12 : hours % 12;
  const past = minutes === 0 ? '' : `:${String(minutes).padStart(2, '0')}`;
  return `${String(hour)}${past}${hours < 12 ? 'am' : 'pm'}`;
}

/** "10 December", with the year when it is not this year's. */
function dayOf(time: Date, now: Date): string {
  return time.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    ...(time.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

function textOf(state: SaveState, dated: boolean): string {
  switch (state.status) {
    case 'idle':
      return '';
    case 'saving':
      return 'Saving…';
    case 'saved': {
      const now = new Date();
      return dated && state.at.toDateString() !== now.toDateString()
        ? `Saved on ${dayOf(state.at, now)} at ${clockTime(state.at)}`
        : `Saved at ${clockTime(state.at)}`;
    }
    case 'failed':
      return 'Not saved. Check your connection and try again';
  }
}

/**
 * Says whether an answer is safe: "Saving…", "Saved at 2:14pm", or "Not
 * saved. Check your connection and try again". The element is on the page
 * from the start, so a screen reader announces each change politely. Nothing
 * is shown before the first save. What it says as the page opens, such as when
 * a draft was last saved, is there to read but is not announced.
 */
export function SaveStatus({ state, dated = false, className }: SaveStatusProps) {
  const text = textOf(state, dated);
  const [arrival] = useState(text);
  return (
    <p
      role="status"
      aria-live={text !== '' && text === arrival ? 'off' : undefined}
      className={cx(
        'text-body',
        state.status === 'failed' ? 'font-medium text-danger' : 'text-muted',
        className,
      )}
    >
      {text}
    </p>
  );
}
