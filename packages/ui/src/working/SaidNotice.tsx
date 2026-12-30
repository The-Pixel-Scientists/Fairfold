// SPDX-License-Identifier: AGPL-3.0-or-later

import { useImperativeHandle } from 'react';
import type { ReactNode, Ref } from 'react';

import { Notice } from '../layout/Notice.tsx';

import { useBroughtIntoView } from './useBroughtIntoView.ts';

/**
 * What the last action on a page did, as a notice with a tick, read out
 * politely. Pass the words, or an empty string while there is nothing to
 * say: the region that announces them stays on the page, so a screen reader
 * hears the words that arrive in it. Words that arrive off screen, because the
 * button was far down the page, are brought into view; focus stays put.
 *
 * Where the button that was pressed goes with what it did, pass a `ref` and
 * focus the notice through it, so a keyboard carries on from there.
 */
export function SaidNotice({
  children,
  link,
  ref,
}: {
  children: string;
  /** A link to what the action made, under the words. */
  link?: ReactNode;
  /** Lets the page focus the notice. Tab still passes over it. */
  ref?: Ref<HTMLElement>;
}) {
  const box = useBroughtIntoView<HTMLDivElement>(children);
  useImperativeHandle<HTMLElement | null, HTMLElement | null>(ref, () => box.current, [box]);
  return (
    <div
      ref={box}
      role="status"
      tabIndex={ref === undefined ? undefined : -1}
      className="scroll-my-4 empty:hidden"
    >
      {children !== '' && (
        <Notice tone="success" title={children}>
          {link}
        </Notice>
      )}
    </div>
  );
}
