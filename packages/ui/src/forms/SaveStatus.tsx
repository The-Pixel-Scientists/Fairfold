// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';
import { dateFormatOf, formatClock } from '@pixel-scientists/domain/platform';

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
const clockTime = (time: Date): string => formatClock(time.getHours(), time.getMinutes());

/** "10 December", with the year when it is not this year's. */
function dayOf(time: Date, now: Date): string {
  return dateFormatOf({
    day: 'numeric',
    month: 'long',
    ...(time.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(time);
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
