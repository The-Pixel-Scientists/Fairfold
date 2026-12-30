// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRecordTitle } from '@pixel-scientists/ui';

/**
 * Names the form in the title of the browser tab, before "Answer a form", so
 * someone with several tabs open, or looking through their history, can tell
 * which form each one is. It draws nothing.
 */
export function TabTitle({ title }: { title: string }) {
  useRecordTitle(title);
  return null;
}
