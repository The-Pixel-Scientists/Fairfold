// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where the file of a policy downloads from, made from ids alone. The server
// checks who is asking and records the download.

import { apiBasePath } from '@pixel-scientists/domain/api';

import { downloadPolicy, downloadPolicyVersion } from '../../contracts/index.ts';

/** One version's file, for those who keep the policies. */
export const versionFileHref = (policyId: string, versionId: string) =>
  `${apiBasePath}${downloadPolicyVersion.path
    .replace(':policyId', encodeURIComponent(policyId))
    .replace(':versionId', encodeURIComponent(versionId))}`;

/** The file of the version in force, for anyone who may read it. */
export const policyFileHref = (policyId: string) =>
  `${apiBasePath}${downloadPolicy.path.replace(':policyId', encodeURIComponent(policyId))}`;
