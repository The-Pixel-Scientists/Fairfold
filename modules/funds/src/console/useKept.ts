// SPDX-License-Identifier: AGPL-3.0-or-later

import { useLoad } from '@pixel-scientists/ui';
import type { Loaded } from '@pixel-scientists/ui';
import { useState } from 'react';

/** Reads by the part of `key` before the slash. What follows it only counts the times to read it again. */
export const again =
  <T>(load: (fundId: string) => Promise<T>) =>
  (key: string) =>
    load(key.split('/')[0] ?? '');

/**
 * What a panel reads, and `keep` to show the answer to a change in its place.
 * When the key changes it is read again, with what is there shown until then.
 */
export function useKept<T>(
  load: (key: string) => Promise<T>,
  key: string,
): { state: Loaded<T>; retry: () => void; keep: (value: T) => void } {
  const { state, retry } = useLoad(load, key);
  const [kept, setKept] = useState<{ over: Loaded<T>; value: T } | null>(null);
  return {
    // A newer read is a new state, so it is shown and not what was kept over the one before.
    state: kept !== null && kept.over === state ? { status: 'ready', value: kept.value } : state,
    retry,
    keep: (value) => {
      setKept({ over: state, value });
    },
  };
}
