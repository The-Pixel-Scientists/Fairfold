// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migrations 0183, 0184 and 0453 copy lists and caps from connect's
// contracts and from the permission catalogue. This reads each one back
// from the database and compares it with what it copies, so neither can
// change alone. packages/db has no dependency on a module, so the contracts
// are loaded by path at run time rather than imported.

import { clientChangePermissions, clientPermissions } from '@pixel-scientists/domain/platform';
import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface ConnectContracts {
  readonly MAX_LIVE_SECRETS: number;
  readonly SECRET_DAYS: number;
  readonly TOKEN_SECONDS: number;
  readonly MAX_EVENT_TYPES: number;
  readonly MAX_URL_LENGTH: number;
  readonly MAX_ATTEMPTS: number;
  readonly DELIVERY_LOG_DAYS: number;
  readonly SECRET_OVERLAP_HOURS: number;
  readonly deliveryStates: readonly string[];
  readonly deliveryCodes: readonly string[];
}

const CONTRACTS = new URL('../../../../modules/connect/src/contracts/index.ts', import.meta.url);

let connect: ConnectContracts;
let checks: Map<string, string>;
let functions: Map<string, string>;
let policies: Map<string, string>;

beforeAll(async () => {
  connect = (await import(CONTRACTS.href)) as ConnectContracts;
  await withClient('migrator', async (client) => {
    const read = async (text: string) => {
      const { rows } = await client.query<{ name: string; definition: string }>(text);
      return new Map(rows.map((row) => [row.name, row.definition]));
    };
    checks = await read(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'connect'::regnamespace AND o.contype = 'c'`,
    );
    functions = await read(
      `SELECT p.proname AS name, p.prosrc AS definition
         FROM pg_catalog.pg_proc p WHERE p.pronamespace = 'connect'::regnamespace`,
    );
    policies = await read(
      `SELECT p.policyname AS name, p.qual AS definition
         FROM pg_catalog.pg_policies p WHERE p.schemaname = 'connect'`,
    );
  });
}, 60_000);

function named(from: Map<string, string>, name: string): string {
  const definition = from.get(name);
  if (definition === undefined) throw new Error(`There is nothing named ${name}.`);
  return definition;
}

const literals = (name: string) =>
  [...named(checks, name).matchAll(/'((?:[^']|'')*)'::text/g)].map((match) => match[1] ?? '');

describe('the connect checks in migrations 0183 and 0184', () => {
  it('list exactly the permissions an API client may hold', () => {
    expect(literals('api_client_permissions_check').toSorted()).toEqual(
      [...clientPermissions].toSorted(),
    );
  });

  it('ask who approved a client for exactly the permissions that change records', () => {
    expect(literals('api_client_changes_approved').toSorted()).toEqual(
      [...clientChangePermissions].toSorted(),
    );
  });

  it("use the grants schema's text pattern for a client's name", async () => {
    const pattern = (definition: string) => /!~ '((?:[^']|'')*)'/.exec(definition)?.[1];
    const grants = await withClient('migrator', (client) =>
      client.query<{ definition: string }>(
        `SELECT pg_catalog.pg_get_constraintdef(o.oid) AS definition
           FROM pg_catalog.pg_constraint o
          WHERE o.connamespace = 'grants'::regnamespace AND o.conname = 'programme_title_text'`,
      ),
    );
    expect(pattern(named(checks, 'api_client_name_text'))).toBe(
      pattern(grants.rows[0]?.definition ?? ''),
    );
  });

  it('copy the delivery states and codes', () => {
    expect(literals('webhook_delivery_state_check')).toEqual(connect.deliveryStates);
    expect(literals('webhook_delivery_code_check')).toEqual(connect.deliveryCodes);
    expect(literals('webhook_attempt_code_check')).toEqual(connect.deliveryCodes);
  });

  it('copy the caps on addresses, event types and attempts', () => {
    expect(named(checks, 'webhook_url_check')).toContain(`<= ${String(connect.MAX_URL_LENGTH)})`);
    expect(named(checks, 'webhook_event_types_check')).toContain(
      `<= ${String(connect.MAX_EVENT_TYPES)})`,
    );
    expect(named(checks, 'webhook_attempt_number_check')).toContain(
      `<= ${String(connect.MAX_ATTEMPTS)})`,
    );
  });

  it('copy how long a secret, a token, an old signing secret and the log last', () => {
    const secrets = named(functions, 'set_secret_times');
    expect(secrets).toContain(`>= ${String(connect.MAX_LIVE_SECRETS)} THEN`);
    expect(secrets).toContain(`interval '${String(connect.SECRET_DAYS)} days'`);
    expect(named(functions, 'set_token_times')).toContain(
      `interval '${String(connect.TOKEN_SECONDS / 60)} minutes'`,
    );
    expect(named(functions, 'keep_webhook')).toContain(
      `interval '${String(connect.SECRET_OVERLAP_HOURS)} hours'`,
    );
    expect(named(policies, 'webhook_delivery_delete_expired')).toContain(
      `'${String(connect.DELIVERY_LOG_DAYS)} days'::interval`,
    );
  });
});
