// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the handlers and the worker both read of the link to the mailing
// service (ADR 0131).

import type { Audience, ServiceLink } from '../../contracts/index.ts';
import { engageDb, iso, type Tx } from '../context.ts';

export const LINK = 'engage.service_link';
export const SHARE = 'engage.service_share';
export const PERSON = 'engage.service_person';

/** The codes of people the service still has, or still has subscribed, and should not. */
export const OWED = ['not_deleted', 'not_stopped'] as const;

/** The most people one share sends. */
export const MAX_SENT = 50_000;

const columns = [
  'id',
  'service',
  'account_name',
  'audience_id',
  'audience_name',
  'purpose',
  'key_changed_at',
  'status',
  'problem',
  'synced_at',
  'created_at',
  'ended_at',
] as const;

/** The open link, or with `ended` the last one there was. */
export async function readLink(
  tx: Tx,
  { lock = false, ended = false } = {},
): Promise<ServiceLink | null> {
  const row = await engageDb(tx)
    .selectFrom(LINK)
    .select(columns)
    .$if(!ended, (query) => query.where('status', '<>', 'ended'))
    .orderBy((eb) => eb('status', '=', 'ended'))
    .orderBy('created_at', 'desc')
    .limit(1)
    .$if(lock, (query) => query.forNoKeyUpdate())
    .executeTakeFirst();
  if (row === undefined) return null;
  return {
    id: row.id,
    service: row.service as ServiceLink['service'],
    accountName: row.account_name,
    audienceId: row.audience_id,
    audienceName: row.audience_name,
    purpose: row.purpose,
    status: row.status as ServiceLink['status'],
    problem: row.problem as ServiceLink['problem'],
    keyChangedAt: iso(row.key_changed_at),
    syncedAt: row.synced_at === null ? null : iso(row.synced_at),
    createdAt: iso(row.created_at),
    endedAt: row.ended_at === null ? null : iso(row.ended_at),
  };
}

/** When the open link was last given a key, for refusing a new one sent from an older page (ADR 0089). */
export const serviceKeyChange = {
  lastChange: async (tx: Tx): Promise<Date | null> => {
    const link = await readLink(tx, { lock: true });
    return link === null ? null : new Date(link.keyChangedAt);
  },
};

export interface ShareRow {
  readonly id: string;
  readonly tag: string;
  readonly audience: Audience;
  readonly problem: string | null;
  readonly ended: boolean;
}

/** Every share of the link, ended ones too, oldest first. */
export async function readShares(tx: Tx, linkId: string): Promise<readonly ShareRow[]> {
  const rows = await engageDb(tx)
    .selectFrom(SHARE)
    .select(['id', 'tag', 'audience_kind', 'audience_id', 'problem', 'ended_at'])
    .where('link_id', '=', linkId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    tag: row.tag,
    audience: (row.audience_id === null
      ? { kind: 'everyone' }
      : { kind: row.audience_kind, id: row.audience_id }) as Audience,
    problem: row.problem,
    ended: row.ended_at !== null,
  }));
}
