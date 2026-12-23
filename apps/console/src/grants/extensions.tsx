// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the other tools add to a grant's page (#275), and to an
// application's (#364). Grants cannot import them, so the console, which
// may, hands their parts to Grants' pages.

import { GrantSupportPanel } from '@pixel-scientists/dca/console';
import { GrantOwedPanel } from '@pixel-scientists/finance/console';
import { AwardFundsPanel } from '@pixel-scientists/funds/console';
import { GrantExtensions, SubmissionExtensions } from '@pixel-scientists/grants/console';
import type {
  GrantExtension,
  SubmissionExtension,
  SubmissionPartProps,
} from '@pixel-scientists/grants/console';
import { GrantFiguresPanel } from '@pixel-scientists/impact/console';
import { ProfileRequestsPanel } from '@pixel-scientists/passport/console';
import type { RouteDefinition } from '@pixel-scientists/ui';

import { onlyWhen, withParts } from '../shell/onlyWhen.tsx';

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
  {
    key: 'support',
    Panels: onlyWhen('dca', 'dca.records.read', GrantSupportPanel),
  },
];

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
export const withGrantExtensions = (routes: readonly RouteDefinition[]): RouteDefinition[] =>
  withParts(routes, ({ children }) => (
    <GrantExtensions value={grantExtensions}>
      <SubmissionExtensions value={submissionExtensions}>{children}</SubmissionExtensions>
    </GrantExtensions>
  ));
