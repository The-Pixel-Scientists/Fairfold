// SPDX-License-Identifier: AGPL-3.0-or-later

import { createContext, useContext } from 'react';

import { Button } from '../Button.tsx';

/** Closes the dialog around it, where that dialog has no buttons of its own at its foot. */
export const DialogCloser = createContext<(() => void) | null>(null);

/**
 * A way out of a dialog whose own buttons come with what it is still loading,
 * or could not load. Nothing outside a dialog, or in one with buttons at its
 * foot. On a phone there is next to nothing outside a dialog to press, and no Escape.
 */
export function DialogClose() {
  const close = useContext(DialogCloser);
  return close === null ? null : (
    <div className="flex justify-end">
      <Button onClick={close}>Close</Button>
    </div>
  );
}
