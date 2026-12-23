// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Each kind of search result: what the console calls it, where it opens inside
// the funder's address, and what a member needs to open it. The address holds
// the record's id and nothing else. A result a member could not open, or whose
// kind has no page, is not shown.

import { moduleOn } from '@pixel-scientists/domain/platform';
import type { Permission, SwitchableModuleId } from '@pixel-scientists/domain/platform';
import { reviewerKinds } from '@pixel-scientists/domain/platform/search';
import { hasPermission } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';

import type { NavigationSession } from '../navigation.ts';

interface Kind {
  /** The heading its results sit under. */
  readonly group: string;
  readonly path: (id: string) => string;
  /** Another tool's page, where the member needs that tool and its permission. */
  readonly needs?: { readonly module: SwitchableModuleId; readonly permission: Permission };
}

const crm = { module: 'crm', permission: 'crm.records.read' } as const;

/** In the order the groups are shown. */
export const searchKinds: Readonly<Record<string, Kind>> = {
  'party.organisation': {
    group: 'Organisations',
    path: (id) => `/crm/organisations/${id}`,
    needs: crm,
  },
  'party.person': { group: 'People', path: (id) => `/crm/people/${id}`, needs: crm },
  'grants.application': { group: 'Submissions', path: (id) => `/submissions/${id}` },
  'grants.award': { group: 'Grants', path: (id) => `/grants/${id}` },
};

/** The address a result opens, or null when its kind has no page or the member could not open it. */
export function addressFor(session: SessionData, kind: string, id: string): string | null {
  const known = Object.hasOwn(searchKinds, kind) ? searchKinds[kind] : undefined;
  if (known === undefined) return null;
  const { needs } = known;
  if (
    needs !== undefined &&
    !(
      moduleOn(needs.module, (session as NavigationSession).modules?.includes(needs.module)) &&
      hasPermission(session, needs.permission)
    )
  ) {
    return null;
  }
  return known.path(id);
}

/** The kinds a reviewer is sent, each of which needs an address. */
export const reviewerKindsToCover: readonly string[] = reviewerKinds;
