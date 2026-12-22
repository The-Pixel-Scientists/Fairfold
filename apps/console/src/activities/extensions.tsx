// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the other tools add to a project's page. Activities cannot import
// their screens, so the console, which may, hands them over.

import { ProjectExtensions } from '@pixel-scientists/dca/console';
import type { ProjectExtension } from '@pixel-scientists/dca/console';
import { ProjectFundsPanel } from '@pixel-scientists/funds/console';
import { ProjectOutcomesPanel } from '@pixel-scientists/impact/console';
import type { RouteDefinition } from '@pixel-scientists/ui';

import { onlyWhen, withParts } from '../shell/onlyWhen.tsx';

/** What the console adds to a project's page, in the order it shows. */
export const projectExtensions: readonly ProjectExtension[] = [
  {
    key: 'outcomes',
    Panels: onlyWhen('impact', 'impact.frameworks.read', ProjectOutcomesPanel),
  },
  {
    key: 'funds',
    Panels: onlyWhen('funds', 'funds.records.read', ProjectFundsPanel),
  },
];

/** Activities' pages, each given what the other tools add to a project. */
export const withProjectExtensions = (routes: readonly RouteDefinition[]): RouteDefinition[] =>
  withParts(routes, ({ children }) => (
    <ProjectExtensions value={projectExtensions}>{children}</ProjectExtensions>
  ));
