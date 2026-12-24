// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the privacy screens read from the API besides their own routes.

import { call } from '@pixel-scientists/domain/api';
import { getTeam } from '@pixel-scientists/domain/platform/team';
import { getPerson } from '@pixel-scientists/party/contracts';

/** The team, to assign tasks. Members who may not read it get null and assign no one. */
export const loadMembers = () =>
  call(getTeam, {}).then(
    ({ members }) => members.filter(({ status }) => status === 'active'),
    () => null,
  );

/** A person's name as their record gives it, or null when it cannot be read or is empty. */
export const loadPersonName = (personId: string) =>
  call(getPerson, { params: { personId } }).then(
    ({ givenName, familyName }) => [givenName, familyName].filter(Boolean).join(' ') || null,
    () => null,
  );
