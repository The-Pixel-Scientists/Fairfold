// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { scrollBehavior } from '../focus.ts';
import { KEEP_AFTER_MS } from '../router/focusKeeper.ts';

/**
 * How long to wait before looking: until focus has settled after the action,
 * since focus moving to a control further down scrolls the page itself.
 */
const LOOK_AFTER_MS = KEEP_AFTER_MS + 150;

/**
 * For the words that say what an action did, or what went wrong: brings them
 * into view when they arrive and are off screen, as they are when the button
 * was far down a long list (#680). Focus stays where it is, the page does
 * not move when the words can already be seen, and it moves at once, without
 * gliding, for someone who has asked for less motion.
 */
export function useBroughtIntoView<T extends HTMLElement>(words: string): RefObject<T | null> {
  const box = useRef<T>(null);
  useEffect(() => {
    if (words === '') return undefined;
    const timer = setTimeout(() => {
      const element = box.current;
      if (element === null) return;
      const { top, bottom, height } = element.getBoundingClientRect();
      // Nothing is drawn (the words went again), or all of it can be seen.
      if (height === 0 || (top >= 0 && bottom <= window.innerHeight)) return;
      element.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
    }, LOOK_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [words]);
  return box;
}
