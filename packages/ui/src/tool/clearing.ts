// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Settings that say how many years to keep people's records. A shorter time
// can clear some of them overnight, so whoever saves it reads how many first
// and says yes.

import { useRef, useState } from 'react';
import type { RefObject } from 'react';

export interface AskBeforeClearing<Found> {
  /** What to ask about, while the question is on the page. */
  readonly asking: (Found & { readonly years: number }) | null;
  /** Whether a save has to wait for an answer. It then puts the question on the page. */
  readonly mustAsk: (years: number | null) => Promise<boolean>;
  /** Yes: saves the form again, without asking about that number a second time. */
  readonly agree: () => Promise<void>;
  readonly close: () => void;
}

/** `form` is the form that is saved, and `kept` the number of years saved now. `find` answers null when it would clear nobody. */
export function useAskBeforeClearing<Found extends object>(
  form: RefObject<HTMLFormElement | null>,
  kept: number | null,
  find: (years: number) => Promise<Found | null>,
): AskBeforeClearing<Found> {
  const agreed = useRef(kept);
  const [asking, setAsking] = useState<(Found & { readonly years: number }) | null>(null);
  return {
    asking,
    async mustAsk(years) {
      if (years === null || years === agreed.current) return false;
      const found = await find(years);
      if (found !== null) setAsking({ ...found, years });
      return found !== null;
    },
    agree() {
      agreed.current = asking?.years ?? agreed.current;
      setAsking(null);
      form.current?.requestSubmit();
      return Promise.resolve();
    },
    close() {
      setAsking(null);
    },
  };
}
