// SPDX-License-Identifier: AGPL-3.0-or-later

import { Notice } from '../layout/Notice.tsx';

import { useBroughtIntoView } from './useBroughtIntoView.ts';

/**
 * What the last action on a page did, as a notice with a tick, read out
 * politely. Pass the words, or an empty string while there is nothing to
 * say: the region that announces them stays on the page, so a screen reader
 * hears the words that arrive in it. Words that arrive off screen, because the
 * button was far down the page, are brought into view; focus stays put.
 */
export function SaidNotice({ children }: { children: string }) {
  const box = useBroughtIntoView<HTMLDivElement>(children);
  return (
    <div ref={box} role="status" className="scroll-my-4 empty:hidden">
      {children !== '' && <Notice tone="success" title={children} />}
    </div>
  );
}
