// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the other tools add to a grant's page in Grants (#275), and to an
// application's (#364). Grants cannot
// import them, so the console, which may, hands their panels to its pages.
// Each panel shows only while its tool is on for the funder and the member
// may read what it shows; otherwise nothing is asked of the API.

import { moduleOn } from '@pixel-scientists/domain/platform';
import type { SwitchableModuleId } from '@pixel-scientists/domain/platform';
import { GrantOwedPanel } from '@pixel-scientists/finance/console';
import { AwardFundsPanel } from '@pixel-scientists/funds/console';
import {
  GrantExtensions,
  ReportIndicators,
  SubmissionExtensions,
} from '@pixel-scientists/grants/console';
import type {
  GrantExtension,
  LoadIndicators,
  SubmissionExtension,
  SubmissionPartProps,
} from '@pixel-scientists/grants/console';
import { GrantFiguresPanel, loadAskableIndicators } from '@pixel-scientists/impact/console';
import { ProfileRequestsPanel } from '@pixel-scientists/passport/console';
import { hasPermission, useSession } from '@pixel-scientists/ui';
import type { RouteDefinition } from '@pixel-scientists/ui';
import { lazy } from 'react';
import type { ComponentType } from 'react';

import type { NavigationSession } from '../shell/navigation.ts';

const noIndicators: LoadIndicators = () => Promise.resolve([]);

function onlyWhen<Props extends object>(
  module: SwitchableModuleId,
  permission: string,
  Part: ComponentType<Props>,
): ComponentType<Props> {
  function Allowed(props: Props) {
    const { state } = useSession();
    if (state.status !== 'ready') return null;
    const modules = (state.session as NavigationSession).modules;
    const may =
      moduleOn(module, modules?.includes(module)) && hasPermission(state.session, permission);
    return may ? <Part {...props} /> : null;
  }
  Allowed.displayName = `When(${module}, ${permission})`;
  return Allowed;
}

/** What the console adds to a grant's page, in the order it shows. */
export const grantExtensions: readonly GrantExtension[] = [
  {
    key: 'funds',
    Panels: onlyWhen('funds', 'funds.records.read', AwardFundsPanel),
  },
  {
    key: 'owed',
    Panels: onlyWhen('finance', 'finance.payments.read', GrantOwedPanel),
  },
  {
    key: 'impact',
    Panels: onlyWhen('impact', 'impact.frameworks.read', GrantFiguresPanel),
  },
];

/** The indicators a progress report form can ask for, for a member who may read them while Impact is on. */
function useIndicatorsWhenOn(): LoadIndicators {
  const { state } = useSession();
  const may =
    state.status === 'ready' &&
    moduleOn('impact', (state.session as NavigationSession).modules?.includes('impact')) &&
    hasPermission(state.session, 'impact.frameworks.read');
  return may ? loadAskableIndicators : noIndicators;
}

/** The profiles asked for with one application. */
function ApplicationProfiles({
  submissionId,
  organisationId,
  organisationName,
}: SubmissionPartProps) {
  return (
    <ProfileRequestsPanel
      organisationId={organisationId}
      organisationName={organisationName}
      applicationId={submissionId}
    />
  );
}

/** What the console adds to an application's page, in the order it shows. */
export const submissionExtensions: readonly SubmissionExtension[] = [
  {
    key: 'passport',
    Panels: onlyWhen('passport', 'passport.received.read', ApplicationProfiles),
  },
];

/** Grants' pages, each given what the other tools add to a grant or an application. */
export function withGrantExtensions(routes: readonly RouteDefinition[]): RouteDefinition[] {
  return routes.map(({ component, load, ...route }) => {
    // Made once for each page, as toolRoutes makes its pages.
    const Page = load === undefined ? component : lazy(load);
    function ExtendedPage() {
      const indicators = useIndicatorsWhenOn();
      return (
        <GrantExtensions value={grantExtensions}>
          <SubmissionExtensions value={submissionExtensions}>
            <ReportIndicators value={indicators}>
              <Page />
            </ReportIndicators>
          </SubmissionExtensions>
        </GrantExtensions>
      );
    }
    return { ...route, load: () => Promise.resolve({ default: ExtendedPage }) };
  });
}
