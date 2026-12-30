// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button } from '../Button.tsx';

/** What the control that clears a list is called: only what this list has. */
export function clearListLabel(search: boolean, filters: boolean): string {
  if (search && filters) return 'Clear the search and filters';
  return search ? 'Clear the search' : 'Clear the filters';
}

const SEARCH = 'input[type="search"]:not([disabled])';
const FILTER =
  'select:not([disabled]), input:not([type="hidden"]):not([type="submit"]):not([disabled])';

/**
 * The list's search box, or its first filter where it has no search, looking
 * outwards from `from`. A list with no search is never sent to another
 * list's search box on the same page.
 */
function fieldNear(from: HTMLElement, search: boolean): HTMLElement | null {
  const page = from.closest<HTMLElement>('main') ?? document.body;
  for (const selector of search ? [SEARCH, FILTER] : [FILTER]) {
    let at: HTMLElement | null = from;
    while (at !== null) {
      const found = at.querySelector<HTMLElement>(selector);
      if (found !== null) return found;
      if (at === page) break;
      at = at.parentElement;
    }
  }
  return null;
}

export interface ClearListProps {
  /** True when the list has a search box. */
  search?: boolean;
  /** True when the list has filters. */
  filters?: boolean;
  /** Empties the search and puts the filters back to what the list opens on. */
  onClear: () => void;
}

/**
 * The one control that clears a list a search or filters have narrowed, with
 * the same words in every list (#677). The button goes once the list is
 * cleared, so focus moves to the list's search box, or to its first filter
 * where it has no search: the place to narrow the list again.
 */
export function ClearList({ search = false, filters = true, onClear }: ClearListProps) {
  return (
    <Button
      variant="quiet"
      onClick={(event) => {
        // The button may be gone by the time the list is drawn again, so remember where it stood.
        const around: HTMLElement[] = [];
        for (let at = event.currentTarget.parentElement; at !== null; at = at.parentElement) {
          around.push(at);
        }
        onClear();
        // Before the router's focus keeper steps in for a control that has gone.
        setTimeout(() => {
          const still = around.find((element) => element.isConnected);
          if (still !== undefined) fieldNear(still, search)?.focus();
        }, 0);
      }}
    >
      {clearListLabel(search, filters)}
    </Button>
  );
}
