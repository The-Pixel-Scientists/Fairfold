// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a person has typed on a form and not yet saved is kept in this window,
// so leaving the page, or a session that ends, does not lose it. It is kept
// in memory only, under the signed-in address, and forgotten on sign-out.
//
// A page whose answers can also be saved from somewhere else says which saved
// version it starts from. What was typed is kept with that version, so the
// page can tell when somebody has saved since.

import { useSession } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useEffect, useRef, useState } from 'react';

interface Kept {
  values: unknown;
  /** The saved version these values were typed on top of. */
  basis: string;
}

const kept = new Map<string, Kept>();

export function forgetDrafts(): void {
  kept.clear();
}

export interface Draft<T> {
  values: T;
  change: (values: T) => void;
  /** True when the form opened with what the person had typed before, which is not what is saved. */
  restored: boolean;
  /** True when what was kept was typed on top of a version that is no longer the one saved. */
  moved: boolean;
  /** The saved version the values were typed on top of when the form opened. */
  openedOn: string;
  /** Call once the values are saved. */
  discard: () => void;
  /** Says which saved version the values now follow, for what is kept and for later changes. */
  follow: (basis: string) => void;
}

/**
 * The values of a form: what was kept for `form` if anything, else `saved`.
 * Every change is kept at once. The pages that use it sit inside a signed-in
 * Screen, so the session is ready. `basis` names the version that is saved,
 * for a form that can change somewhere else.
 */
export function useDraft<T>(form: string, saved: T, basis = ''): Draft<T> {
  const { state } = useSession();
  const key = `${state.status === 'ready' ? state.session.user.email : ''}:${form}`;
  const [initial] = useState(() => kept.get(key));
  const [values, setValues] = useState<T>(initial === undefined ? saved : (initial.values as T));
  const following = useRef(basis);

  const discard = useCallback(() => {
    kept.delete(key);
  }, [key]);
  const follow = useCallback(
    (next: string) => {
      following.current = next;
      const entry = kept.get(key);
      if (entry !== undefined) kept.set(key, { ...entry, basis: next });
    },
    [key],
  );

  return {
    values,
    change(next) {
      kept.set(key, { values: next, basis: following.current });
      setValues(next);
    },
    restored: initial !== undefined && JSON.stringify(initial.values) !== JSON.stringify(saved),
    moved: initial !== undefined && initial.basis !== basis,
    openedOn: initial?.basis ?? basis,
    discard,
    follow,
  };
}

/**
 * useOpened() for a form whose `basis` is when its record last changed (ADR
 * 0089). What was typed on an older copy still counts as typed on it, however
 * often the person leaves the page and comes back.
 */
export function useOpenedDraft<T>({ openedOn, follow }: Draft<T>) {
  useEffect(() => {
    follow(openedOn);
  }, [follow, openedOn]);
  return useOpened({ updatedAt: openedOn === '' ? null : openedOn });
}
