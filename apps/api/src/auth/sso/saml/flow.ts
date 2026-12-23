// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The two single uses a SAML sign-in has (ADR 0010, SSO), both kept in
// auth.verification under a hash, so a read of the table starts nothing.
//
// The provider's answer is posted from its own site, so the browser's cookie
// does not come with it (SameSite=Lax). The request record is therefore
// found by RelayState alone and taken in one DELETE. It binds the tenant,
// the provider and the request id the answer must name, and holds the hash
// of the browser token. RelayState is only ever that lookup key.
//
// Once the answer is checked, a handle valid for 2 minutes stands for it.
// Its record is found only with the handle and the browser token together,
// so a handle opened in another browser finds nothing, and works still in
// the browser that started.

import { createHash, randomBytes } from 'node:crypto';

import type { TenantId, Transaction } from '@pixel-scientists/db';
import { z } from 'zod';

import type { AuthTables } from '../../tables.ts';
import { FLOW_SECONDS } from '../oidc/flow.ts';
import type { SsoTables } from '../tables.ts';
import { newRequestId } from './request.ts';

/** How long a completion handle may wait, in seconds. */
export const HANDLE_SECONDS = 120;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const token = (): string => randomBytes(32).toString('base64url');

/** SHA-256, kept apart from the table's other uses by `purpose`. */
const digest = (purpose: string, ...values: readonly string[]): string =>
  createHash('sha256')
    .update([`tps-sso-saml-${purpose}`, ...values].join('\0'), 'utf8')
    .digest('base64url');

const bound = {
  tenantId: z.uuid(),
  providerId: z.uuid(),
  /** For a step-up: the user and the hash of the session's token, in base64url. */
  stepUp: z.strictObject({ userId: z.uuid(), session: z.string().regex(TOKEN) }).optional(),
};

const requestSchema = z.strictObject({
  ...bound,
  requestId: z.string().regex(/^_[0-9a-f]{64}$/),
  /** The hash of the token in the browser's cookie. */
  browser: z.string().regex(TOKEN),
});

const completionSchema = z.strictObject({
  ...bound,
  subject: z.string().min(1).max(512),
  email: z.string().min(3).max(320),
  /** Whether the provider asserted MFA in a way its settings name. */
  asserted: z.boolean(),
});

export type SamlRequest = z.infer<typeof requestSchema>;
export type SamlCompletion = z.infer<typeof completionSchema>;

export type Taken<T> =
  | { readonly found: true; readonly expired: boolean; readonly record: T }
  | { readonly found: false };

async function keep(
  trx: Transaction<unknown>,
  identifier: string,
  record: object,
  seconds: number,
): Promise<void> {
  await trx
    .$extendTables<AuthTables>()
    .insertInto('auth.verification')
    .values({
      identifier,
      value: JSON.stringify(record),
      expires_at: new Date(Date.now() + seconds * 1000),
    })
    .execute();
}

/** Take a record in one statement: it is gone afterwards whatever the caller decides. */
async function take<T>(
  trx: Transaction<unknown>,
  identifier: string,
  schema: z.ZodType<T>,
): Promise<Taken<T>> {
  const rows = await trx
    .$extendTables<AuthTables>()
    .deleteFrom('auth.verification')
    .where('identifier', '=', identifier)
    .returning((eb) => ['value', eb('expires_at', '>', eb.fn<Date>('now')).as('live')])
    .execute();
  const [row] = rows;
  if (rows.length !== 1 || row === undefined) return { found: false };
  const parsed = schema.safeParse(JSON.parse(row.value));
  return parsed.success
    ? { found: true, expired: !row.live, record: parsed.data }
    : { found: false };
}

export interface SamlFlow {
  readonly relayState: string;
  readonly requestId: string;
  /** For the browser cookie only. */
  readonly browser: string;
}

/** Keep a new flow's request record in `trx`, as app_auth. */
export async function saveRequest(
  trx: Transaction<unknown>,
  record: Omit<SamlRequest, 'requestId' | 'browser'>,
): Promise<SamlFlow> {
  const flow = { relayState: token(), requestId: newRequestId(), browser: token() };
  await keep(
    trx,
    digest('request', flow.relayState),
    requestSchema.parse({
      ...record,
      requestId: flow.requestId,
      browser: digest('browser', flow.browser),
    }),
    FLOW_SECONDS,
  );
  return flow;
}

/** Take the request the posted RelayState names. */
export const takeRequest = (
  trx: Transaction<unknown>,
  relayState: string,
): Promise<Taken<SamlRequest>> => take(trx, digest('request', relayState), requestSchema);

/** Keep what a checked answer said, for the browser whose token hashes to `browser`. */
export async function saveCompletion(
  trx: Transaction<unknown>,
  browser: string,
  record: SamlCompletion,
): Promise<string> {
  const handle = token();
  await keep(
    trx,
    digest('completion', handle, browser),
    completionSchema.parse(record),
    HANDLE_SECONDS,
  );
  return handle;
}

/** Take what `handle` stands for, in the browser holding the token `browser`. */
export const takeCompletion = (
  trx: Transaction<unknown>,
  handle: string,
  browser: string,
): Promise<Taken<SamlCompletion>> =>
  take(trx, digest('completion', handle, digest('browser', browser)), completionSchema);

/**
 * Record that `assertionId` was used, in the tenant's own transaction. False
 * when it already was. Ids past their time go, as they can never be used.
 */
export async function useAssertion(
  trx: Transaction<unknown>,
  tenant: TenantId,
  providerId: string,
  assertionId: string,
  expiresAt: Date,
): Promise<boolean> {
  const db = trx.$extendTables<SsoTables>();
  await db
    .deleteFrom('auth.saml_replay')
    .where((eb) => eb('expires_at', '<=', eb.fn<Date>('now')))
    .execute();
  const kept = await db
    .insertInto('auth.saml_replay')
    .values({
      tenant_id: tenant,
      provider_id: providerId,
      assertion_id: assertionId,
      // A minute more than it can be used for, in case the database's clock is ahead of ours.
      expires_at: new Date(expiresAt.getTime() + 60_000),
    })
    .onConflict((conflict) =>
      conflict.columns(['tenant_id', 'provider_id', 'assertion_id']).doNothing(),
    )
    .returning('id')
    .executeTakeFirst();
  return kept !== undefined;
}
