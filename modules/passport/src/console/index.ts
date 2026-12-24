// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The passport module's staff screens. An organisation keeps its own
// profile here and decides what each funder gets; a funder asks for
// profiles and reads its copies. The console opens `/organisation-profile`
// with the default export, a page that loads when someone first opens the
// section; `passportConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  DOCUMENTS_PATH,
  EDIT_PROFILE_PATH,
  FUNDERS_PATH,
  KINDS_PATH,
  NEW_REQUEST_PATH,
  PROFILE_PATH,
  REQUESTS_PATH,
  SHARES_PATH,
  TEMPLATES_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so `/requests/new` and typing mistakes never reach them. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const passportConsoleRoutes: readonly RouteDefinition[] = [
  { path: PROFILE_PATH, title: 'Our profile', load: () => import('./ProfilePage.tsx') },
  { path: EDIT_PROFILE_PATH, title: 'Edit details', load: () => import('./EditProfilePage.tsx') },
  { path: DOCUMENTS_PATH, title: 'Documents', load: () => import('./DocumentsPage.tsx') },
  {
    path: '/organisation-profile/documents/:documentId',
    title: 'Document',
    named: true,
    params: ids,
    load: () => import('./DocumentPage.tsx'),
  },
  { path: SHARES_PATH, title: 'Shares', load: () => import('./SharesPage.tsx') },
  {
    path: '/organisation-profile/shares/:shareId',
    title: 'Share',
    named: true,
    params: ids,
    load: () => import('./SharePage.tsx'),
  },
  { path: FUNDERS_PATH, title: 'Funders', load: () => import('./FundersPage.tsx') },
  { path: KINDS_PATH, title: 'Kinds of document', load: () => import('./KindsPage.tsx') },
  {
    path: REQUESTS_PATH,
    title: 'Profiles we asked for',
    load: () => import('./RequestsPage.tsx'),
  },
  {
    path: NEW_REQUEST_PATH,
    title: 'Ask for a profile',
    load: () => import('./NewRequestPage.tsx'),
  },
  {
    path: '/organisation-profile/requests/:requestId',
    title: 'Request',
    named: true,
    params: ids,
    load: () => import('./RequestPage.tsx'),
  },
  {
    path: '/organisation-profile/received/:receivedId',
    title: 'Shared profile',
    named: true,
    params: ids,
    load: () => import('./ReceivedPage.tsx'),
  },
  { path: TEMPLATES_PATH, title: 'Question sets', load: () => import('./TemplatesPage.tsx') },
];

export { default } from './Landing.tsx';
export { ProfileRequestsPanel } from './ProfileRequestsPanel.tsx';
