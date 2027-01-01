// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the other tools add to a grant's page (#275), and to an
// application's (#364). Grants cannot import them, so the console, which
// may, hands their parts to Grants' pages.

import { GrantVisitsPanel } from '@pixel-scientists/assure/console';
import { ApplicationFundingPanel } from '@pixel-scientists/atlas/console';
import { EmailsPanel } from '@pixel-scientists/crm/console';
import { GrantSupportPanel } from '@pixel-scientists/dca/console';
import { GrantOwedPanel } from '@pixel-scientists/finance/console';
import { AwardFundsPanel, DonorViewPanel } from '@pixel-scientists/funds/console';
import {
  GrantExtensions,
  ReportIndicators,
  SubmissionExtensions,
} from '@pixel-scientists/grants/console';
import type {
  GrantExtension,
  GrantPartProps,
  SubmissionExtension,
  SubmissionPartProps,
} from '@pixel-scientists/grants/console';
import { GrantFiguresPanel } from '@pixel-scientists/impact/console';
import { ProfileRequestsPanel } from '@pixel-scientists/passport/console';
import type { RouteDefinition } from '@pixel-scientists/ui';

import { useIndicatorsWhenOn } from '../shell/indicators.ts';
import { onlyWhen, withParts } from '../shell/onlyWhen.tsx';

/** The emails the team keeps about one application or grant. */
function RecordEmails({ submissionId }: GrantPartProps) {
  return <EmailsPanel applicationId={submissionId} />;
}

/** What the console adds to a grant's page, in the order it shows. */
export const grantExtensions: readonly GrantExtension[] = [
  {
    key: 'emails',
    Panels: onlyWhen('crm', 'crm.records.read', RecordEmails),
  },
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
    key: 'visits',
    Panels: onlyWhen('assure', 'assure.visits.manage', GrantVisitsPanel),
  },
  {
    key: 'support',
    Panels: onlyWhen('dca', 'dca.records.read', GrantSupportPanel),
  },
];

/** The profiles asked for with one application. */
function ApplicationProfiles({ submissionId, organisation }: SubmissionPartProps) {
  if (organisation === null) return null;
  return (
    <ProfileRequestsPanel
      organisationId={organisation.id}
      organisationName={organisation.name}
      applicationId={submissionId}
    />
  );
}

/** What the console adds to an application's page, in the order it shows. */
export const submissionExtensions: readonly SubmissionExtension[] = [
  {
    key: 'atlas',
    Panels: onlyWhen<SubmissionPartProps>('atlas', 'atlas.map.read', ApplicationFundingPanel),
  },
  {
    key: 'emails',
    Panels: onlyWhen<SubmissionPartProps>('crm', 'crm.records.read', RecordEmails),
  },
  {
    key: 'passport',
    Panels: onlyWhen('passport', 'passport.received.read', ApplicationProfiles),
  },
  {
    key: 'donors',
    Panels: onlyWhen<SubmissionPartProps>('funds', 'funds.records.read', DonorViewPanel),
  },
];

/** Grants' pages, each given what the other tools add to a grant or an application. */
export const withGrantExtensions = (routes: readonly RouteDefinition[]): RouteDefinition[] =>
  withParts(routes, ({ children }) => {
    const indicators = useIndicatorsWhenOn();
    return (
      <GrantExtensions value={grantExtensions}>
        <SubmissionExtensions value={submissionExtensions}>
          <ReportIndicators value={indicators}>{children}</ReportIndicators>
        </SubmissionExtensions>
      </GrantExtensions>
    );
  });
