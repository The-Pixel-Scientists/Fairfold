// SPDX-License-Identifier: AGPL-3.0-or-later

import { Notice } from '../layout/Notice.tsx';

/**
 * What the last action on a page did, as a notice with a tick, read out
 * politely. Pass the words, or an empty string while there is nothing to
 * say: the region that announces them stays on the page, so a screen reader
 * hears the words that arrive in it.
 */
export function SaidNotice({ children }: { children: string }) {
  return (
    <div role="status" className="empty:hidden">
      {children !== '' && <Notice tone="success" title={children} />}
    </div>
  );
}
