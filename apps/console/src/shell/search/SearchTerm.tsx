// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The term someone took from the header's box to the page of results. It can
// be a person's name, so it is held in memory only: never in the address, the
// browser's history or its storage. Reloading the page forgets it, and it is
// given back only to the person who typed it.

import { useSession } from '@pixel-scientists/ui';
import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

interface Held {
  readonly term: string;
  readonly hold: (term: string) => void;
}

const SearchTermContext = createContext<Held>({ term: '', hold: () => undefined });

export function SearchTermProvider({ children }: { children: ReactNode }) {
  const { state } = useSession();
  const person = state.status === 'ready' ? state.session.user.email : null;
  const [held, setHeld] = useState<{ person: string; term: string } | null>(null);
  const value = useMemo(
    () => ({
      term: held !== null && held.person === person ? held.term : '',
      hold: (term: string) => {
        if (person !== null) setHeld({ person, term });
      },
    }),
    [person, held],
  );
  return <SearchTermContext.Provider value={value}>{children}</SearchTermContext.Provider>;
}

export const useSearchTerm = (): Held => useContext(SearchTermContext);
