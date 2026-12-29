// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Works out what is to be done about each person at the mailing service
// (ADR 0131), from who is in what is shared, who may be contacted about the
// link's purpose, and what was sent before. It calls nowhere and changes
// only what is to be done: work.ts does it, and asks about each person
// again at that moment.

import { engageDb, type Tx } from '../context.ts';
import type { ServiceDeps } from './work.ts';
import { MAX_SENT, PERSON, SHARE, readShares } from './rows.ts';

/** People written in one statement. */
const BATCH = 1000;

/** How long before Fairfold looks again at somebody who is not subscribed there. */
const LOOK_AGAIN_MS = 23 * 3_600_000;

export type Todo = 'send' | 'stop' | 'replace' | 'erase';

export interface PersonRow {
  readonly id: string;
  readonly person_id: string;
  readonly external_id: string | null;
  readonly state: string;
  readonly share_ids: readonly string[];
  readonly wanted_ids: readonly string[];
  readonly todo: string | null;
  readonly sent_at: Date | null;
  readonly checked_at: Date | null;
}

export const personColumns = [
  'id',
  'person_id',
  'external_id',
  'state',
  'share_ids',
  'wanted_ids',
  'todo',
  'sent_at',
  'checked_at',
] as const;

const same = (some: readonly string[], others: readonly string[]) =>
  some.length === others.length && some.every((one) => others.includes(one));

export async function planPeople(
  tx: Tx,
  deps: Pick<ServiceDeps, 'audiences' | 'mayContactEach' | 'details' | 'now'>,
  link: { readonly id: string; readonly purpose: string },
  /** While a link ends, or Communications is off, nobody new goes: only a consent that ended counts. */
  { ending, idOf }: { readonly ending: boolean; readonly idOf: (email: string) => string },
): Promise<void> {
  const db = engageDb(tx);
  const now = deps.now().getTime();

  const wanted = new Map<string, string[]>();
  const kept = new Set<string>();
  for (const share of ending ? [] : await readShares(tx, link.id)) {
    if (share.ended) continue;
    const people = await deps.audiences.people(tx, share.audience, link.purpose, MAX_SENT + 1);
    const problem = people === null ? 'gone' : people.length > MAX_SENT ? 'too_many' : null;
    if (problem !== share.problem) {
      await db.updateTable(SHARE).set({ problem }).where('id', '=', share.id).execute();
    }
    // One that can't be read now leaves everyone who has its tag as they are.
    if (people === null || problem !== null) kept.add(share.id);
    else for (const id of people) wanted.set(id, [...(wanted.get(id) ?? []), share.id]);
  }

  if (ending) {
    await db
      .updateTable(PERSON)
      .set({ todo: null })
      .where('link_id', '=', link.id)
      .where('todo', '=', 'send')
      .execute();
  }
  const rows: readonly PersonRow[] = await db
    .selectFrom(PERSON)
    .select(personColumns)
    .where('link_id', '=', link.id)
    .where('external_id', 'is not', null)
    .orderBy('id')
    .execute();
  const byExternal = new Map(rows.map((row) => [row.external_id, row]));
  const live = rows.filter(({ state }) => state === 'sent' || state === 'waiting');
  const ids = [...new Set([...wanted.keys(), ...live.map((row) => row.person_id)])].sort();
  const allowed = await deps.mayContactEach(tx, {
    personIds: ids,
    channel: 'email',
    message: { kind: 'marketing', purpose: link.purpose },
  });
  const details = await deps.details(tx, ids);

  const changes = new Map<
    string,
    { todo: Todo | null; wanted: readonly string[]; ids: string[] }
  >();
  const change = (row: PersonRow, todo: Todo | null, shares: readonly string[]) => {
    if (row.todo === todo && same(row.wanted_ids, shares)) return;
    const key = JSON.stringify([todo, shares]);
    const group = changes.get(key) ?? { todo, wanted: shares, ids: [] };
    group.ids.push(row.id);
    changes.set(key, group);
  };

  // Those who are to be there, and have not been sent before.
  const added = new Map<string, { person: string; wanted: readonly string[] }>();
  for (const personId of ids) {
    const shares = wanted.get(personId);
    const person = details.get(personId);
    if (shares === undefined || person === undefined || allowed.get(personId)?.allowed !== true) {
      continue;
    }
    const externalId = idOf(person.email);
    const row = byExternal.get(externalId);
    if (row === undefined) {
      // Two people with one address are one contact there, under whoever comes first.
      if (!added.has(externalId)) added.set(externalId, { person: personId, wanted: shares });
      continue;
    }
    if (row.person_id !== personId || row.todo === 'erase' || row.state === 'sent') continue;
    const due = row.checked_at === null || now - row.checked_at.getTime() > LOOK_AGAIN_MS;
    if (row.state === 'waiting' || due) change(row, 'send', shares);
  }

  // Those who are there, or are on their way.
  for (const row of live) {
    if (row.todo === 'erase') continue;
    const answer = allowed.get(row.person_id);
    const person = details.get(row.person_id);
    const there = row.state === 'sent';
    if (answer?.allowed !== true) {
      const todo =
        answer?.code === 'person_erased'
          ? 'erase'
          : answer?.code === 'no_contact_point'
            ? 'replace'
            : 'stop';
      change(row, there ? todo : null, []);
      continue;
    }
    if (person === undefined || idOf(person.email) !== row.external_id) {
      change(row, there ? 'replace' : null, []);
      continue;
    }
    if (ending) {
      change(row, null, row.share_ids);
      continue;
    }
    const shares = [
      ...(wanted.get(row.person_id) ?? []),
      ...row.share_ids.filter((id) => kept.has(id)),
    ];
    if (!there) {
      if (shares.length === 0) change(row, null, []);
      continue;
    }
    const changed = row.sent_at === null || person.changedAt > row.sent_at;
    change(row, changed || !same(row.share_ids, shares) ? 'send' : null, shares);
  }

  for (const { todo, wanted: shares, ids: group } of changes.values()) {
    for (let start = 0; start < group.length; start += BATCH) {
      await db
        .updateTable(PERSON)
        .set({ todo, wanted_ids: [...shares] })
        .where('id', 'in', group.slice(start, start + BATCH))
        // An erasure that came in the meantime comes first.
        .where((eb) => eb.or([eb('todo', 'is', null), eb('todo', '<>', 'erase')]))
        .execute();
    }
  }
  const people = [...added];
  for (let start = 0; start < people.length; start += BATCH) {
    await db
      .insertInto(PERSON)
      .values((eb) =>
        people.slice(start, start + BATCH).map(([externalId, one]) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          link_id: link.id,
          person_id: one.person,
          external_id: externalId,
          wanted_ids: [...one.wanted],
          todo: 'send',
        })),
      )
      .execute();
  }
}
