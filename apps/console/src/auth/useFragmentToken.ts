// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from 'react';

const tokenInAddress = () => new URLSearchParams(window.location.hash.slice(1)).get('token');

/** Takes the fragment out of the address bar and the history entry. */
export function clearFragment(): void {
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', `${pathname}${search}`);
}

/**
 * The token from an emailed link, which carries it after `#token=`. A
 * fragment is never sent to a server or written to a log. The page reads it,
 * keeps it in memory, and takes it out of the address bar and the
 * history entry, so it cannot be copied, bookmarked or found again by
 * pressing Back. Nothing is stored anywhere else.
 *
 * A newer link opened in the same tab changes only the fragment, which loads
 * nothing, so the page is told of the new token. Give the part that uses it
 * `key={token}`, so it starts again.
 */
export function useFragmentToken(): string | null {
  const [token, setToken] = useState(tokenInAddress);

  useEffect(() => {
    if (window.location.hash !== '') clearFragment();
    const onHashChange = () => {
      const opened = tokenInAddress();
      // A link to somewhere on the page has a fragment too, and carries no token.
      if (opened === null) return;
      setToken(opened);
      clearFragment();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  return token;
}
