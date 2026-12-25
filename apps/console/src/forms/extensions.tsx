// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Impact adds to a form: the indicators its questions can ask for, and
// what its answers come to, ready to record as a result. Forms cannot import
// Impact's screens, so the console, which may, hands them over.

import { FormIndicators, ResponsesExtensions } from '@pixel-scientists/forms/console';
import type { ResponsesExtension } from '@pixel-scientists/forms/console';
import { FormFiguresPanel } from '@pixel-scientists/impact/console';
import type { RouteDefinition } from '@pixel-scientists/ui';

import { useIndicatorsWhenOn } from '../shell/indicators.ts';
import { onlyWhen, withParts } from '../shell/onlyWhen.tsx';

/** What the console adds to a form's responses page, in the order it shows. */
export const responsesExtensions: readonly ResponsesExtension[] = [
  {
    key: 'impact',
    Panels: onlyWhen('impact', 'impact.frameworks.read', FormFiguresPanel),
  },
];

/** Forms' pages, each given what Impact adds to a form. */
export const withFormsExtensions = (routes: readonly RouteDefinition[]): RouteDefinition[] =>
  withParts(routes, ({ children }) => {
    const indicators = useIndicatorsWhenOn();
    return (
      <ResponsesExtensions value={responsesExtensions}>
        <FormIndicators value={indicators}>{children}</FormIndicators>
      </ResponsesExtensions>
    );
  });
