// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's part of the link to the mailing service (ADR 0131). A
// `refresh` reads the account and its audiences. A `sync` brings back who
// left there and works out what is to be done; `people` then does it for a
// batch of them, and asks for another run while there are more, so nothing
// long is held open. Each run looks at how somebody stands there before it
// changes anything, so one that is cut short and run again does no harm.
//
// The rules, in one place:
//   - Consent is asked for again as each person is sent.
//   - Whoever has left there is never subscribed again by Fairfold. Their
//     consent here ends too, unless they agreed again after they left.
//   - When consent ends here, they are unsubscribed there.
//   - Somebody archived there may have unsubscribed first, so that is asked
//     before they are taken to have been tidied away. The service can't
//     always say, and then no mailing goes to them from here (held.ts).
//   - An erasure or an ended consent goes before anybody new, and one the
//     service would not do is kept, said and tried again.

import type { MailingServiceKey, ServiceProblem } from '../../contracts/index.ts';
import type { Audiences, EngageDependencies, Tx } from '../context.ts';
import { engageDb } from '../context.ts';
import {
  ServiceFailure,
  type AudienceClient,
  type Change,
  type Found,
  type LeaversPage,
  type OpenService,
  type ServiceClient,
} from './client.ts';
import { heldBack, isHeld } from './held.ts';
import { personColumns, planPeople, type PersonRow, type Todo } from './plan.ts';
import { LINK, OWED, PERSON, readShares } from './rows.ts';

/** People dealt with in one run, and so in one transaction. */
export const PEOPLE_BATCH = 25;
/** Mailchimp takes ten requests at once from an account; half of that is left to the funder's other tools. */
const AT_ONCE = 5;
/** A run takes nobody new after this long, so its transaction is never held open for minutes. */
const LONGEST_MS = 15_000;
/** How often a run is tried again before the next hourly one takes over. */
const MOST_TRIES = 5;
/** Who left is read again from this long before the last time, for a clock that differs. */
const OVERLAP_MS = 3_600_000;
/** How far the service's clock may be from this one when two moments are compared. */
const CLOCKS_MS = 300_000;
/** People the service failed on before a run gives up on the rest of its batch. */
const MOST_FAILURES = 3;
/** Somebody tried this lately goes behind everybody else, and what is owed waits this long. */
const LATELY_MS = 50 * 60_000;

/** Where a long read of who left had got to when its run was over. */
export interface ReadingPlace {
  /** Those who left since then are read, */
  readonly since: string;
  /** which this read began, and so has read up to once it is over. */
  readonly started: string;
  /** The page to read next, or null for the first. */
  readonly page: LeaversPage | null;
}

export interface ServiceWork {
  readonly linkId: string;
  readonly task: 'refresh' | 'sync' | 'people';
  readonly tries: number;
  /** Where a `sync` carries on reading who left, for one that was cut short. */
  readonly reading?: ReadingPlace | undefined;
}

export interface ServicePlace {
  readonly tenantId: string;
  readonly linkId: string;
}

/** What a person's record says that the service is told. */
export interface PersonDetails {
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly changedAt: Date;
}

export interface ServiceDeps {
  readonly open: OpenService;
  /** Opens a sealed key. Missing where the server has no secret to open it with. */
  readonly unseal:
    ((place: ServicePlace, sealed: Buffer, keyVersion: number) => string) | undefined;
  readonly audiences: Audiences;
  readonly mayContactEach: EngageDependencies['mayContactEach'];
  /** Those of these people who have an address, through the party module. */
  readonly details: (
    tx: Tx,
    personIds: readonly string[],
  ) => Promise<ReadonlyMap<string, PersonDetails>>;
  /** When each of them last agreed to the purpose, for those who agree to it now. */
  readonly agreedAt: (
    tx: Tx,
    personIds: readonly string[],
    purpose: string,
  ) => Promise<ReadonlyMap<string, Date>>;
  /**
   * Records that they unsubscribed: consent withdrawn, and the address, where they still have one
   * here, kept from any other send.
   */
  readonly unsubscribed: (
    tx: Tx,
    person: {
      readonly personId: string;
      readonly address: string | undefined;
      readonly purpose: string;
    },
  ) => Promise<void>;
  /**
   * Whether Communications is switched on. While it is off nobody new is
   * sent, and who left, whose consent ended and who was erased still count.
   */
  readonly sending: (tx: Tx) => Promise<boolean>;
  /** Whether this server can record an unsubscribe. A link to a real service is stopped where it can't. */
  readonly canRecord: boolean;
  /** Puts what the worker did to the link itself in the audit log. */
  readonly audit: (event: {
    readonly action: 'engage.service_link.stopped';
    readonly entityId: string;
    readonly changes: Readonly<Record<string, { readonly after?: string | null }>>;
  }) => Promise<void>;
  readonly now: () => Date;
}

export type ServiceNext = readonly {
  readonly work: ServiceWork;
  readonly waitSeconds: number;
}[];

interface Link {
  readonly id: string;
  readonly tenant_id: string;
  readonly service: string;
  readonly sealed_secret: Buffer | null;
  readonly key_version: number | null;
  readonly audience_id: string | null;
  readonly purpose: string | null;
  readonly status: string;
  readonly read_to: Date | null;
}

const linkColumns = [
  'id',
  'tenant_id',
  'service',
  'sealed_secret',
  'key_version',
  'audience_id',
  'purpose',
  'status',
  'read_to',
] as const;

const readRow = (tx: Tx, linkId: string): Promise<Link | undefined> =>
  engageDb(tx).selectFrom(LINK).select(linkColumns).where('id', '=', linkId).executeTakeFirst();

/** The open link and what the hourly look does about it. Undefined where there is none. */
export async function serviceToSync(
  tx: Tx,
): Promise<Pick<ServiceWork, 'linkId' | 'task'> | undefined> {
  const row = await engageDb(tx)
    .selectFrom(LINK)
    .select(['id', 'status'])
    .where('status', '<>', 'ended')
    .executeTakeFirst();
  if (row === undefined) return undefined;
  // One that stopped may have been put right at the service, so it is asked again.
  const again = row.status === 'new' || row.status === 'stopped';
  return { linkId: row.id, task: again ? 'refresh' : 'sync' };
}

function openLink(deps: ServiceDeps, link: Link): ServiceClient {
  const service = link.service as MailingServiceKey;
  if (link.sealed_secret === null || link.key_version === null) return deps.open(service, null);
  if (deps.unseal === undefined || !deps.canRecord) throw ServiceFailure.stops('no_key');
  let key: string;
  try {
    key = deps.unseal(
      { tenantId: link.tenant_id, linkId: link.id },
      link.sealed_secret,
      link.key_version,
    );
  } catch {
    throw ServiceFailure.stops('no_key');
  }
  return deps.open(service, key);
}

/**
 * Ends the link: the key goes, and so does every id made from an address,
 * but for the people the service should no longer have and still does. Theirs
 * is what a later link to the same audience finds them by.
 */
async function finish(
  tx: Tx,
  deps: ServiceDeps,
  link: Link,
  problem: ServiceProblem | null,
): Promise<void> {
  const db = engageDb(tx);
  const people = db.updateTable(PERSON).where('link_id', '=', link.id);
  // What could not be done is said, so that a person can do it there.
  const owed = { wanted_ids: [], todo: null, checked_at: null };
  await people
    .set({ ...owed, state: 'erased', code: 'not_deleted' })
    .where('todo', '=', 'erase')
    .execute();
  await people
    .set({ ...owed, code: 'not_stopped' })
    .where('todo', 'in', ['stop', 'replace'])
    .where('state', '=', 'sent')
    .execute();
  if (problem !== null && link.purpose !== null) {
    // It may have failed before anybody whose consent ended was found.
    const sent = await db
      .selectFrom(PERSON)
      .select(['id', 'person_id'])
      .where('link_id', '=', link.id)
      .where('state', '=', 'sent')
      .execute();
    const allowed = await deps.mayContactEach(tx, {
      personIds: [...new Set(sent.map((row) => row.person_id))],
      channel: 'email',
      message: { kind: 'marketing', purpose: link.purpose },
    });
    const ended = sent.filter((row) => allowed.get(row.person_id)?.allowed !== true);
    for (let start = 0; start < ended.length; start += 1000) {
      await people
        .set({ ...owed, code: 'not_stopped' })
        .where(
          'id',
          'in',
          ended.slice(start, start + 1000).map(({ id }) => id),
        )
        .execute();
    }
  }
  await people
    .set({ external_id: null, wanted_ids: [], todo: null })
    .where('external_id', 'is not', null)
    .where((eb) => eb.or([eb('code', 'is', null), eb('code', 'not in', [...OWED])]))
    .execute();
  await db
    .updateTable(LINK)
    .set({ status: 'ended', problem, sealed_secret: null, key_version: null })
    .where('id', '=', link.id)
    .execute();
}

/** Stops the link until somebody puts it right, and says so in the audit log the first time. */
async function stop(tx: Tx, deps: ServiceDeps, link: Link, problem: ServiceProblem) {
  await engageDb(tx)
    .updateTable(LINK)
    .set({ status: 'stopped', problem })
    .where('id', '=', link.id)
    .execute();
  if (link.status === 'stopped') return;
  await deps.audit({
    action: 'engage.service_link.stopped',
    entityId: link.id,
    changes: { [`${LINK}.problem`]: { after: problem } },
  });
}

async function refresh(tx: Tx, link: Link, client: ServiceClient): Promise<ServiceNext> {
  const { name } = await client.account();
  const audiences = await client.audiences();
  const chosen = audiences.find(({ id }) => id === link.audience_id);
  if (link.audience_id !== null && chosen === undefined)
    throw ServiceFailure.stops('audience_gone');
  await engageDb(tx)
    .updateTable(LINK)
    .set({
      account_name: name === '' ? null : name,
      audiences: JSON.stringify(audiences.slice(0, 1000)),
      ...(chosen === undefined ? {} : { audience_name: chosen.name }),
      status: 'working',
      problem: null,
    })
    .where('id', '=', link.id)
    .execute();
  return chosen === undefined
    ? []
    : [{ work: { linkId: link.id, task: 'sync', tries: 0 }, waitSeconds: 0 }];
}

/** Whether they agreed again after they left there, and so still agree here. */
const agreedSince = (agreed: Date | undefined, left: Date | null) =>
  agreed !== undefined && left !== null && agreed > left;

/** When somebody unsubscribed there, as far as the service says. */
interface Leaving {
  readonly at: Date | null;
  /** When anything about them last changed there, which is all there is to go by without `at`. */
  readonly changedAt: Date | null;
}

/** Whether what they agree to here is newer than their leaving there. */
function stillAgrees(row: PersonRow, agreed: Date | undefined, { at, changedAt }: Leaving) {
  if (row.state === 'stopped' || row.state === 'left') {
    // Their consent here ended already, so agreeing now is agreeing again,
    // unless the service says that they left again after that.
    if (at === null) return true;
    // Fairfold unsubscribed this one itself, at about the time it last looked.
    const own = (row.checked_at?.getTime() ?? 0) + CLOCKS_MS;
    if (row.state === 'stopped' && at.getTime() <= own) return true;
  }
  return agreedSince(agreed, at ?? changedAt);
}

/** Somebody unsubscribed there. Their consent here ends too, unless they have agreed again since. */
async function recordLeft(
  tx: Tx,
  deps: ServiceDeps,
  purpose: string,
  row: PersonRow,
  leaving: Leaving,
): Promise<{ state: 'left'; code: string | null }> {
  const agreed = (await deps.agreedAt(tx, [row.person_id], purpose)).get(row.person_id);
  if (stillAgrees(row, agreed, leaving)) return { state: 'left', code: 'agreed_since' };
  const address = (await deps.details(tx, [row.person_id])).get(row.person_id)?.email;
  await deps.unsubscribed(tx, { personId: row.person_id, address, purpose });
  return { state: 'left', code: row.state === 'waiting' ? 'left_before' : null };
}

/** What one page of those who left says of the people Fairfold sent. */
async function takeIn(
  tx: Tx,
  deps: ServiceDeps,
  link: Link & { readonly purpose: string },
  changes: readonly Change[],
  since: Date,
): Promise<void> {
  const db = engageDb(tx);
  const last = new Map(changes.map((change) => [change.externalId, change]));
  // Asked even of an empty page, so that the transaction is never idle for two calls in a row.
  const rows: readonly PersonRow[] = await db
    .selectFrom(PERSON)
    .select(personColumns)
    .where('link_id', '=', link.id)
    .where('external_id', 'in', last.size === 0 ? [''] : [...last.keys()])
    .where('state', 'in', ['sent', 'left', 'stopped'])
    .where((eb) => eb.or([eb('todo', 'is', null), eb('todo', 'not in', ['erase', 'look'])]))
    .orderBy('id')
    .forUpdate()
    .execute();
  if (rows.length === 0) return;
  const agreed = await deps.agreedAt(
    tx,
    [...new Set(rows.map((row) => row.person_id))],
    link.purpose,
  );
  for (const row of rows) {
    const change = last.get(row.external_id ?? '');
    if (change === undefined) continue;
    if (row.state !== 'sent') {
      // They had left before, and agree here again. If they left there again
      // since the last look, the service may not say when, so this is what counts.
      const again =
        change.standing === 'unsubscribed' &&
        agreed.has(row.person_id) &&
        (row.checked_at?.getTime() ?? 0) + CLOCKS_MS < since.getTime();
      if (!again) continue;
    }
    // One who was archived may have unsubscribed first, and one who agreed
    // lately may have done so after leaving. Both are asked about apart.
    const ask =
      row.state === 'sent' &&
      (change.standing === 'archived' ||
        (change.standing === 'unsubscribed' && (agreed.get(row.person_id) ?? since) > since));
    await db
      .updateTable(PERSON)
      .set(
        ask
          ? { todo: 'look' }
          : {
              ...(change.standing === 'unsubscribed'
                ? await recordLeft(tx, deps, link.purpose, row, {
                    // Somebody who had left before is only taken to have left again by a time.
                    at: row.state === 'sent' ? null : change.at,
                    changedAt: change.at,
                  })
                : { state: 'bounced', code: null }),
              todo: null,
              checked_at: deps.now(),
            },
      )
      .where('id', '=', row.id)
      .execute();
  }
}

/**
 * Brings back who left since the last time, a page at a time. Answers where
 * the next run carries on, or null once everyone has been read: only then
 * does the time that has been read up to move.
 */
async function collect(
  tx: Tx,
  deps: ServiceDeps,
  link: Link & { readonly purpose: string },
  audience: AudienceClient,
  reading: ReadingPlace | undefined,
): Promise<ReadingPlace | null> {
  let place: ReadingPlace = reading ?? {
    since: new Date((link.read_to ?? deps.now()).getTime() - OVERLAP_MS).toISOString(),
    started: deps.now().toISOString(),
    page: null,
  };
  const since = new Date(place.since);
  const until = Date.now() + LONGEST_MS;
  for (;;) {
    const { changes, next } = await audience.leftSince(since, place.page);
    await takeIn(tx, deps, link, changes, since);
    if (next === null) break;
    place = { ...place, page: next };
    if (Date.now() > until) return place;
  }
  await engageDb(tx)
    .updateTable(LINK)
    .set({ read_to: new Date(place.started) })
    .where('id', '=', link.id)
    .execute();
  return null;
}

/** People of an ended link to the same audience whom the service should no longer have, and still does. */
const owedThere = (tx: Tx, deps: ServiceDeps, link: Link) =>
  engageDb(tx)
    .selectFrom(`${PERSON} as person`)
    .innerJoin(`${LINK} as before`, 'before.id', 'person.link_id')
    .where('before.id', '<>', link.id)
    .where('before.service', '=', link.service)
    .where('before.audience_id', '=', link.audience_id)
    .where('person.external_id', 'is not', null)
    .where((eb) =>
      eb.or([
        eb('person.checked_at', 'is', null),
        eb('person.checked_at', '<', new Date(deps.now().getTime() - LATELY_MS)),
      ]),
    );

/** Does what an ended link still owed this audience, before anybody new. */
async function settleOwed(
  tx: Tx,
  deps: ServiceDeps,
  link: Link & { readonly purpose: string },
  audience: AudienceClient,
  idOf: (email: string) => string,
): Promise<void> {
  const db = engageDb(tx);
  const rows = await owedThere(tx, deps, link)
    .select(['person.id', 'person.person_id', 'person.external_id', 'person.state', 'person.todo'])
    .orderBy('person.id')
    .limit(AT_ONCE)
    // An erasure that comes meanwhile waits, and is not written over.
    .forUpdate('person')
    .execute();
  if (rows.length === 0) return;
  const personIds = [...new Set(rows.map((row) => row.person_id))];
  const allowed = await deps.mayContactEach(tx, {
    personIds,
    channel: 'email',
    message: { kind: 'marketing', purpose: link.purpose },
  });
  const details = await deps.details(tx, personIds);
  for (const { id, person_id: personId, external_id: externalId, ...row } of rows) {
    if (externalId === null) continue;
    const erase = row.state === 'erased' || row.todo === 'erase';
    const person = details.get(personId);
    const theirs = person !== undefined && idOf(person.email) === externalId;
    let set: Record<string, unknown> = erase
      ? { state: 'erased', code: null, share_ids: [] }
      : { state: 'stopped', code: null, share_ids: [] };
    try {
      if (erase) await audience.erase(externalId);
      else if (allowed.get(personId)?.allowed === true && theirs) set = { code: null };
      else {
        const found = await audience.find(externalId, true);
        if (found?.standing === 'subscribed' || found?.standing === 'unconfirmed') {
          await audience.unsubscribe(externalId);
        }
      }
      set = { ...set, external_id: null };
    } catch (error) {
      if (!(error instanceof ServiceFailure) || error.then !== 'refused') throw error;
      // Still owed, and still the same thing that is owed.
      set = erase ? { state: 'erased', code: 'not_deleted' } : { code: 'not_stopped' };
    }
    await db
      .updateTable(PERSON)
      .set({ ...set, todo: null, checked_at: deps.now() })
      .where('id', '=', id)
      .execute();
  }
}

const anyoneLeft = async (tx: Tx, deps: ServiceDeps, link: Link): Promise<boolean> =>
  (await engageDb(tx)
    .selectFrom(PERSON)
    .select('id')
    .where('link_id', '=', link.id)
    .where('todo', 'is not', null)
    .limit(1)
    .executeTakeFirst()) !== undefined ||
  (await owedThere(tx, deps, link).select('person.id').limit(1).executeTakeFirst()) !== undefined;

/** Asks for the next batch, or says that everyone has been dealt with. */
async function onwards(tx: Tx, deps: ServiceDeps, link: Link): Promise<ServiceNext> {
  if (await anyoneLeft(tx, deps, link)) {
    return [{ work: { linkId: link.id, task: 'people', tries: 0 }, waitSeconds: 0 }];
  }
  if (link.status === 'ending') await finish(tx, deps, link, null);
  else {
    await engageDb(tx)
      .updateTable(LINK)
      .set({ synced_at: deps.now() })
      .where('id', '=', link.id)
      .execute();
  }
  return [];
}

/** What a run says of one person once the service has answered. */
interface Outcome {
  readonly set: {
    readonly state?: string;
    readonly code?: string | null;
    readonly share_ids?: string[];
    readonly external_id?: null;
    readonly sent_at?: Date;
  };
  /** They unsubscribed there at some time, which is still to be recorded here. */
  readonly left?: Leaving;
}

/**
 * Whether somebody taken out there has agreed here since. One whose leaving
 * was found before that agreed again after it, and one said to have agreed
 * since stays so. For the rest, it goes by when they were taken out where
 * the service says, and by the last look where it does not.
 */
function agreedAfter(row: PersonRow, agreed: Date | undefined, takenOut: Date | null): boolean {
  if (agreed === undefined) return false;
  if (row.state === 'left' || row.state === 'stopped') return true;
  if (row.state === 'away' && row.code === 'agreed_since') return true;
  return takenOut === null
    ? row.state === 'away' && agreedSince(agreed, row.checked_at)
    : agreedSince(agreed, takenOut);
}

/** Somebody archived there: they left first if they unsubscribed after Fairfold last saw them subscribed. */
function archived(row: PersonRow, found: Found, agreed: Date | undefined): Outcome {
  const { leftAt } = found;
  const seen = (row.sent_at?.getTime() ?? 0) - CLOCKS_MS;
  if (leftAt !== null && leftAt.getTime() > seen) {
    return { set: { share_ids: [] }, left: { at: leftAt, changedAt: found.changedAt } };
  }
  // Fairfold archived the address when it was changed here, and it has been changed back.
  const ours = row.state === 'replaced' || row.code === 'archived_here';
  const code = ours
    ? 'archived_here'
    : agreedAfter(row, agreed, found.changedAt)
      ? 'agreed_since'
      : 'archived';
  return { set: { state: 'away', code, share_ids: [] } };
}

/** What is recorded of somebody who is not subscribed there. Null for one who is, or may yet be. */
function notThere(row: PersonRow, found: Found | null, agreed: Date | undefined): Outcome | null {
  if (found === null) {
    const code = agreedAfter(row, agreed, null) ? 'agreed_since' : 'gone';
    return { set: { state: 'away', code, share_ids: [] } };
  }
  if (found.standing === 'unsubscribed') {
    return { set: { share_ids: [] }, left: { at: found.leftAt, changedAt: found.changedAt } };
  }
  if (found.standing === 'bounced') return { set: { state: 'bounced', code: null, share_ids: [] } };
  if (found.standing === 'archived') return archived(row, found, agreed);
  return null;
}

/** What is known here of whether they want to be written to. */
interface Asked {
  readonly agreed: Date | undefined;
  /** They were taken out there, and may have unsubscribed first (held.ts). */
  readonly held: boolean;
}

async function dealWith(
  audience: AudienceClient,
  row: PersonRow & { readonly external_id: string },
  todo: Todo,
  person: PersonDetails | undefined,
  asked: Asked,
  tagOf: (shareId: string) => string | undefined,
  now: Date,
): Promise<Outcome> {
  const { external_id: externalId } = row;
  const before = row.state === 'sent';
  if (todo === 'erase') {
    await audience.erase(externalId);
    return { set: { state: 'erased', code: null, share_ids: [], external_id: null } };
  }
  const found = await audience.find(externalId, before);
  if (todo === 'replace') {
    if (found?.standing === 'subscribed') await audience.archive(externalId);
    return found?.standing === 'unsubscribed'
      ? { set: { share_ids: [] }, left: { at: found.leftAt, changedAt: found.changedAt } }
      : { set: { state: 'replaced', code: null, share_ids: [] } };
  }
  if (todo === 'look') return notThere(row, found, asked.agreed) ?? { set: {} };
  if (todo === 'stop') {
    if (found?.standing === 'subscribed' || found?.standing === 'unconfirmed') {
      await audience.unsubscribe(externalId);
    } else if (found?.standing !== 'unsubscribed') {
      // An archived contact can be brought back there, so they are looked at again each day.
      if (row.state !== 'sent') return { set: {} };
      return found?.standing === 'bounced'
        ? { set: { state: 'bounced', code: null, share_ids: [] } }
        : {
            set: { state: 'away', code: found === null ? 'gone' : 'archived', share_ids: [] },
          };
    }
    return { set: { state: 'stopped', code: null, share_ids: [] } };
  }
  if (person === undefined) return { set: {} };
  const standing = await place(audience, row, person, found, asked, tagOf);
  return standing === null
    ? {
        set: { state: 'sent', code: null, share_ids: [...row.wanted_ids], sent_at: now },
      }
    : standing;
}

/** Sends one person, or says why they are not there. Null once they are. */
async function place(
  audience: AudienceClient,
  row: PersonRow & { readonly external_id: string },
  person: PersonDetails,
  found: Found | null,
  { agreed, held }: Asked,
  tagOf: (shareId: string) => string | undefined,
): Promise<Outcome | null> {
  const { external_id: externalId } = row;
  const elsewhere = notThere(row, found, agreed);
  // Only somebody never sent before is added. One Fairfold sent, or saw there,
  // and who is not there now was deleted there.
  if (found === null && (row.state === 'waiting' || row.state === 'refused')) {
    // Under another address, or by a link before this one, they may have left.
    if (held) return { set: { state: 'refused', code: 'may_have_left', share_ids: [] } };
    if (!(await audience.add(externalId, person))) {
      return { set: { state: 'refused', code: 'not_subscribed', share_ids: [] } };
    }
  } else if (elsewhere !== null) {
    return elsewhere;
  } else if (found?.standing === 'unconfirmed') {
    return { set: { state: 'refused', code: 'unconfirmed', share_ids: [] } };
  } else if (
    (person.firstName !== null && person.firstName !== found?.firstName) ||
    (person.lastName !== null && person.lastName !== found?.lastName)
  ) {
    await audience.rename(externalId, person);
  }
  const has = new Set((found?.tags ?? []).map((tag) => tag.toLowerCase()));
  const tags = (ids: readonly string[]) => ids.flatMap((id) => tagOf(id) ?? []);
  const wanted = tags(row.wanted_ids);
  const on = wanted.filter((tag) => !has.has(tag.toLowerCase()));
  // Only a tag Fairfold gave is taken off, and never one another share still gives.
  const off = tags(row.share_ids.filter((id) => !row.wanted_ids.includes(id))).filter(
    (tag) => !wanted.some((other) => other.toLowerCase() === tag.toLowerCase()),
  );
  if (on.length > 0 || off.length > 0) await audience.tag(externalId, { on, off });
  return null;
}

/** What is recorded when the service would not do something about one person. */
function refusal(row: PersonRow, todo: Todo, code: string | null): Outcome['set'] {
  // Both are still to be done, so the next plan asks for them again.
  if (todo === 'erase') return { state: 'erased', code: 'not_deleted' };
  if (todo === 'stop' || todo === 'replace') return { code: 'not_stopped' };
  if (todo === 'look') return {};
  return row.state === 'sent' ? { code } : { state: 'refused', code };
}

/** Deals with one batch of people. */
async function dealWithBatch(
  tx: Tx,
  deps: ServiceDeps,
  link: Link & { readonly purpose: string },
  audience: AudienceClient,
  idOf: (email: string) => string,
): Promise<void> {
  const db = engageDb(tx);
  const rows: readonly PersonRow[] = await db
    .selectFrom(PERSON)
    .select(personColumns)
    .where('link_id', '=', link.id)
    .where('todo', 'is not', null)
    // Somebody the service failed on just now does not hold up the rest.
    .orderBy((eb) =>
      eb.and([
        eb('checked_at', 'is not', null),
        eb('checked_at', '>', new Date(deps.now().getTime() - LATELY_MS)),
      ]),
    )
    .orderBy((eb) => eb('todo', '=', 'send'))
    .orderBy('id')
    .limit(PEOPLE_BATCH)
    .forUpdate()
    .execute();
  const personIds = [...new Set(rows.map((row) => row.person_id))];
  const [allowed, details, agreed, held, shares] = [
    await deps.mayContactEach(tx, {
      personIds,
      channel: 'email',
      message: { kind: 'marketing', purpose: link.purpose },
    }),
    await deps.details(tx, personIds),
    await deps.agreedAt(tx, personIds, link.purpose),
    await heldBack(tx, deps.agreedAt, personIds, link.purpose),
    await readShares(tx, link.id),
  ];
  const tags = new Map(shares.map(({ id, tag }) => [id, tag]));
  const outcomes = new Map<string, Outcome>();
  // What was got through before the failure is kept.
  let failure: unknown;
  const failed: string[] = [];
  let halted = false;
  const queue = [...rows];
  const until = Date.now() + LONGEST_MS;
  const next = () => (!halted && Date.now() < until ? queue.shift() : undefined);
  const one = async () => {
    for (let row = next(); row !== undefined; row = next()) {
      const { external_id: externalId } = row;
      if (externalId === null) continue;
      const may = allowed.get(row.person_id)?.allowed === true;
      const person = details.get(row.person_id);
      // Asked again now, because consent may have changed since this was planned.
      let todo = row.todo as Todo;
      if ((todo === 'send' || todo === 'look') && !may) {
        if (row.state !== 'sent') {
          outcomes.set(row.id, { set: {} });
          continue;
        }
        todo = 'stop';
      }
      const theirs = person !== undefined && idOf(person.email) === externalId;
      if (
        (todo === 'send' && !theirs) ||
        (todo === 'stop' && may) ||
        (todo === 'replace' && theirs)
      ) {
        // It is no longer what is to be done, so the next plan says what is.
        outcomes.set(row.id, { set: {} });
        continue;
      }
      try {
        outcomes.set(
          row.id,
          await dealWith(
            audience,
            { ...row, external_id: externalId },
            todo,
            person,
            { agreed: agreed.get(row.person_id), held: held.has(row.person_id) },
            (id) => tags.get(id),
            deps.now(),
          ),
        );
      } catch (error) {
        if (error instanceof ServiceFailure && error.then === 'refused') {
          outcomes.set(row.id, { set: refusal(row, todo, error.code) });
        } else {
          failure ??= error;
          failed.push(row.id);
          // A service that said how long to wait, or refused the link itself, is asked nothing more.
          const theirs = error instanceof ServiceFailure && error.then === 'later';
          halted = !theirs || error.waitSeconds > 0 || failed.length >= MOST_FAILURES;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, one));
  // The last look is about to move, so whoever agreed after it is marked while that can be told.
  const again = rows.filter(
    (row) =>
      failed.includes(row.id) &&
      agreed.has(row.person_id) &&
      isHeld(row, undefined) &&
      !isHeld(row, agreed.get(row.person_id)),
  );
  if (again.length > 0) {
    await db
      .updateTable(PERSON)
      .set({ code: 'agreed_since' })
      .where(
        'id',
        'in',
        again.map(({ id }) => id),
      )
      .execute();
  }
  if (failed.length > 0) {
    await db
      .updateTable(PERSON)
      .set({ checked_at: deps.now() })
      .where('id', 'in', failed)
      .execute();
  }

  for (const row of rows) {
    const outcome = outcomes.get(row.id);
    if (outcome === undefined) continue;
    const left =
      outcome.left === undefined ? {} : await recordLeft(tx, deps, link.purpose, row, outcome.left);
    await db
      .updateTable(PERSON)
      .set({ ...outcome.set, ...left, todo: null, checked_at: deps.now() })
      .where('id', '=', row.id)
      .execute();
  }
  if (failure !== undefined) throw failure as Error;
}

/** Waits longer each time: half a minute, a minute, two, four, eight. */
const waitFor = (tries: number, asked: number) => Math.max(30 * 2 ** tries, asked);

/**
 * Does one piece of work, and answers what is to be done next. `missing`
 * where there is no such link in this tenant.
 */
export async function workOnService(
  tx: Tx,
  deps: ServiceDeps,
  work: ServiceWork,
): Promise<ServiceNext | 'missing'> {
  // One run at a time for each link, so two never deal with the same people.
  const { free } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('pg_try_advisory_xact_lock', [
          eb.fn<string>('hashtextextended', [eb.val(work.linkId), eb.lit(0)]),
        ])
        .as('free'),
    )
    .executeTakeFirstOrThrow();
  if (!free) {
    return work.task === 'people' ? [] : [{ work, waitSeconds: 15 }];
  }
  const link = await readRow(tx, work.linkId);
  if (link === undefined) return 'missing';
  if (link.status === 'ended') return [];
  const ending = link.status === 'ending';
  try {
    if (link.status === 'stopped' && work.task !== 'refresh') return [];
    const client = openLink(deps, link);
    if (work.task === 'refresh' && !ending) return await refresh(tx, link, client);
    const { audience_id: audienceId, purpose } = link;
    if (audienceId === null || purpose === null) {
      if (ending) await finish(tx, deps, link, null);
      return [];
    }
    const audience = client.audience(audienceId);
    if (work.task === 'people') {
      const idOf = (email: string) => client.idOf(email);
      await settleOwed(tx, deps, { ...link, purpose }, audience, idOf);
      await dealWithBatch(tx, deps, { ...link, purpose }, audience, idOf);
    } else {
      const reading = await collect(tx, deps, { ...link, purpose }, audience, work.reading);
      if (reading !== null) {
        return [{ work: { linkId: link.id, task: 'sync', tries: 0, reading }, waitSeconds: 0 }];
      }
      await planPeople(
        tx,
        deps,
        { id: link.id, purpose },
        {
          ending: ending || !(await deps.sending(tx)),
          idOf: (email) => client.idOf(email),
        },
      );
    }
    return await onwards(tx, deps, link);
  } catch (error) {
    if (!(error instanceof ServiceFailure)) throw error;
    if (error.then === 'stops') {
      const problem = error.problem ?? 'not_finished';
      if (ending) await finish(tx, deps, link, problem);
      else await stop(tx, deps, link, problem);
      return [];
    }
    if (work.tries < MOST_TRIES) {
      return [
        {
          work: { ...work, tries: work.tries + 1 },
          waitSeconds: waitFor(work.tries, error.waitSeconds),
        },
      ];
    }
    // The next hourly run takes over, but nobody waits for ever to end a link.
    if (ending) await finish(tx, deps, link, 'not_finished');
    // One that was never read may have a key for a data centre there is not.
    else if (link.status === 'new') await stop(tx, deps, link, 'not_reached');
    return [];
  }
}
