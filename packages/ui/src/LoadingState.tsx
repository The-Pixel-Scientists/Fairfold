// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from 'react';

import { cx } from './cx.ts';

/** Most reads are quicker than this, and a screen reader would say "Loading" after what it loaded. */
export const SAY_LOADING_AFTER_MS = 500;

export interface LoadingStateProps {
  /** Says what is loading. Defaults to "Loading". */
  label?: string;
  className?: string;
}

/**
 * A visual cue for a page or list that is loading. The words are always on
 * show; the spinner is decoration and stands still when the person has asked
 * for reduced motion. A screen reader is told only once the load has gone on
 * for half a second. A live region that arrives with its text is not reliably
 * announced, so announce a result with useAnnounce, not from here.
 */
export function LoadingState({ label = 'Loading', className }: LoadingStateProps) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSlow(true);
    }, SAY_LOADING_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return (
    <div
      role="status"
      className={cx('flex items-center gap-3 p-gutter text-body text-muted', className)}
    >
      <span
        aria-hidden="true"
        className="size-4 shrink-0 rounded-full border-2 border-divider border-t-accent motion-safe:animate-spin"
      />
      <span aria-hidden={slow ? undefined : true}>{label}…</span>
    </div>
  );
}
