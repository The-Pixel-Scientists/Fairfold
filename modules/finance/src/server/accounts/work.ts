// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's part of the link to the accounts package (ADR 0073). It
// reads the package's accounts and categories, sends the records a member
// chose, and reads back where each one stands. It never chooses a record,
// and nothing it reads back pays, cancels or closes anything here.
//
// One job works on a link at a time. A record is looked for by its number
// before it is made, so a job that stopped half way makes nothing twice. A
// package that refuses a record leaves that one refused and the rest go
// on. One that refuses the link stops it, and what was waiting waits.

import { accountsRecordAction } from '../audit.ts';
import {
  iso,
  financeDb,
  type AccountsPlace,
  type AccountsSignInParts,
  type AccountsWork,
  type Tx,
} from '../context.ts';
import {
  accountsPackages,
  isAccountsProblem,
  recordBankReference,
  type AccountsKind,
  type AccountsProblem,
  type ArriveAs,
  type FinanceAuditAction,
  type LedgerStatus,
} from '../../contracts/index.ts';
import {
  codedLinesSchema,
  keptSignInSchema,
  packageKeySchema,
  type KeptSignIn,
} from '../../contracts/accounts-kept.ts';
import {
  AccountsFailure,
  type AccountsClient,
  type ContactSide,
  type NewTokens,
  type OpenPackage,
  type OpenSignIn,
  type OutgoingRecord,
  type PackageCredentials,
} from './package.ts';

/** The records one job sends, and the most it asks about. The next job takes the rest. */
const SEND_SIZE = 25;
const CHECK_SIZE = 200;
/** How many times in a row the package may fail to answer before the link stops. */
const MAX_TRIES = 6;
const LONGEST_WAIT_SECONDS = 60 * 60;
/** A job may take a while, so a token is replaced when it has less than this left. */
const TOKEN_MINUTES = 10;
/** How many times running a token may be refused, new as it is, before a member has to sign in again. */
const MAX_RENEWALS = 2;
/** The most accounts and options written at once. */
const ITEMS_SIZE = 1000;
/** Records that have come to rest are asked about again this often, for this long. */
const REST_DAYS = 7;
const WATCH_DAYS = 400;
const RESTING: readonly LedgerStatus[] = ['paid', 'reconciled'];

export interface AccountsWorkDependencies {
  readonly open: OpenPackage;
  readonly openSignIn: OpenSignIn;
  /** Opens the sealed secret; throws where the server no longer holds its key. */
  readonly unseal:
    ((place: AccountsPlace, sealed: Buffer, keyVersion: number) => string) | undefined;
  /** Seals and opens a member's sign-in, under a key of its own. */
  readonly signIn:
    | (Pick<AccountsSignInParts, 'seal'> & {
        readonly unseal: (place: AccountsPlace, sealed: Buffer, keyVersion: number) => string;
      })
    | undefined;
  readonly names: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** Records the event with the job as its actor. */
  readonly audit: (event: {
    readonly action: FinanceAuditAction;
    readonly entityId: string;
    readonly changes: Record<string, { before?: unknown; after?: unknown }>;
  }) => Promise<void>;
  readonly now: () => Date;
}

/** More work for the same link, and how long to leave it first. */
export interface NextWork {
  readonly work: AccountsWork;
  readonly waitSeconds: number;
}

const LINK = 'finance.accounts_link';
const RECORD = 'finance.accounts_record';

/** Takes the link for this job, unless another job has it. */
async function take(tx: Tx, linkId: string): Promise<boolean> {
  const { taken } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('pg_try_advisory_xact_lock', [
          eb.fn('hashtextextended', [
            eb.cast(eb.val(`finance.accounts_link:${linkId}`), 'text'),
            eb.cast(eb.val(0), 'bigint'),
          ]),
        ])
        .as('taken'),
    )
    .executeTakeFirstOrThrow();
  return taken;
}

export async function workOnLink(
  tx: Tx,
  deps: AccountsWorkDependencies,
  work: AccountsWork,
): Promise<'missing' | readonly NextWork[]> {
  const db = financeDb(tx);
  const { linkId } = work;
  if (!(await take(tx, linkId))) return [{ work, waitSeconds: 30 }];
  const link = await db
    .selectFrom(LINK)
    .select([
      'id',
      'tenant_id',
      'package',
      'account_name',
      'sealed_secret',
      'key_version',
      'status',
      'arrive_as',
      'journal_id',
      'sign_in_as',
      'test_company',
      'company_id',
      'sealed_sign_in',
      'sign_in_key_version',
      'sign_in_until',
    ])
    .where('id', '=', linkId)
    .executeTakeFirst();
  if (link === undefined) return 'missing';
  if (link.status === 'ended' || link.status === 'stopped') return [];
  const key = packageKeySchema.parse(link.package);
  // There is nothing to ask of a package that a member imports a file into.
  if (accountsPackages[key].file) return [];
  // One that no one has signed in to waits until someone has.
  if (accountsPackages[key].signsIn && link.sealed_sign_in === null) return [];
  const place = { tenantId: link.tenant_id, linkId };

  function credentials(): PackageCredentials | null {
    if (link === undefined || link.sealed_secret === null || link.key_version === null) return null;
    if (deps.unseal === undefined) throw new AccountsFailure('no_secret', 'stops');
    try {
      const secret = deps.unseal(place, Buffer.from(link.sealed_secret), link.key_version);
      return {
        accountName: link.account_name ?? '',
        secret,
        signInAs: link.sign_in_as,
        testCompany: link.test_company,
      };
    } catch {
      throw new AccountsFailure('no_secret', 'stops');
    }
  }

  const soon = (task: AccountsWork['task'], waitSeconds = 0): NextWork => ({
    work: { linkId, task, tries: 0 },
    waitSeconds,
  });

  const { sealed_sign_in: sealedSignIn, sign_in_key_version: signInKey } = link;

  function keptSignIn(): KeptSignIn {
    if (sealedSignIn === null || signInKey === null) {
      throw new AccountsFailure('sign_in_again', 'stops');
    }
    // A server without the right key says so, and leaves the sign-in for when it has it.
    if (deps.signIn === undefined) throw new AccountsFailure('no_secret', 'stops');
    try {
      const words = deps.signIn.unseal(place, Buffer.from(sealedSignIn), signInKey);
      return keptSignInSchema.parse(JSON.parse(words));
    } catch {
      throw new AccountsFailure('no_secret', 'stops');
    }
  }

  /**
   * Swaps what is kept for new tokens where they are due. The job does that
   * and no more: the package may take back the old ones, so the new are saved
   * before anything that could fail and lose them.
   */
  async function renewed(kept: KeptSignIn): Promise<boolean> {
    const enough = new Date(deps.now().getTime() + TOKEN_MINUTES * 60_000);
    const until = link?.sign_in_until ?? null;
    if ('accessToken' in kept && until !== null && until > enough) return false;
    const known = credentials();
    if (known === null || deps.signIn === undefined)
      throw new AccountsFailure('no_secret', 'stops');
    const signIn = deps.openSignIn(key, known);
    const tokens: NewTokens =
      'code' in kept
        ? await signIn.exchange(kept.code, kept.returnTo)
        : await signIn.renew(kept.refreshToken);
    const { accessToken, refreshToken, seconds } = tokens;
    const { sealed, keyVersion } = deps.signIn.seal(
      place,
      JSON.stringify({ accessToken, refreshToken } satisfies KeptSignIn),
    );
    await db
      .updateTable(LINK)
      .set({
        sealed_sign_in: sealed,
        sign_in_key_version: keyVersion,
        // Never so soon that the next job would ask again. One refused before then says so.
        sign_in_until: new Date(
          deps.now().getTime() + Math.max(seconds, 2 * TOKEN_MINUTES * 60) * 1000,
        ),
      })
      .where('id', '=', linkId)
      // Someone may have signed in again meanwhile, and theirs is the one to keep.
      .where('sealed_sign_in', '=', sealedSignIn)
      .execute();
    return true;
  }

  try {
    let signedIn: Parameters<OpenPackage>[2];
    if (accountsPackages[key].signsIn) {
      const kept = keptSignIn();
      if (await renewed(kept)) return [{ work, waitSeconds: 0 }];
      if ('accessToken' in kept) {
        signedIn = { companyId: link.company_id ?? '', accessToken: kept.accessToken };
      }
    }
    const client = deps.open(key, credentials(), signedIn);
    if (work.task === 'refresh') {
      await refresh(tx, deps, client, linkId);
      const waiting = await db
        .selectFrom(RECORD)
        .select('id')
        .where('link_id', '=', linkId)
        .where('status', '=', 'waiting')
        .limit(1)
        .executeTakeFirst();
      return [soon('check'), ...(waiting === undefined ? [] : [soon('send')])];
    }
    if (work.task === 'send') {
      const more = await send(tx, deps, client, linkId, {
        arriveAs: link.arrive_as as ArriveAs,
        journalId: link.journal_id,
      });
      return [more ? soon('send') : soon('check', 60)];
    }
    return (await check(tx, deps, client, linkId)) ? [soon('check')] : [];
  } catch (error) {
    if (!(error instanceof AccountsFailure)) throw error;
    const tries = work.tries + 1;
    if (error.then === 'later' && (error.problem === 'busy' || tries < MAX_TRIES)) {
      const waitSeconds = Math.min(
        LONGEST_WAIT_SECONDS,
        error.problem === 'busy' ? error.waitSeconds : 60 * 2 ** work.tries,
      );
      return [{ work: { ...work, tries: error.problem === 'busy' ? 0 : tries }, waitSeconds }];
    }
    if (error.then === 'renew' && tries <= MAX_RENEWALS) {
      // The token was refused before its time, so the next job asks for another first.
      await db.updateTable(LINK).set({ sign_in_until: null }).where('id', '=', linkId).execute();
      return [{ work: { ...work, tries }, waitSeconds: 0 }];
    }
    const gone = error.problem === 'sign_in_again' ? sealedSignIn : null;
    const { numUpdatedRows } = await db
      .updateTable(LINK)
      .set({
        status: 'stopped',
        problem: error.problem,
        // What the package no longer takes is of no more use to anyone.
        ...(error.problem === 'sign_in_again'
          ? { sealed_sign_in: null, sign_in_key_version: null, sign_in_until: null }
          : {}),
      })
      .where('id', '=', linkId)
      .$if(gone !== null, (query) => query.where('sealed_sign_in', '=', gone))
      .executeTakeFirstOrThrow();
    // Someone signed in again meanwhile, and that has a job of its own.
    if (numUpdatedRows === 0n) return [];
    await deps.audit({
      action: 'finance.accounts_link.stopped',
      entityId: linkId,
      changes: {
        [`${LINK}.status`]: { before: link.status, after: 'stopped' },
        [`${LINK}.problem`]: { after: error.problem },
      },
    });
    return [];
  }
}

/** Replaces the accounts and categories kept for the link with what the package has now. */
async function refresh(
  tx: Tx,
  deps: AccountsWorkDependencies,
  client: AccountsClient,
  linkId: string,
): Promise<void> {
  const db = financeDb(tx);
  const { name, currency } = await client.organisation();
  const items = new Map(
    (await client.items()).map((item) => [`${item.kind} ${item.id}`, item] as const),
  );
  await db.deleteFrom('finance.accounts_item').where('link_id', '=', linkId).execute();
  const found = [...items.values()];
  for (let at = 0; at < found.length; at += ITEMS_SIZE) {
    await db
      .insertInto('finance.accounts_item')
      .values((eb) =>
        found.slice(at, at + ITEMS_SIZE).map((item) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          link_id: linkId,
          kind: item.kind,
          external_id: item.id,
          parent_id: item.parentId,
          name: item.name,
          class: item.class,
          code: item.code ?? null,
        })),
      )
      .execute();
  }
  await db
    .updateTable(LINK)
    .set({
      organisation_name: name === '' ? null : name,
      ...(currency === null ? {} : { organisation_currency: currency }),
      status: 'working',
      problem: null,
      refreshed_at: deps.now(),
    })
    .where('id', '=', linkId)
    .execute();
}

/** Sends the next records waiting, oldest first. Answers whether any are left. */
async function send(
  tx: Tx,
  deps: AccountsWorkDependencies,
  client: AccountsClient,
  linkId: string,
  { arriveAs, journalId }: Pick<OutgoingRecord, 'arriveAs' | 'journalId'>,
): Promise<boolean> {
  const db = financeDb(tx);
  const rows = await db
    .selectFrom(`${RECORD} as r`)
    .leftJoin(`${RECORD} as s`, 's.id', 'r.settles_id')
    .select((eb) => [
      'r.id',
      'r.kind',
      'r.source_id',
      'r.number',
      'r.party_id',
      'r.payer_name',
      eb.cast<string>('r.dated', 'text').as('dated'),
      eb.cast<string | null>('r.due_on', 'text').as('due_on'),
      'r.amount_minor',
      'r.currency',
      'r.down',
      'r.detail',
      'r.lines',
      'r.attempts',
      'r.settles_id',
      's.external_id as settles',
    ])
    .where('r.link_id', '=', linkId)
    .where('r.status', '=', 'waiting')
    .orderBy('r.dated')
    .orderBy('r.created_at')
    .orderBy('r.id')
    .limit(SEND_SIZE)
    .execute();
  if (rows.length === 0) return false;
  const names = await deps.names(tx, [
    ...new Set(rows.map((row) => row.party_id).filter((id) => id !== null)),
  ]);
  const there = await client.find(
    rows.map((row) => ({
      kind: row.kind as AccountsKind,
      number: row.number,
      dated: row.dated,
      settles: row.settles,
    })),
  );

  /** The contacts income is from, a few names shared by many records, each asked for once a job. */
  const payers = new Map<string, string>();
  const payerContact = async (name: string, side: ContactSide): Promise<string> => {
    const contact = payers.get(name) ?? (await client.contact({ id: null, name, side }));
    payers.set(name, contact);
    return contact;
  };

  for (const row of rows) {
    const kind = row.kind as AccountsKind;
    const failed = async (problem: AccountsProblem, detail: string | null) => {
      await db
        .updateTable(RECORD)
        .set({
          status: 'failed',
          problem,
          // The package's own words may name whom it is for, so none are kept once they are erased.
          ...(row.party_id === null || names.has(row.party_id) ? { problem_detail: detail } : {}),
          attempts: row.attempts + 1,
        })
        .where('id', '=', row.id)
        .execute();
      await deps.audit({
        action: accountsRecordAction('finance.accounts_record.refused', row.party_id),
        entityId: row.id,
        changes: {
          [`${RECORD}.status`]: { before: 'waiting', after: 'failed' },
          [`${RECORD}.problem`]: { after: problem },
        },
      });
    };
    try {
      const partyName =
        row.payer_name ?? (row.party_id === null ? '' : (names.get(row.party_id) ?? ''));
      const bank = recordBankReference({ kind, sourceId: row.source_id });
      const outgoing: Omit<OutgoingRecord, 'contactId'> = {
        id: row.id,
        attempt: row.attempts,
        kind,
        number: row.number,
        dated: row.dated,
        dueOn: row.due_on,
        amountMinor: Number(row.amount_minor),
        currency: row.currency,
        down: row.down,
        detail: bank === null ? row.detail : `${bank} ${row.detail}`,
        partyName,
        lines: codedLinesSchema.parse(row.lines).map((line) =>
          // The words of a line are all that some records in a package can hold.
          bank === null ? line : { ...line, about: `${bank} ${line.about || row.number}` },
        ),
        settles: row.settles,
        arriveAs,
        journalId,
      };
      const side = client.contactSide(kind, row.settles_id !== null);
      const externalId =
        there.get(row.number) ??
        (await client.create({
          ...outgoing,
          contactId:
            side === null
              ? null
              : row.payer_name !== null
                ? await payerContact(row.payer_name, side)
                : await contactFor(tx, client, linkId, { id: row.party_id, name: partyName, side }),
        }));
      await db
        .updateTable(RECORD)
        .set({
          status: 'sent',
          external_id: externalId,
          sent_at: deps.now(),
          attempts: row.attempts + 1,
        })
        .where('id', '=', row.id)
        .execute();
      await deps.audit({
        action: accountsRecordAction('finance.accounts_record.sent', row.party_id),
        entityId: row.id,
        changes: {
          [`${RECORD}.status`]: { before: 'waiting', after: 'sent' },
          [`${RECORD}.external_id`]: { after: externalId },
        },
      });
    } catch (error) {
      if (!(error instanceof AccountsFailure) || error.then !== 'refused') throw error;
      await failed(isAccountsProblem(error.problem) ? error.problem : 'other', error.detail);
    }
  }
  return rows.length === SEND_SIZE;
}

/** The package's contact for a payee, asked for once and kept. */
async function contactFor(
  tx: Tx,
  client: AccountsClient,
  linkId: string,
  party: { readonly id: string | null; readonly name: string; readonly side: ContactSide },
): Promise<string> {
  const { id, name, side } = party;
  if (id === null) throw new AccountsFailure('no_payee', 'refused');
  const db = financeDb(tx);
  const known = await db
    .selectFrom('finance.accounts_contact')
    .select('external_id')
    .where('link_id', '=', linkId)
    .where('party_id', '=', id)
    .where('side', '=', side)
    .executeTakeFirst();
  if (known !== undefined) return known.external_id;
  if (name === '') throw new AccountsFailure('no_payee', 'refused');
  const externalId = await client.contact({ id, name, side });
  await db
    .insertInto('finance.accounts_contact')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      link_id: linkId,
      party_id: id,
      side,
      external_id: externalId,
    }))
    .execute();
  return externalId;
}

const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * 86_400_000);

/** Reads where records stand, those asked about longest ago first. Answers whether any are left. */
async function check(
  tx: Tx,
  deps: AccountsWorkDependencies,
  client: AccountsClient,
  linkId: string,
): Promise<boolean> {
  const db = financeDb(tx);
  const now = deps.now();
  // Asked once a day at most, or sooner for one that has never been asked about.
  const rows = await db
    .selectFrom(RECORD)
    .select(['party_id', 'id', 'kind', 'external_id', 'settles_id', 'ledger_status'])
    .where('link_id', '=', linkId)
    .where('status', '=', 'sent')
    .where((eb) =>
      eb(eb.cast<string>('dated', 'text'), '>=', iso(daysBefore(now, WATCH_DAYS)).slice(0, 10)),
    )
    .where((eb) =>
      eb.or([
        eb('checked_at', 'is', null),
        eb('checked_at', '<', daysBefore(now, REST_DAYS)),
        eb.and([
          eb('checked_at', '<', new Date(now.getTime() - 60_000)),
          eb('ledger_status', 'not in', [...RESTING, 'voided', 'missing']),
        ]),
      ]),
    )
    .orderBy('checked_at', (order) => order.asc().nullsFirst())
    .orderBy('id')
    .limit(CHECK_SIZE)
    .execute();
  const held = rows.flatMap((row) =>
    row.external_id === null ? [] : [{ ...row, externalId: row.external_id }],
  );
  if (held.length > 0) {
    const standings = await client.check(
      held.map((row) => ({
        kind: row.kind as AccountsKind,
        externalId: row.externalId,
        settles: row.settles_id !== null,
      })),
    );
    for (const row of held) {
      const standing = standings.get(row.externalId);
      if (standing === undefined) continue;
      await db
        .updateTable(RECORD)
        .set({
          ledger_status: standing.status,
          ledger_paid_on: standing.paidOn,
          checked_at: now,
        })
        .where('id', '=', row.id)
        .execute();
      if (standing.status === row.ledger_status) continue;
      await deps.audit({
        action: accountsRecordAction('finance.accounts_record.status_read', row.party_id),
        entityId: row.id,
        changes: {
          [`${RECORD}.ledger_status`]: { before: row.ledger_status, after: standing.status },
        },
      });
    }
  }
  await db.updateTable(LINK).set({ checked_at: now }).where('id', '=', linkId).execute();
  return rows.length === CHECK_SIZE;
}

/** The tenant's link to read back from today: the open one, unless it has stopped or there is nothing to ask. */
export async function linkToCheck(tx: Tx): Promise<string | undefined> {
  const row = await financeDb(tx)
    .selectFrom(LINK)
    .select('id')
    .where('status', '=', 'working')
    .where('package', '!=', 'file')
    .executeTakeFirst();
  return row?.id;
}
