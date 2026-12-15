// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the other tools add to CRM's records (issue 177). CRM cannot import
// them, so the console, which may, hands their parts to CRM's pages. Each
// part shows only while its tool is on for the funder and the member may read
// what it shows; otherwise nothing is asked of the API.

import { OrganisationChecksPanel } from '@pixel-scientists/assure/console';
import { CrmExtensions } from '@pixel-scientists/crm/console';
import { OrganisationEventsPanel } from '@pixel-scientists/engage/console';
import type { OrganisationExtension, RecordPartProps } from '@pixel-scientists/crm/console';
import { moduleOn } from '@pixel-scientists/domain/platform';
import type { SwitchableModuleId } from '@pixel-scientists/domain/platform';
import {
  OrganisationApplicationsPanel,
  OrganisationFunding,
  LinkedDocumentsPanel,
  OrganisationGrantsPanel,
  OrganisationPartnershipsPanel,
  OrganisationRisksPanel,
} from '@pixel-scientists/grants/console';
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

function onlyWhen(
  module: SwitchableModuleId,
  permission: string,
  Part: ComponentType<RecordPartProps>,
): ComponentType<RecordPartProps> {
  function Allowed(props: RecordPartProps) {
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
    Summary: onlyWhen('grants', 'grants.applications.read', OrganisationFunding),
    Panels: onlyWhen('grants', 'grants.applications.read', GrantsPanels),
  },
  {
    key: 'assure',
    Panels: onlyWhenOn('assure', OrganisationChecksPanel),
  },
  {
    key: 'engage',
    Panels: onlyWhen('engage', 'engage.mailings.read', OrganisationEventsPanel),
  },
];

export function WithCrmExtensions({ children }: { children: ReactNode }) {
  return <CrmExtensions value={organisationExtensions}>{children}</CrmExtensions>;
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
