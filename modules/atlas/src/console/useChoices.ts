// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a page shows lives in its address, so a view can be bookmarked,
// shared and gone back to.

import { useLocation, useNavigate } from '@pixel-scientists/ui';

import type { MapView } from '../contracts/index.ts';
import { choicesIn } from './loaders.ts';
import { withChoices } from './paths.ts';

export function useChoices() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const choices = choicesIn(search);
  return {
    choices,
    /** The choices as they load, in one order and without anything that is not one. */
    search: withChoices('', choices).slice(1),
    change: (change: Partial<MapView>) => {
      navigate(withChoices(pathname, { ...choices, ...change }), { replace: true });
    },
  };
}
