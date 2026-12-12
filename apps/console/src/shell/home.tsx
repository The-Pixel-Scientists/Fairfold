// SPDX-License-Identifier: AGPL-3.0-or-later

import { useNavigate, useSession } from '@pixel-scientists/ui';
import type { RouteDefinition } from '@pixel-scientists/ui';
import { useEffect } from 'react';
import type { ComponentType } from 'react';

import { visibleItems } from './navigation.ts';
import type { NavigationItem, NavigationSession } from './navigation.ts';

/**
 * Where a member lands at the funder's own address. The page there is the
 * first one the navigation lists, so a member who cannot use it is sent to
 * the first page that their roles do open instead. Null keeps them where
 * they are: they may use the page there, or nothing else opens for them.
 */
export function homeFor(
  session: NavigationSession,
  items?: readonly NavigationItem[],
): string | null {
  const open = visibleItems(session, items);
  if (open.some((item) => item.to === '/')) return null;
  return open[0]?.to ?? null;
}

function atHome(Page: ComponentType): ComponentType {
  return function HomePage() {
    const { state } = useSession();
    const navigate = useNavigate();
    const elsewhere = state.status === 'ready' ? homeFor(state.session) : null;
    useEffect(() => {
      if (elsewhere !== null) navigate(elsewhere, { replace: true });
    }, [elsewhere, navigate]);
    return elsewhere === null ? <Page /> : null;
  };
}

/** The routes, with the one at the funder's own address sending each member on to a page that they may use. */
export function withHome(routes: readonly RouteDefinition[]): RouteDefinition[] {
  return routes.map((route) => {
    if (route.path !== '/') return route;
    return route.load
      ? { ...route, load: async () => ({ default: atHome((await route.load()).default) }) }
      : { ...route, component: atHome(route.component) };
  });
}
