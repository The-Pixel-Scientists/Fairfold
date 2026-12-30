// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the other tools add to CRM's records (issue 177). CRM cannot import
// them, so the console, which may, hands their parts to CRM's pages. Each
// part shows only while its tool is on for the funder and the member may read
// what it shows; otherwise nothing is asked of the API.

import { OrganisationChecksPanel } from '@pixel-scientists/assure/console';
import { OrganisationFundingPanel } from '@pixel-scientists/atlas/console';
import { CrmExtensions, CrmPersonExtensions } from '@pixel-scientists/crm/console';
import type {
  OrganisationExtension,
  PersonExtension,
  PersonPartProps,
  RecordPartProps,
} from '@pixel-scientists/crm/console';
import {
  OrganisationEventsPanel,
  PersonEventsPanel,
  PersonMailingsPanel,
} from '@pixel-scientists/engage/console';
import { moduleOn } from '@pixel-scientists/domain/platform';
import { OrganisationPaymentsPanel } from '@pixel-scientists/finance/console';
import { OrganisationBidsPanel } from '@pixel-scientists/finder/console';
import { OrganisationGivingPanel, PersonGivingPanel } from '@pixel-scientists/fundraising/console';
import { OrganisationDecisionsPanel, PersonSeatsPanel } from '@pixel-scientists/governance/console';
import type { SwitchableModuleId } from '@pixel-scientists/domain/platform';
import {
  OrganisationApplicationsPanel,
  OrganisationFunding,
  LinkedDocumentsPanel,
  OrganisationGrantsPanel,
  OrganisationPartnershipsPanel,
  OrganisationRisksPanel,
  PersonApplicationsPanel,
  PersonPartnershipsPanel,
} from '@pixel-scientists/grants/console';
import { ProfileRequestsPanel } from '@pixel-scientists/passport/console';
import { PersonConsentPanel } from '@pixel-scientists/privacy/console';
import {
  OrganisationMembershipPanel,
  PersonMembershipPanel,
} from '@pixel-scientists/membership/console';
import { PersonRecruitmentPanel } from '@pixel-scientists/people/console';
import { PersonVolunteeringPanel } from '@pixel-scientists/volunteers/console';
import { hasPermission, useSession } from '@pixel-scientists/ui';
import type { RouteDefinition } from '@pixel-scientists/ui';
import { lazy } from 'react';
import type { ComponentType, ReactNode } from 'react';

import type { NavigationSession } from '../shell/navigation.ts';

/** Whether the tool is on and the member holds the permission. */
function useMay(module: SwitchableModuleId, permission: string): boolean {
  const { state } = useSession();
  if (state.status !== 'ready') return false;
  const modules = (state.session as NavigationSession).modules;
  return moduleOn(module, modules?.includes(module)) && hasPermission(state.session, permission);
}

/** Grants first, then the applications that led to them. */
function GrantsPanels(props: RecordPartProps) {
  return (
    <>
      <OrganisationGrantsPanel {...props} />
      <OrganisationApplicationsPanel {...props} />
      <OrganisationPartnershipsPanel {...props} />
      <OrganisationRisksPanel {...props} />
      <LinkedDocumentsPanel recordKey={`organisation:${props.organisationId}`} />
    </>
  );
}

/** A person's applications, then where they are a partner. */
function PersonGrantsPanels(props: PersonPartProps) {
  return (
    <>
      <PersonApplicationsPanel {...props} />
      <PersonPartnershipsPanel {...props} />
    </>
  );
}

/** The mailings sent to a person, then the events they were at. */
function PersonEngagePanels(props: PersonPartProps) {
  return (
    <>
      <PersonMailingsPanel {...props} />
      <PersonEventsPanel {...props} />
    </>
  );
}

function onlyWhen<Props extends object>(
  module: SwitchableModuleId,
  permission: string,
  Part: ComponentType<Props>,
): ComponentType<Props> {
  function Allowed(props: Props) {
    return useMay(module, permission) ? <Part {...props} /> : null;
  }
  Allowed.displayName = `When(${module}, ${permission})`;
  return Allowed;
}

/** Only while the tool is on: the part asks for each permission it needs itself. */
function onlyWhenOn(
  module: SwitchableModuleId,
  Part: ComponentType<RecordPartProps>,
): ComponentType<RecordPartProps> {
  function On(props: RecordPartProps) {
    const { state } = useSession();
    if (state.status !== 'ready') return null;
    const modules = (state.session as NavigationSession).modules;
    return moduleOn(module, modules?.includes(module)) ? <Part {...props} /> : null;
  }
  On.displayName = `When(${module})`;
  return On;
}

/** What the console adds to an organisation's record, in the order it shows. */
export const organisationExtensions: readonly OrganisationExtension[] = [
  {
    key: 'grants',
    Summary: onlyWhen<RecordPartProps>('grants', 'grants.applications.read', OrganisationFunding),
    Panels: onlyWhen<RecordPartProps>('grants', 'grants.applications.read', GrantsPanels),
  },
  {
    key: 'atlas',
    Panels: onlyWhen<RecordPartProps>('atlas', 'atlas.map.read', OrganisationFundingPanel),
  },
  {
    key: 'finance',
    Panels: onlyWhen<RecordPartProps>(
      'finance',
      'finance.payments.read',
      OrganisationPaymentsPanel,
    ),
  },
  {
    key: 'fundraising',
    Panels: onlyWhen<RecordPartProps>(
      'fundraising',
      'fundraising.records.read',
      OrganisationGivingPanel,
    ),
  },
  {
    key: 'finder',
    Panels: onlyWhen<RecordPartProps>('finder', 'finder.bids.read', OrganisationBidsPanel),
  },
  {
    key: 'assure',
    Panels: onlyWhenOn('assure', OrganisationChecksPanel),
  },
  {
    key: 'passport',
    Panels: onlyWhen<RecordPartProps>('passport', 'passport.received.read', ProfileRequestsPanel),
  },
  {
    key: 'governance',
    Panels: onlyWhen<RecordPartProps>(
      'governance',
      'governance.records.read',
      OrganisationDecisionsPanel,
    ),
  },
  {
    key: 'engage',
    Panels: onlyWhen<RecordPartProps>('engage', 'engage.mailings.read', OrganisationEventsPanel),
  },
  {
    key: 'membership',
    Panels: onlyWhen<RecordPartProps>(
      'membership',
      'membership.records.read',
      OrganisationMembershipPanel,
    ),
  },
];

/** What the console adds to a person's page, in the order it shows. */
export const personExtensions: readonly PersonExtension[] = [
  {
    key: 'grants',
    Panels: onlyWhen<PersonPartProps>('grants', 'grants.applications.read', PersonGrantsPanels),
  },
  {
    key: 'fundraising',
    Panels: onlyWhen<PersonPartProps>('fundraising', 'fundraising.records.read', PersonGivingPanel),
  },
  {
    key: 'governance',
    Panels: onlyWhen<PersonPartProps>('governance', 'governance.records.read', PersonSeatsPanel),
  },
  {
    key: 'engage',
    Panels: onlyWhen<PersonPartProps>('engage', 'engage.mailings.read', PersonEngagePanels),
  },
  {
    key: 'volunteers',
    Panels: onlyWhen<PersonPartProps>(
      'volunteers',
      'volunteers.records.read',
      PersonVolunteeringPanel,
    ),
  },
  {
    key: 'people',
    Panels: onlyWhen<PersonPartProps>('people', 'people.candidates.read', PersonRecruitmentPanel),
  },
  {
    key: 'membership',
    Panels: onlyWhen<PersonPartProps>(
      'membership',
      'membership.records.read',
      PersonMembershipPanel,
    ),
  },
  {
    key: 'privacy',
    Panels: onlyWhen<PersonPartProps>('privacy', 'privacy.requests.manage', PersonConsentPanel),
  },
];

export function WithCrmExtensions({ children }: { children: ReactNode }) {
  return (
    <CrmExtensions value={organisationExtensions}>
      <CrmPersonExtensions value={personExtensions}>{children}</CrmPersonExtensions>
    </CrmExtensions>
  );
}

/** CRM's pages, each given what the other tools add to its records. */
export function withCrmExtensions(routes: readonly RouteDefinition[]): RouteDefinition[] {
  return routes.map(({ component, load, ...route }) => {
    // Made once for each page, as toolRoutes makes its pages.
    const Page = load === undefined ? component : lazy(load);
    function ExtendedPage() {
      return (
        <WithCrmExtensions>
          <Page />
        </WithCrmExtensions>
      );
    }
    return { ...route, load: () => Promise.resolve({ default: ExtendedPage }) };
  });
}
