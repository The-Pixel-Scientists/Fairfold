// SPDX-License-Identifier: AGPL-3.0-or-later

import { Breadcrumbs } from '@pixel-scientists/ui';
import type { BreadcrumbItem } from '@pixel-scientists/ui';
import { createContext, useContext } from 'react';

import { HOME_PATH } from './paths.ts';

/**
 * What the portal's first page is called for whoever is looking (#812). The
 * shell works it out from the session; pages that have none, such as a form on
 * another site, go without.
 */
export const StartPageNameContext = createContext('Start page');

/** The portal's breadcrumbs. A step that leads to the first page is called what that page is called. */
export function PortalBreadcrumbs({ items }: { items: readonly BreadcrumbItem[] }) {
  const start = useContext(StartPageNameContext);
  return (
    <Breadcrumbs
      items={items.map((item) => (item.to === HOME_PATH ? { ...item, label: start } : item))}
    />
  );
}
