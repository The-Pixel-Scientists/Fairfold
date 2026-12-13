// SPDX-License-Identifier: AGPL-3.0-or-later
//
// API clients (ADR 0044): a program a funder runs on its own systems, which
// reads Fairfold through the API. A tenant administrator makes one, chooses
// what it may read from the permissions the catalogue marks for clients, and
// sets whether it may read personal data. A client never holds a permission
// that decides or changes access, and special category data never reaches
// one.
//
// A client proves itself with a secret, shown once when it is made and kept
// only as a hash. Secrets last at most 12 months; a client has up to 2 at a
// time, so a new one can be put in place before the old one is revoked.

import { idSchema } from '@pixel-scientists/domain';
import { outsideCeilings } from '@pixel-scientists/domain/api';
import {
  clientGrantable,
  clientPermissions,
  permissionSchema,
  type Permission,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { connectMessages, says } from './messages.ts';
import { choice, line, listedOnce, timestampSchema } from './schemas.ts';

/** Live clients a tenant may have. */
export const MAX_CLIENTS = 50;
/** Secrets a client may have in use at once, for a rotation with an overlap. */
export const MAX_LIVE_SECRETS = 2;
/** How long a secret lasts, in days: 12 months at most (ADR 0044). */
export const SECRET_DAYS = 365;
/** How long an access token lasts, in seconds (ADR 0044). */
export const TOKEN_SECONDS = 15 * 60;
/** The most requests a minute an administrator may let one client make: a signed-in member's own limit. */
export const MAX_CLIENT_REQUESTS_PER_MINUTE = 300;
/** A new client's limit, enough for a script that syncs records. */
export const DEFAULT_CLIENT_REQUESTS_PER_MINUTE = 120;

/** A permission from the list an API client may hold, refused with a message when it is not. */
// nosemgrep: tps-contracts-meta-claims-no-checks -- the enum lists exactly the permissions the refine() checks, for the OpenAPI document
const clientPermissionSchema = z
  .string()
  .refine(
    (value) =>
      (clientPermissions as readonly string[]).includes(value) &&
      clientGrantable(value as Permission),
    { ...says(connectMessages.permission), abort: true },
  )
  .meta({ enum: [...clientPermissions] })
  .pipe(permissionSchema);

/** Making or changing a client. */
export const clientInputSchema = z.strictObject({
  name: line(100, connectMessages.clientName),
  permissions: z
    .array(clientPermissionSchema)
    .min(1, says(connectMessages.permissions))
    .max(20, says(connectMessages.permissions))
    .refine(...listedOnce),
  /** `internal` keeps personal data out; `personal` lets it through where a route carries it. */
  ceiling: choice(outsideCeilings, connectMessages.ceiling),
  /** The most requests the client may make in a minute. */
  requestsPerMinute: z
    .int(says(connectMessages.requestsPerMinute))
    .min(1, says(connectMessages.requestsPerMinute))
    .max(MAX_CLIENT_REQUESTS_PER_MINUTE, says(connectMessages.requestsPerMinute))
    .default(DEFAULT_CLIENT_REQUESTS_PER_MINUTE),
});

export type ClientInput = z.infer<typeof clientInputSchema>;

/** A secret as the console lists it: never its value or its hash. */
export const clientSecretSchema = z.object({
  id: idSchema,
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  revokedAt: timestampSchema.nullable(),
});

export type ClientSecret = z.infer<typeof clientSecretSchema>;

export const clientSchema = z.object({
  id: idSchema,
  name: z.string(),
  permissions: z.array(permissionSchema),
  ceiling: z.enum(outsideCeilings),
  requestsPerMinute: z.int(),
  /** When the client last exchanged a secret for a token; null if never. */
  lastUsedAt: timestampSchema.nullable(),
  revokedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  secrets: z.array(clientSecretSchema),
});

export type Client = z.infer<typeof clientSchema>;

export const clientListSchema = z.object({ clients: z.array(clientSchema) });

export type ClientList = z.infer<typeof clientListSchema>;

/**
 * A new secret, with its value this once. The value never appears again:
 * not in a later read, a log or the audit trail.
 */
export const newClientSecretSchema = clientSecretSchema.extend({ secret: z.string() });

export type NewClientSecret = z.infer<typeof newClientSecretSchema>;

/** What changed between two versions of a client, as the audit event names it. */
export function clientChanges(
  before: Pick<Client, 'name' | 'permissions' | 'ceiling' | 'requestsPerMinute'>,
  after: ClientInput,
): ('name' | 'permissions' | 'ceiling' | 'requestsPerMinute')[] {
  const changed: ('name' | 'permissions' | 'ceiling' | 'requestsPerMinute')[] = [];
  if (before.name !== after.name) changed.push('name');
  if ([...before.permissions].sort().join() !== [...after.permissions].sort().join()) {
    changed.push('permissions');
  }
  if (before.ceiling !== after.ceiling) changed.push('ceiling');
  if (before.requestsPerMinute !== after.requestsPerMinute) changed.push('requestsPerMinute');
  return changed;
}
