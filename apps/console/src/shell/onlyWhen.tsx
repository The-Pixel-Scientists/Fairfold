// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A part one tool adds to another's page shows only while its tool is on
// for the funder and the member may read what it shows. Otherwise nothing
// is asked of the API.

import { moduleOn } from '@pixel-scientists/domain/platform';
import type { SwitchableModuleId } from '@pixel-scientists/domain/platform';
import { hasPermission, useSession } from '@pixel-scientists/ui';
import { lazy } from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { RouteDefinition } from '@pixel-scientists/ui';

import type { NavigationSession } from './navigation.ts';

/** Whether the tool is on and the member holds the permission. */
export function useMay(module: SwitchableModuleId, permission: string): boolean {
  const { state } = useSession();
  if (state.status !== 'ready') return false;
  const modules = (state.session as NavigationSession).modules;
  return moduleOn(module, modules?.includes(module)) && hasPermission(state.session, permission);
}

export function onlyWhen<P extends object>(
  module: SwitchableModuleId,
  permission: string,
  Part: ComponentType<P>,
): ComponentType<P> {
  function Allowed(props: P) {
    return useMay(module, permission) ? <Part {...props} /> : null;
  }
  Allowed.displayName = `When(${module}, ${permission})`;
  return Allowed;
}

/** A tool's pages, each inside `Around`, which gives them what the other tools add. */
export function withParts(
  routes: readonly RouteDefinition[],
  Around: ComponentType<{ children: ReactNode }>,
): RouteDefinition[] {
  return routes.map(({ component, load, ...route }) => {
    // Made once for each page, as toolRoutes makes its pages.
    const Page = load === undefined ? component : lazy(load);
    function ExtendedPage() {
      return (
        <Around>
          <Page />
        </Around>
      );
    }
    return { ...route, load: () => Promise.resolve({ default: ExtendedPage }) };
  });
}
