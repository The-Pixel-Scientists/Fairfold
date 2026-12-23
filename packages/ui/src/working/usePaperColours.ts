// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect } from 'react';

/** Light colours for as long as the page is being printed, then the person's own scheme again. */
export function usePaperColours() {
  useEffect(() => {
    const root = document.documentElement;
    let onScreen: string | undefined;
    const toPaper = () => {
      onScreen = root.dataset.scheme;
      root.dataset.scheme = 'light';
    };
    const toScreen = () => {
      if (onScreen !== undefined) root.dataset.scheme = onScreen;
      onScreen = undefined;
    };
    window.addEventListener('beforeprint', toPaper);
    window.addEventListener('afterprint', toScreen);
    return () => {
      window.removeEventListener('beforeprint', toPaper);
      window.removeEventListener('afterprint', toScreen);
      toScreen();
    };
  }, []);
}
