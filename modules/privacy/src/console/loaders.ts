// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the privacy screens read from the API besides their own routes.

import { call } from '@pixel-scientists/domain/api';
import { getPerson, listSamePersonRecords } from '@pixel-scientists/party/contracts';

import { listRequestColleagues } from '../contracts/index.ts';

/** The team by name, to assign tasks. A member who may not manage requests gets null and assigns no one. */
export const loadMembers = () =>
  call(listRequestColleagues, {}).then(
    ({ colleagues }) => colleagues,
    () => null,
  );

/** A person's name as their record gives it, or null when it cannot be read or is empty. */
export const loadPersonName = (personId: string) =>
  call(getPerson, { params: { personId } }).then(
    ({ givenName, familyName }) => [givenName, familyName].filter(Boolean).join(' ') || null,
    () => null,
  );

/** Other records that may be the same person's, which an export or an erasure would not reach. */
export const loadOtherRecords = (personId: string) =>
  call(listSamePersonRecords, { params: { personId } });
