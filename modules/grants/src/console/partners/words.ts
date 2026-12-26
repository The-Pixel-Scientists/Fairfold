// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How partners read, and the calls their panels make.

import { call } from '@pixel-scientists/domain/api';
import type { WordingKey } from '@pixel-scientists/domain/platform';
import { searchTerm } from '@pixel-scientists/domain/platform/search';
import { useWording } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { defaultPartnerRoles, listPartners, listPartnerships } from '../../contracts/index.ts';
import type { PartnerRole, PartnershipsQuery } from '../../contracts/index.ts';

export const partnerRoleKeys = Object.keys(defaultPartnerRoles) as PartnerRole[];

/** A role in the funder's own words; a role no longer shipped shows as stored. */
export function usePartnerRoleWord(): (role: string) => string {
  const word = useWording();
  return useCallback(
    (role: string) =>
      role in defaultPartnerRoles ? word(`partner_role.${role}` as WordingKey) : role,
    [word],
  );
}

export const loadPartners = (submissionId: string) =>
  call(listPartners, { params: { submissionId } });

export const loadPartnerships = (query: PartnershipsQuery) => call(listPartnerships, { query });

/** Organisations or people by name, from the platform search. The term stays in the body. */
export async function findParties(term: string, kind: 'party.organisation' | 'party.person') {
  const found = await call(searchTerm, { body: { term, modules: ['party'] } });
  if (found.audience !== 'staff') return [];
  return found.groups.flatMap((group) => group.results).filter((result) => result.kind === kind);
}
