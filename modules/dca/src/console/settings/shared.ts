// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Action } from '@pixel-scientists/ui';

import type { DcaSettings } from '../../contracts/index.ts';

/** What each part of the settings page is given. */
export interface SettingsPartProps {
  settings: DcaSettings;
  canManage: boolean;
  action: Action;
  onSaved: (settings: DcaSettings) => void;
}

/** A new word's key, made from its label and unlike any other: `site_visit`, `site_visit_2`. */
export function keyFor(label: string, taken: readonly string[]): string {
  const words = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 34);
  const base = words.length < 2 ? 'entry' : words;
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) key = `${base}_${String(n)}`;
  return key;
}
