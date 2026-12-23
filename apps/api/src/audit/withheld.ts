// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Audit events that only some members may see (ADR 0032). Equality
// monitoring events (`grants.monitoring.*` and `people.monitoring.*`) show
// who answered or withdrew, so every audit read leaves them out unless the reader holds both
// `platform.audit.read` and `grants.monitoring.disclose`. A read applies
// this in its query, as `entity_type NOT IN (...)`, so a withheld event is
// never returned, counted or paged, and nothing shows a gap. Pass the
// permissions of the session, or of a job request's requester when the job
// runs; an empty set withholds them from everyone.

import type { Permission } from '@pixel-scientists/domain/platform';

/** Each withheld entity type, and every permission a reader needs to see its events. */
const WITHHELD: Readonly<Record<string, readonly Permission[]>> = {
  'grants.monitoring': ['platform.audit.read', 'grants.monitoring.disclose'],
  'people.monitoring': ['platform.audit.read', 'grants.monitoring.disclose'],
};

/** The entity types whose audit events a reader with `permissions` may not see. */
export function withheldEntityTypes(permissions: ReadonlySet<Permission>): string[] {
  return Object.entries(WITHHELD)
    .filter(([, needed]) => !needed.every((permission) => permissions.has(permission)))
    .map(([entityType]) => entityType);
}
