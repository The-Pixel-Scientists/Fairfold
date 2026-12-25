// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AskableIndicator } from '@pixel-scientists/domain/forms';
import { moduleOn } from '@pixel-scientists/domain/platform';
import { loadAskableIndicators } from '@pixel-scientists/impact/console';
import { hasPermission, useSession } from '@pixel-scientists/ui';

import type { NavigationSession } from './navigation.ts';

type LoadIndicators = () => Promise<readonly AskableIndicator[]>;

const noIndicators: LoadIndicators = () => Promise.resolve([]);

/** Reads the indicators a form can ask for, for a member who may read them while Impact is on. */
export function useIndicatorsWhenOn(): LoadIndicators {
  const { state } = useSession();
  const may =
    state.status === 'ready' &&
    moduleOn('impact', (state.session as NavigationSession).modules?.includes('impact')) &&
    hasPermission(state.session, 'impact.frameworks.read');
  return may ? loadAskableIndicators : noIndicators;
}
