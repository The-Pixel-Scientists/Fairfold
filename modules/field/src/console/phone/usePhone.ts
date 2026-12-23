// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Opens this browser's phone for one organisation. A Web Lock keeps it to
// one tab at a time, so two never write over each other.

import { useEffect, useState } from 'react';

import { serverApi } from './api.ts';
import { Phone } from './phone.ts';
import { browserStore } from './store.ts';

export type Opened =
  | { readonly status: 'opening' }
  | { readonly status: 'unsupported' }
  /** Another tab has it. This one takes over when that closes. */
  | { readonly status: 'elsewhere' }
  | { readonly status: 'ready'; readonly phone: Phone };

/** Say another tab has it only after waiting this long, since a reload takes a moment to let go. */
const WAIT_MS = 800;

const supported = () =>
  window.isSecureContext &&
  typeof indexedDB !== 'undefined' &&
  'locks' in navigator &&
  'serviceWorker' in navigator &&
  typeof createImageBitmap === 'function';

export function useBrowserPhone(slug: string): Opened {
  const [opened, setOpened] = useState<Opened>(() => ({
    status: supported() ? 'opening' : 'unsupported',
  }));

  useEffect(() => {
    if (!supported()) return undefined;
    const leaving = new AbortController();
    let letGo: () => void = () => undefined;
    let phone: Phone | null = null;
    const timer = setTimeout(() => {
      setOpened((now) => (now.status === 'opening' ? { status: 'elsewhere' } : now));
    }, WAIT_MS);
    const hold = async () => {
      clearTimeout(timer);
      try {
        phone = new Phone(await browserStore(slug), serverApi);
        await phone.start();
      } catch {
        // A private window, or storage the browser refuses.
        setOpened({ status: 'unsupported' });
        return;
      }
      if (leaving.signal.aborted) return;
      setOpened({ status: 'ready', phone });
      await new Promise<void>((resolve) => {
        letGo = resolve;
        if (leaving.signal.aborted) resolve();
      });
    };
    navigator.locks
      .request(`fairfold-field-${slug}`, { signal: leaving.signal }, hold)
      .catch(() => undefined);
    return () => {
      clearTimeout(timer);
      leaving.abort();
      // What was typed is written down before another tab may take over.
      void (phone?.write() ?? Promise.resolve()).finally(() => {
        letGo();
      });
      setOpened({ status: 'opening' });
    };
  }, [slug]);

  return opened;
}
