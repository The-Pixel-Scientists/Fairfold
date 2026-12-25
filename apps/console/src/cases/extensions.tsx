// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Impact adds to Case Management: a service's numbers, ready to record
// as a result. Case Management cannot import Impact's screens, so the
// console, which may, hands them over.

import { FiguresExtensions } from '@pixel-scientists/cases/console';
import type { FiguresExtension } from '@pixel-scientists/cases/console';
import { CaseworkFiguresPanel } from '@pixel-scientists/impact/console';
import type { RouteDefinition } from '@pixel-scientists/ui';

import { onlyWhen, withParts } from '../shell/onlyWhen.tsx';

/** What the console adds to the figures page, in the order it shows. */
export const figuresExtensions: readonly FiguresExtension[] = [
  {
    key: 'impact',
    Panels: onlyWhen('impact', 'impact.frameworks.read', CaseworkFiguresPanel),
  },
];

/** Case Management's pages, each given what the other tools add. */
export const withCaseExtensions = (routes: readonly RouteDefinition[]): RouteDefinition[] =>
  withParts(routes, ({ children }) => (
    <FiguresExtensions value={figuresExtensions}>{children}</FiguresExtensions>
  ));
