// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The privacy screens' addresses. The console opens a tool at one path, so
// the screens inside it are named in the search string: `?view=breach&id=...`.
// A person or record is named by its id, never by a name.

import { apiBasePath } from '@pixel-scientists/domain/api';

import { downloadRequestFile } from '../contracts/index.ts';

export const PRIVACY_PATH = '/privacy';

export const views = [
  'overview',
  'requests',
  'request',
  'breaches',
  'breach',
  'dpias',
  'dpia',
  'processing',
  'consent',
  'holds',
  'hold',
  'settings',
] as const;

export type View = (typeof views)[number];

export const viewPath = (view: View, id?: string): string =>
  `${PRIVACY_PATH}?view=${view}${id === undefined ? '' : `&id=${id}`}`;

/** The same file as a Word document, to read, check and send. */
export const documentPath = (fileId: string): string => `${downloadPath(fileId)}/document`;

/** Where a file handed to the person who sent a request opens, which the audit log records. */
export const requestFilePath = (requestId: string, fileId: string): string =>
  `${apiBasePath}${downloadRequestFile.path
    .replace(':requestId', encodeURIComponent(requestId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

/** The file download route: a plain link, so the server's headers and audit apply. */
export const downloadPath = (fileId: string): string => `${apiBasePath}/console/files/${fileId}`;

/** A person's record in CRM. */
export const crmPersonPath = (personId: string) => `/crm/people/${personId}`;
