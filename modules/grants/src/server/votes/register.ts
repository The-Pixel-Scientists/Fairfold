// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A vote's register: who is on it, and taking people off. After voting
// closes it says who voted, as a public election's marked register does,
// and never for what.

import { VOTER_PAGE_SIZE } from '../../contracts/index.ts';
import type { Voter, VoterList, VoterQuery } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { emailKey, newCode } from './keys.ts';
import { voteState } from './state.ts';
import { voteDb, type VoteRecord } from './tables.ts';

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Puts people on the register, leaving out anybody already there, and answers who was new. */
export async function addListed(
  tx: Tx,
  voteId: string,
  people: readonly { readonly email: string; readonly name: string }[],
  by: string,
): Promise<string[]> {
  const byKey = new Map(people.map((person) => [emailKey(person.email), person]));
  const added = await voteDb(tx)
    .insertInto('grants.vote_voter')
    .values((eb) =>
      [...byKey].map(([key, { email, name }]) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        vote_id: voteId,
        route: 'list' as const,
        email,
        email_key: key,
        name,
        key_hash: null,
        created_by: by,
      })),
    )
    .onConflict((conflict) => conflict.constraint('vote_voter_address_once').doNothing())
    .returning('id')
    .execute();
  return added.map(({ id }) => id);
}

/** Printed codes, which only this answer ever holds, and never beside the voter each belongs to. */
export async function addCodes(
  tx: Tx,
  voteId: string,
  { codes, batch }: { readonly codes: number; readonly batch: string },
  by: string,
): Promise<{ voters: string[]; codes: string[] }> {
  const made = await Promise.all(Array.from({ length: codes }, newCode));
  const rows = await voteDb(tx)
    .insertInto('grants.vote_voter')
    .values((eb) =>
      made.map(({ hash }) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        vote_id: voteId,
        route: 'code' as const,
        email: null,
        email_key: null,
        batch,
        key_hash: hash,
        created_by: by,
      })),
    )
    .returning('id')
    .execute();
  return { voters: rows.map(({ id }) => id), codes: made.map(({ key }) => key) };
}

/** Takes a voter off, or only their name and address, and answers whether there was anything to take. */
export async function takeOff(
  tx: Tx,
  voteId: string,
  voterId: string,
  what: 'voter' | 'details',
): Promise<boolean> {
  const blank = { email: null, email_key: null, name: '' };
  const removed = await voteDb(tx)
    .updateTable('grants.vote_voter')
    .set(what === 'voter' ? { ...blank, key_hash: null, removed: true } : blank)
    .where('id', '=', voterId)
    .where('vote_id', '=', voteId)
    .where('removed', '=', false)
    .returning('id')
    .executeTakeFirst();
  return removed !== undefined;
}

export async function listRegister(
  tx: Tx,
  vote: VoteRecord,
  query: VoterQuery,
  now: Date,
): Promise<VoterList> {
  const db = voteDb(tx);
  const state = voteState(vote, now);
  const closed = vote.status !== 'draft' && vote.closes_at <= now;
  let voters = db
    .selectFrom('grants.vote_voter as v')
    .where('v.vote_id', '=', vote.id)
    .where('v.removed', '=', false);
  if (query.route !== undefined) voters = voters.where('v.route', '=', query.route);
  if (query.link === 'failed') voters = voters.where('v.link_state', '=', 'failed');
  if (query.link === 'waiting') {
    voters = voters
      .where('v.route', '=', 'list')
      .where('v.email', 'is not', null)
      .where('v.link_state', 'in', ['none', 'waiting']);
  }
  const words = query.q ?? '';
  if (words !== '') {
    const like = `%${escapeLike(words)}%`;
    voters = voters.where((eb) =>
      eb.or([
        eb('v.email', 'ilike', like),
        eb('v.name', 'ilike', like),
        eb('v.batch', 'ilike', like),
      ]),
    );
  }
  const [{ matching }, batches] = await Promise.all([
    voters.select((eb) => eb.fn.countAll<string>().as('matching')).executeTakeFirstOrThrow(),
    db
      .selectFrom('grants.vote_voter')
      .select((eb) => ['batch', eb.fn.countAll<string>().as('codes')])
      .where('vote_id', '=', vote.id)
      .where('route', '=', 'code')
      .where('removed', '=', false)
      .groupBy('batch')
      .orderBy('batch')
      .execute(),
  ]);
  const pages = Math.max(1, Math.ceil(Number(matching) / VOTER_PAGE_SIZE));
  const page = Math.min(Number(query.page ?? 1), pages);
  const rows = await voters
    .select((eb) => [
      'v.id',
      'v.route',
      'v.email',
      'v.name',
      'v.batch',
      'v.link_state',
      'v.created_at',
      eb
        .exists(
          eb.selectFrom('grants.vote_mark as m').select('m.id').whereRef('m.voter_id', '=', 'v.id'),
        )
        .$castTo<boolean>()
        .as('voted'),
    ])
    // By address, then name, so a page never says who joined or voted when.
    .orderBy('v.email_key', (order) => order.asc().nullsLast())
    .orderBy('v.batch')
    .orderBy('v.id')
    .limit(VOTER_PAGE_SIZE)
    .offset((page - 1) * VOTER_PAGE_SIZE)
    .execute();
  return {
    voters: rows.map((row): Voter => ({
      id: row.id,
      route: row.route,
      email: row.email,
      name: row.name,
      batch: row.batch,
      link: row.link_state,
      addedAt: row.created_at.toISOString(),
      // The database would say no to all of these until then; null says why.
      voted: closed && state !== 'cancelled' ? row.voted : null,
    })),
    batches: batches.map(({ batch, codes }) => ({ batch, codes: Number(codes) })),
    matching: Number(matching),
    page,
    pages,
  };
}
