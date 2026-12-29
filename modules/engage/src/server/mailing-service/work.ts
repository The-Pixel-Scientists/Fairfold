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
//   - An erasure or an ended consent goes before anybody new.

import type { MailingServiceKey, ServiceProblem } from '../../contracts/index.ts';
import type { Audiences, EngageDependencies, Tx } from '../context.ts';
import { engageDb } from '../context.ts';
import {
  ServiceFailure,
  type AudienceClient,
  type Found,
  type OpenService,
  type ServiceClient,
} from './client.ts';
import { personColumns, planPeople, type PersonRow } from './plan.ts';
import { LINK, PERSON, readShares } from './rows.ts';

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

export interface ServiceWork {
  readonly linkId: string;
  readonly task: 'refresh' | 'sync' | 'people';
  readonly tries: number;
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
  /** Records that they unsubscribed: consent withdrawn, and the address kept from any other send. */
  readonly unsubscribed: (
    tx: Tx,
    person: { readonly personId: string; readonly address: string; readonly purpose: string },
  ) => Promise<void>;
  /**
   * Whether Communications is switched on. While it is off nobody new is
   * sent, and who left, whose consent ended and who was erased still count.
   */
  readonly sending: (tx: Tx) => Promise<boolean>;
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
  if (deps.unseal === undefined) throw ServiceFailure.stops('no_key');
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

/** Ends the link: the key goes, and so does every id made from an address. */
async function finish(tx: Tx, link: Link, problem: ServiceProblem | null): Promise<void> {
  const db = engageDb(tx);
  // Somebody erased here whom the service still has is said, so a person can delete them there.
  await db
    .updateTable(PERSON)
    .set({ state: 'erased', code: 'not_deleted', external_id: null, wanted_ids: [], todo: null })
    .where('link_id', '=', link.id)
    .where('todo', '=', 'erase')
    .execute();
  await db
    .updateTable(PERSON)
    .set({ external_id: null, wanted_ids: [], todo: null })
    .where('link_id', '=', link.id)
    .where('external_id', 'is not', null)
    .execute();
  await db
    .updateTable(LINK)
    .set({ status: 'ended', problem, sealed_secret: null, key_version: null })
    .where('id', '=', link.id)
    .execute();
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

/** Somebody unsubscribed there. Their consent here ends too, unless they have agreed again since. */
async function recordLeft(
  tx: Tx,
  deps: ServiceDeps,
  purpose: string,
  row: PersonRow,
  leftAt: Date | null,
): Promise<{ state: 'left'; code: string | null }> {
  const agreed = (await deps.agreedAt(tx, [row.person_id], purpose)).get(row.person_id);
  // Fairfold unsubscribed them itself when their consent ended, so agreeing now is agreeing again.
  if (row.state === 'stopped' || agreedSince(agreed, leftAt)) {
    return { state: 'left', code: 'agreed_since' };
  }
  const address = (await deps.details(tx, [row.person_id])).get(row.person_id)?.email;
  if (address !== undefined) {
    await deps.unsubscribed(tx, { personId: row.person_id, address, purpose });
  }
  return { state: 'left', code: row.state === 'waiting' ? 'left_before' : null };
}

/** Brings back who left since the last time. */
async function collect(
  tx: Tx,
  deps: ServiceDeps,
  link: Link & { readonly purpose: string },
  audience: AudienceClient,
): Promise<void> {
  const db = engageDb(tx);
  const from = link.read_to ?? deps.now();
  const { changes, to } = await audience.changedSince(new Date(from.getTime() - OVERLAP_MS));
  const last = new Map(changes.map((change) => [change.externalId, change]));
  const ids = [...last.keys()];
  for (let start = 0; start < ids.length; start += 1000) {
    const rows: readonly PersonRow[] = await db
      .selectFrom(PERSON)
      .select(personColumns)
      .where('link_id', '=', link.id)
      .where('external_id', 'in', ids.slice(start, start + 1000))
      .where('state', '=', 'sent')
      .where((eb) => eb.or([eb('todo', 'is', null), eb('todo', '<>', 'erase')]))
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const row of rows) {
      const change = last.get(row.external_id ?? '');
      if (change === undefined) continue;
      await db
        .updateTable(PERSON)
        .set({
          ...(change.standing === 'unsubscribed'
            ? await recordLeft(tx, deps, link.purpose, row, change.at)
            : change.standing === 'bounced'
              ? { state: 'bounced', code: null }
              : { state: 'away', code: 'archived' }),
          todo: null,
          checked_at: deps.now(),
        })
        .where('id', '=', row.id)
        .execute();
    }
  }
  await db.updateTable(LINK).set({ read_to: to }).where('id', '=', link.id).execute();
}

const anyoneLeft = async (tx: Tx, linkId: string): Promise<boolean> =>
  (await engageDb(tx)
    .selectFrom(PERSON)
    .select('id')
    .where('link_id', '=', linkId)
    .where('todo', 'is not', null)
    .limit(1)
    .executeTakeFirst()) !== undefined;

/** Asks for the next batch, or says that everyone has been dealt with. */
async function onwards(tx: Tx, deps: ServiceDeps, link: Link): Promise<ServiceNext> {
  if (await anyoneLeft(tx, link.id)) {
    return [{ work: { linkId: link.id, task: 'people', tries: 0 }, waitSeconds: 0 }];
  }
  if (link.status === 'ending') await finish(tx, link, null);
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
  readonly left?: { readonly at: Date | null };
}

async function dealWith(
  audience: AudienceClient,
  row: PersonRow & { readonly external_id: string },
  todo: 'send' | 'stop' | 'replace' | 'erase',
  person: PersonDetails | undefined,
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
      ? { set: { share_ids: [] }, left: { at: found.leftAt } }
      : { set: { state: 'replaced', code: null, share_ids: [] } };
  }
  if (todo === 'stop') {
    if (found?.standing === 'subscribed' || found?.standing === 'unconfirmed') {
      await audience.unsubscribe(externalId);
    }
    return { set: { state: 'stopped', code: null, share_ids: [] } };
  }
  if (person === undefined) return { set: {} };
  const standing = await place(audience, row, person, found, tagOf);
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
  tagOf: (shareId: string) => string | undefined,
): Promise<Outcome | null> {
  const { external_id: externalId } = row;
  if (found === null) {
    // Somebody Fairfold sent, or saw there, and who is not there now was deleted there.
    if (row.state !== 'waiting' && row.state !== 'refused') {
      return { set: { state: 'away', code: 'gone', share_ids: [] } };
    }
    await audience.add(externalId, person);
  } else if (found.standing === 'unsubscribed') {
    return { set: { share_ids: [] }, left: { at: found.leftAt } };
  } else if (found.standing === 'bounced') {
    return { set: { state: 'bounced', code: null, share_ids: [] } };
  } else if (found.standing === 'archived') {
    return { set: { state: 'away', code: 'archived', share_ids: [] } };
  } else if (found.standing === 'unconfirmed') {
    return { set: { state: 'refused', code: 'unconfirmed', share_ids: [] } };
  } else if (
    (person.firstName !== null && person.firstName !== found.firstName) ||
    (person.lastName !== null && person.lastName !== found.lastName)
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
    .orderBy((eb) => eb('todo', '=', 'send'))
    .orderBy('id')
    .limit(PEOPLE_BATCH)
    .forUpdate()
    .execute();
  const personIds = [...new Set(rows.map((row) => row.person_id))];
  const [allowed, details, shares] = [
    await deps.mayContactEach(tx, {
      personIds,
      channel: 'email',
      message: { kind: 'marketing', purpose: link.purpose },
    }),
    await deps.details(tx, personIds),
    await readShares(tx, link.id),
  ];
  const tags = new Map(shares.map(({ id, tag }) => [id, tag]));
  const outcomes = new Map<string, Outcome>();
  // What was got through before the failure is kept.
  let failure: unknown;
  const queue = [...rows];
  const until = Date.now() + LONGEST_MS;
  const next = () => (failure === undefined && Date.now() < until ? queue.shift() : undefined);
  const one = async () => {
    for (let row = next(); row !== undefined; row = next()) {
      const { external_id: externalId } = row;
      if (externalId === null) continue;
      const may = allowed.get(row.person_id)?.allowed === true;
      const person = details.get(row.person_id);
      // Asked again now, because consent may have changed since this was planned.
      let todo = row.todo as 'send' | 'stop' | 'replace' | 'erase';
      if (todo === 'send' && !may) {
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
            (id) => tags.get(id),
            deps.now(),
          ),
        );
      } catch (error) {
        if (error instanceof ServiceFailure && error.then === 'refused') {
          outcomes.set(row.id, {
            set:
              row.state === 'sent' ? { code: error.code } : { state: 'refused', code: error.code },
          });
        } else failure ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, one));

  for (const row of rows) {
    const outcome = outcomes.get(row.id);
    if (outcome === undefined) continue;
    const left =
      outcome.left === undefined
        ? {}
        : await recordLeft(tx, deps, link.purpose, row, outcome.left.at);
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
      if (ending) await finish(tx, link, null);
      return [];
    }
    const audience = client.audience(audienceId);
    if (work.task === 'people') {
      await dealWithBatch(tx, deps, { ...link, purpose }, audience, (email) => client.idOf(email));
    } else {
      await collect(tx, deps, { ...link, purpose }, audience);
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
      if (ending) await finish(tx, link, error.problem ?? 'not_finished');
      else {
        await engageDb(tx)
          .updateTable(LINK)
          .set({ status: 'stopped', problem: error.problem ?? 'not_finished' })
          .where('id', '=', link.id)
          .execute();
      }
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
    if (ending) await finish(tx, link, 'not_finished');
    return [];
  }
}
