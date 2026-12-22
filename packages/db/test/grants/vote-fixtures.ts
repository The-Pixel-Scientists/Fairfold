// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for community votes (migration 0409, ADR 0068): a vote with two
// projects, voters with keys, and the public functions called as app_api
// with no tenant set.

import { createHash, randomUUID } from 'node:crypto';

import type pg from 'pg';

import { withClient } from '../connect.ts';
import { addOrganisation } from '../party/fixtures.ts';
import { asMigratorIn, insertRow, type Row, type TestTenant } from '../tenants.ts';
import { addParts, applicationRow, type Parts } from './application-fixtures.ts';

const HOUR = 3_600_000;
export const hours = (count: number) => new Date(Date.now() + count * HOUR);
export const hashOf = (key: string) => createHash('sha256').update(key).digest();

export const voteRow = (owner: TestTenant, parts: Parts, change: Row = {}): Row => ({
  tenant_id: owner.id,
  round_id: parts.round,
  title: 'Choose the Shoreline projects',
  kind: 'one',
  opens_at: hours(-1),
  closes_at: hours(24),
  timezone: 'Europe/London',
  created_by: parts.member,
  updated_by: parts.member,
  ...change,
});

export interface TestVote {
  readonly id: string;
  readonly parts: Parts;
  readonly options: readonly string[];
}

/** A draft vote with a project for each cost, as migrator. */
export async function addVote(
  client: pg.ClientBase,
  owner: TestTenant,
  change: Row = {},
  costs: readonly (number | null)[] = [null, null],
): Promise<TestVote> {
  const parts = await addParts(client, owner);
  const id = await insertRow(client, 'grants.vote', voteRow(owner, parts, change));
  const options: string[] = [];
  for (const [index, cost] of costs.entries()) {
    const application = await insertRow(client, 'grants.application', {
      ...applicationRow(owner, parts),
      organisation_id: await addOrganisation(client, owner),
    });
    options.push(
      await insertRow(client, 'grants.vote_option', {
        tenant_id: owner.id,
        vote_id: id,
        application_id: application,
        position: index + 1,
        title: `Project ${String(index + 1)}`,
        cost_minor: cost,
        agreed: true,
        created_by: parts.member,
        updated_by: parts.member,
      }),
    );
  }
  return { id, parts, options };
}

export const setVote = (client: pg.ClientBase, id: string) =>
  client.query("UPDATE grants.vote SET status = 'set' WHERE id = $1", [id]);

export const closeVote = (client: pg.ClientBase, id: string) =>
  client.query('UPDATE grants.vote SET closes_at = now() WHERE id = $1', [id]);

/** Puts the closing time in the past, which the vote's own trigger would refuse. */
export async function ageVote(client: pg.ClientBase, id: string): Promise<void> {
  await client.query('ALTER TABLE grants.vote DISABLE TRIGGER keep_vote');
  await client.query(
    `UPDATE grants.vote SET opens_at = now() - interval '9 days', status = 'set',
                            closes_at = now() - interval '2 days', keep_voters_days = 1
      WHERE id = $1`,
    [id],
  );
  await client.query('ALTER TABLE grants.vote ENABLE TRIGGER keep_vote');
}

export const voterRow = (
  owner: TestTenant,
  vote: TestVote,
  key: string,
  change: Row = {},
): Row => ({
  tenant_id: owner.id,
  vote_id: vote.id,
  route: 'code',
  key_hash: hashOf(key),
  created_by: vote.parts.member,
  ...change,
});

/** An open vote, committed, with a printed code for each key. */
export const openVote = (
  owner: TestTenant,
  keys: readonly string[],
  change: Row = {},
  costs?: readonly (number | null)[],
): Promise<TestVote> =>
  asMigratorIn(owner.id, async (client) => {
    await client.query(
      `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by_kind)
       VALUES ($1, 'grants', true, 'operator') ON CONFLICT DO NOTHING`,
      [owner.id],
    );
    const vote = await addVote(client, owner, change, costs);
    for (const key of keys) {
      await insertRow(client, 'grants.vote_voter', voterRow(owner, vote, key));
    }
    await setVote(client, vote.id);
    return vote;
  });

/** Casts a ballot as the public page does: app_api, with no tenant set. */
export const castVote = (
  slug: string,
  vote: string,
  key: string,
  choices: readonly (string | null)[],
): Promise<string | undefined> =>
  withClient('app_api', async (client) => {
    const { rows } = await client.query<{ code: string }>(
      'SELECT grants.cast_vote($1, $2, $3, $4, $5) AS code',
      [slug, vote, hashOf(key), choices, randomUUID()],
    );
    return rows[0]?.code;
  });

export const joinVote = (
  slug: string,
  vote: string,
  email: string,
  key: string,
  outward: string | null = null,
): Promise<string | undefined> =>
  withClient('app_api', async (client) => {
    const { rows } = await client.query<{ code: string }>(
      'SELECT code FROM grants.join_vote($1, $2, $3, $4, $5, $6, $7)',
      [slug, vote, email, email.toLowerCase(), outward, hashOf(key), randomUUID()],
    );
    return rows[0]?.code;
  });

export interface PublicPage {
  readonly state: string;
  readonly voter: string | null;
  readonly results: unknown;
  readonly options: readonly { readonly id: string; readonly goesForward: boolean | null }[];
}

export const publicVote = (
  slug: string,
  vote: string,
  key: string | null = null,
): Promise<{ code: string; page: PublicPage | null } | undefined> =>
  withClient('app_api', async (client) => {
    const { rows } = await client.query<{ code: string; page: PublicPage | null }>(
      'SELECT code, page FROM grants.public_vote($1, $2, $3)',
      [slug, vote, key === null ? null : hashOf(key)],
    );
    return rows[0];
  });
