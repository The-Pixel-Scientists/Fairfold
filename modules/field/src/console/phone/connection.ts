// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether this phone can reach the server as the member it belongs to, and
// if not, why not. Read from the console's own session, which the phone
// never extends (ADR 0080).

import type { FormatCountry } from '@pixel-scientists/domain/platform';
import { useCan, useSession } from '@pixel-scientists/ui';
import { useEffect, useState, useSyncExternalStore } from 'react';

export type Connection =
  | { readonly kind: 'checking' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'signed-out' }
  /** Signed in, but to another organisation. */
  | { readonly kind: 'elsewhere' }
  /** Signed in as someone other than the member who set the phone up. */
  | { readonly kind: 'someone-else' }
  | { readonly kind: 'no-access' }
  | { readonly kind: 'ready'; readonly membershipId: string; readonly formats?: FormatCountry };

function watchSignal(changed: () => void) {
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  return () => {
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
  };
}

/** How often to try again when the server could not be reached and the browser gives no word that it can be. */
const RETRY_MS = 20_000;

/** False when the browser knows there is no signal. True says little: the server may still be out of reach. */
const useSignal = () => useSyncExternalStore(watchSignal, () => navigator.onLine);

export function useConnection(
  slug: string,
  owner: string | null,
): {
  connection: Connection;
  /** Counts each time it is worth trying the server again. */ tries: number;
} {
  const { state, refresh } = useSession();
  const allowed = useCan('field.work.use');
  const signal = useSignal();
  const [tries, setTries] = useState(0);
  const unreached = state.status === 'failed';

  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      refresh().then(
        () => {
          setTries((count) => count + 1);
        },
        () => undefined,
      );
    };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    const timer = unreached ? setInterval(again, RETRY_MS) : undefined;
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [refresh, unreached]);

  const decide = (): Connection => {
    if (!signal || state.status === 'failed') return { kind: 'offline' };
    if (state.status === 'loading') return { kind: 'checking' };
    if (state.status === 'signed-out') return { kind: 'signed-out' };
    const { mfa, activeMembership, formats } = state.session;
    if (mfa === 'enrol' || mfa === 'verify') return { kind: 'signed-out' };
    if (activeMembership?.tenant.slug !== slug) return { kind: 'elsewhere' };
    if (owner !== null && activeMembership.id !== owner) return { kind: 'someone-else' };
    if (!allowed) return { kind: 'no-access' };
    const chosen = formats?.own ?? formats?.organisation;
    return {
      kind: 'ready',
      membershipId: activeMembership.id,
      ...(chosen === undefined ? {} : { formats: chosen }),
    };
  };
  return { connection: decide(), tries };
}
