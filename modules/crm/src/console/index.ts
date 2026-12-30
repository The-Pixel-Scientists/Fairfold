// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The crm module's staff screens: search, organisation and person records.
// The console opens `/crm` with the default export, a page that loads when
// someone first opens the section; `crmConsoleRoutes` adds the pages under it.
// The console reads the routes as it starts, so nothing here loads a page
// before it is opened.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';
import { lazy } from 'react';

/** Only real ids are the addresses of records, so typing mistakes never reach the API. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

/** The kind of record in a compare address is one of the two kinds. */
const compareParams: SearchSchema<Params> = {
  safeParse: (input) => {
    const { kind, partyId, otherPartyId } = input as Params;
    return (kind === 'organisation' || kind === 'person') &&
      idSchema.safeParse(partyId).success &&
      idSchema.safeParse(otherPartyId).success
      ? { success: true, data: input as Params }
      : { success: false, error: null };
  },
};

export const crmConsoleRoutes: readonly RouteDefinition[] = [
  {
    path: '/crm/add-organisation',
    title: 'Add an organisation',
    load: () =>
      import('./AddRecordPage.tsx').then((page) => ({ default: page.AddOrganisationPage })),
  },
  {
    path: '/crm/add-person',
    title: 'Add a person',
    load: () => import('./AddRecordPage.tsx').then((page) => ({ default: page.AddPersonPage })),
  },
  {
    path: '/crm/organisations/:organisationId',
    title: 'Organisation',
    params: ids,
    load: () => import('./OrganisationPage.tsx'),
  },
  {
    path: '/crm/people/:personId',
    title: 'Person',
    params: ids,
    load: () => import('./PersonPage.tsx'),
  },
  {
    path: '/crm/relationships',
    title: 'Relationships',
    load: () => import('./reach/ReachPage.tsx'),
  },
  {
    path: '/crm/relationships/organisations',
    title: 'Organisations you know',
    load: () => import('./reach/ReachedPage.tsx'),
  },
  {
    path: '/crm/email-logging',
    title: 'Email logging',
    load: () => import('./emails/EmailLoggingPage.tsx'),
  },
  {
    path: '/crm/emails/:emailId',
    title: 'Email',
    params: ids,
    load: () => import('./emails/EmailPage.tsx'),
  },
  {
    path: '/crm/change-requests',
    title: 'Organisation changes',
    load: () => import('./changes/ChangeRequestsPage.tsx'),
  },
  {
    path: '/crm/change-requests/:requestId',
    title: 'Organisation change',
    named: true,
    params: ids,
    load: () => import('./changes/ChangeRequestPage.tsx'),
  },
  {
    path: '/crm/duplicates',
    title: 'Possible duplicates',
    load: () => import('./duplicates/DuplicatesPage.tsx'),
  },
  {
    path: '/crm/duplicates/:kind/:partyId/:otherPartyId',
    title: 'Compare records',
    params: compareParams,
    load: () => import('./duplicates/ComparePage.tsx'),
  },
  { path: '/crm/lists', title: 'Lists', load: () => import('./lists/ListsPage.tsx') },
  {
    path: '/crm/lists/:listId',
    title: 'List members',
    named: true,
    params: ids,
    load: () => import('./lists/ListPage.tsx'),
  },
  { path: '/crm/segments', title: 'Segments', load: () => import('./lists/SegmentsPage.tsx') },
  {
    path: '/crm/segments/:segmentId',
    title: 'Segment',
    named: true,
    params: ids,
    load: () => import('./lists/SegmentPage.tsx'),
  },
  {
    path: '/crm/import',
    title: 'Import records',
    load: () => import('./import/StartImportPage.tsx'),
  },
  {
    path: '/crm/imports/:importId',
    title: 'Import',
    named: true,
    params: ids,
    load: () => import('./import/ImportPage.tsx'),
  },
];

export default lazy(() => import('./Landing.tsx'));

export { CrmExtensions, CrmPersonExtensions } from './extensions.tsx';
export type {
  OrganisationExtension,
  PersonExtension,
  PersonPartProps,
  RecordPartProps,
} from './extensions.tsx';
export { EmailsPanel } from './emails/EmailsPanel.tsx';
