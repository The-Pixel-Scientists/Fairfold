// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Action } from '@pixel-scientists/ui';

import type { SavedFundraisingSettings } from '../../contracts/index.ts';

/** What each part of the settings page is given. */
export interface SettingsPartProps {
  settings: SavedFundraisingSettings;
  canManage: boolean;
  action: Action;
  onSaved: (settings: SavedFundraisingSettings) => void;
}
