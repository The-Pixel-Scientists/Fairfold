// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the Organisation Profile pages, inside the workspace's address.

import { apiBasePath } from '@pixel-scientists/domain/api';

import { downloadDocumentVersion, downloadReceivedDocument } from '../contracts/index.ts';

export const PASSPORT_PATH = '/organisation-profile';
export const PROFILE_PATH = '/organisation-profile/profile';
export const EDIT_PROFILE_PATH = '/organisation-profile/profile/edit';
export const DOCUMENTS_PATH = '/organisation-profile/documents';
export const SHARES_PATH = '/organisation-profile/shares';
export const FUNDERS_PATH = '/organisation-profile/funders';
export const REQUESTS_PATH = '/organisation-profile/requests';
export const NEW_REQUEST_PATH = '/organisation-profile/requests/new';
export const TEMPLATES_PATH = '/organisation-profile/question-sets';
export const KINDS_PATH = '/organisation-profile/document-kinds';

export const documentPath = (documentId: string) => `${DOCUMENTS_PATH}/${documentId}`;
export const sharePath = (shareId: string) => `${SHARES_PATH}/${shareId}`;
export const requestPath = (requestId: string) => `${REQUESTS_PATH}/${requestId}`;
export const receivedPath = (receivedId: string) => `/organisation-profile/received/${receivedId}`;

/** A new request about one organisation, or about one of its applications. */
export const askPath = (organisationId: string, name: string, applicationId?: string) =>
  `${NEW_REQUEST_PATH}?${new URLSearchParams({
    organisation: organisationId,
    name,
    ...(applicationId === undefined ? {} : { application: applicationId }),
  }).toString()}`;

/** Other tools' pages these link to. */
export const crmPersonPath = (personId: string) => `/crm/people/${personId}`;
export const crmOrganisationPath = (organisationId: string) =>
  `/crm/organisations/${organisationId}`;
export const applicationPath = (applicationId: string) => `/submissions/${applicationId}`;

const inAddress = (path: string, ids: Readonly<Record<string, string>>) =>
  `${apiBasePath}${path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(ids[name] ?? ''))}`;

/** Where files download from, made from ids alone. */
export const versionFileHref = (documentId: string, versionId: string) =>
  inAddress(downloadDocumentVersion.path, { documentId, versionId });
export const receivedFileHref = (receivedId: string, documentId: string) =>
  inAddress(downloadReceivedDocument.path, { receivedId, documentId });
