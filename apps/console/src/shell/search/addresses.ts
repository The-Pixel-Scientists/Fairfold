// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Each kind of search result: what the console calls it, where it opens inside
// the funder's address, and what a member needs to open it. The address holds
// the record's id and nothing else. A result a member could not open, or whose
// kind has no page, is not shown.

import { LANGUAGE, moduleOn } from '@pixel-scientists/domain/platform';
import type { ModuleId, Permission, SwitchableModuleId } from '@pixel-scientists/domain/platform';
import { reviewerKinds } from '@pixel-scientists/domain/platform/search';
import { hasPermission } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';

import type { NavigationSession } from '../navigation.ts';

interface Kind {
  /** The heading its results sit under. */
  readonly group: string;
  readonly path: (id: string) => string;
  /** What the server asks of a member before it looks for this kind, and the tool that holds it. */
  readonly found: { readonly module: ModuleId; readonly permission: Permission };
  /** Another tool's page, where the member needs that tool and its permission. */
  readonly needs?: { readonly module: SwitchableModuleId; readonly permission: Permission };
}

const party = { module: 'party', permission: 'party.records.read' } as const;
const grants = { module: 'grants', permission: 'grants.applications.read' } as const;
const bids = { module: 'finder', permission: 'finder.bids.read' } as const;
const crm = { module: 'crm', permission: 'crm.records.read' } as const;

/** In the order the groups are shown. */
export const searchKinds: Readonly<Record<string, Kind>> = {
  'party.organisation': {
    group: 'Organisations',
    path: (id) => `/crm/organisations/${id}`,
    found: party,
    needs: crm,
  },
  'party.person': {
    group: 'People',
    path: (id) => `/crm/people/${id}`,
    found: party,
    needs: crm,
  },
  'grants.application': {
    group: 'Submissions',
    path: (id) => `/submissions/${id}`,
    found: grants,
  },
  'grants.award': { group: 'Grants', path: (id) => `/grants/${id}`, found: grants },
  'finder.bid': { group: 'Bids', path: (id) => `/bid-manager/bids/${id}`, found: bids },
  'finder.funder': { group: 'Funders', path: (id) => `/bid-manager/funders/${id}`, found: bids },
  'funds.fund': {
    group: 'Funds',
    path: (id) => `/funds/${id}`,
    found: { module: 'funds', permission: 'funds.records.read' },
  },
  'dca.project': {
    group: 'Projects',
    path: (id) => `/activities/projects/${id}`,
    found: { module: 'dca', permission: 'dca.records.read' },
  },
  'fundraising.campaign': {
    group: 'Campaigns',
    path: (id) => `/fundraising/campaigns/${id}`,
    found: { module: 'fundraising', permission: 'fundraising.records.read' },
  },
  'volunteers.role': {
    group: 'Volunteering roles',
    path: (id) => `/volunteers/roles/${id}`,
    found: { module: 'volunteers', permission: 'volunteers.records.read' },
  },
  'people.vacancy': {
    group: 'Vacancies',
    path: (id) => `/recruitment/vacancies/${id}`,
    found: { module: 'people', permission: 'people.vacancies.read' },
  },
};

const holds = (
  session: SessionData,
  { module, permission }: { readonly module: ModuleId; readonly permission: Permission },
): boolean =>
  moduleOn(module, (session as NavigationSession).modules?.includes(module)) &&
  hasPermission(session, permission);

/** The kinds a search could find this member and they could open, in words. Empty for one with nothing to search, who gets no box. */
export function findable(session: SessionData): readonly string[] {
  if (!hasPermission(session, 'platform.search.use')) return [];
  return Object.values(searchKinds)
    .filter(({ found, needs }) => holds(session, found) && (!needs || holds(session, needs)))
    .map(({ group }) => group);
}

const names = new Intl.ListFormat(LANGUAGE, { type: 'conjunction' });

/** The same as a sentence would list them: "Bids and funders". */
export function findableWords(session: SessionData): string {
  const [first = '', ...rest] = findable(session);
  return names.format([first, ...rest.map((group) => group.toLowerCase())]);
}

/** The address a result opens, or null when its kind has no page or the member could not open it. */
export function addressFor(session: SessionData, kind: string, id: string): string | null {
  const known = Object.hasOwn(searchKinds, kind) ? searchKinds[kind] : undefined;
  if (known === undefined) return null;
  return known.needs && !holds(session, known.needs) ? null : known.path(id);
}

/** The kinds a reviewer is sent, each of which needs an address. */
export const reviewerKindsToCover: readonly string[] = reviewerKinds;
