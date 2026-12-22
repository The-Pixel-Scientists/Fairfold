// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A list's choices live in the page's address, so a link carries them and
// the browser's back button undoes them.

import { useLocation, useNavigate } from '@pixel-scientists/ui';

import { withChoices } from './paths.ts';

export function useListChoices<T extends object>(read: (search: string) => T) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const choices = read(search);
  const held = choices as Readonly<Record<string, string | undefined>>;
  return {
    choices,
    /** The choices as they load, without anything that is not one. */
    key: withChoices('', held).slice(1),
    change: (change: Partial<T>) => {
      navigate(
        withChoices(pathname, { ...held, ...(change as Record<string, string | undefined>) }),
        { replace: true },
      );
    },
  };
}
