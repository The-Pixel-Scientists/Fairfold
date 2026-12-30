// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What goes to the accounts package, and what went (ADR 0073). A member
// chooses each record that is sent. What it holds is fixed as it is chosen,
// coded as the link is set up then, and the worker sends that and no more.
// A record left out keeps the reason. One that was refused can be tried
// again, coded as the link is set up now.

import { currencyOf, holdsWords } from '@pixel-scientists/domain/platform';
import {
  ACCOUNTS_PAGE_SIZE,
  accountsHolds,
  accountsPackages,
  financeRefusals,
  recordBankReference,
  type AccountsDifference,
  type AccountsOverview,
  type AccountsPick,
  type AccountsRecordDetail,
  type AccountsRecordFilter,
  type AccountsRecordList,
  type LeaveOutInput,
  type ReadyFilter,
  type ReadyList,
  type RecordShow,
  type SendAnswer,
  type SendInput,
} from '../../contracts/index.ts';
import {
  financeDb,
  pageOf,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
} from '../context.ts';
import { accountsRecordAction } from '../audit.ts';
import { readableLines, sourceKey } from './coding.ts';
import type { linkHandlers } from './link.ts';
import { packageLink } from './packages.ts';
import {
  keptSums,
  readState,
  toReady,
  toRecord,
  type AccountsState,
  type IncomeSums,
  type KeptRecord,
  type ReadyEntry,
} from './state.ts';

const RECORD = 'finance.accounts_record';

/** What a member puts right in the accounts, and can say so. The rest is settled here. */
const PUT_RIGHT: readonly AccountsDifference[] = [
  'gone_here',
  'written_off_here',
  'back_here',
  'changed_here',
];

type RecordArgs = Args<{ params: { recordId: string } }>;

/** A number the package can tell the record by: ten characters of a random id. */
const numberFrom = (id: string): string =>
  `FF-${BigInt(`0x${id.replaceAll('-', '')}`)
    .toString(36)
    .toUpperCase()
    .slice(-10)
    .padStart(10, '0')}`;

export function recordHandlers(
  deps: FinanceDependencies,
  { linked, overview }: Pick<ReturnType<typeof linkHandlers>, 'linked' | 'overview'>,
) {
  const refuse = (reason: keyof typeof financeRefusals) =>
    deps.refuse(409, financeRefusals[reason]);

  const namesOf = (tx: Tx, ids: readonly (string | null)[]) =>
    deps.payeeNames(tx, [...new Set(ids.filter((id) => id !== null))]);

  const matches = (words: string, ...texts: (string | null)[]): boolean =>
    holdsWords(words, ...texts);

  async function listAccountsReady({
    tx,
    input: { query },
  }: Args<{ query: ReadyFilter }>): Promise<ReadyList> {
    const state = await readState(deps, tx, await linked(tx));
    const names = await namesOf(
      tx,
      state.ready.map(({ entry }) => entry.partyId),
    );
    const words = query.q;
    const found = state.ready
      .filter(
        ({ coded }) => query.show === 'all' || (query.show === 'held') === coded.holds.length > 0,
      )
      .filter(({ entry }) => query.kind === undefined || entry.kind === query.kind)
      .filter(({ entry }) =>
        matches(words, entry.detail, entry.payerName, names.get(entry.partyId ?? '') ?? null),
      );
    const { rows, page } = pageOf(found, query.page, ACCOUNTS_PAGE_SIZE);
    return {
      records: rows.map((one) => toReady(one, names, state.items)),
      total: found.length,
      page,
      pageSize: ACCOUNTS_PAGE_SIZE,
    };
  }

  /** The records chosen that are still ready, in the order they happened. */
  const chosen = (state: AccountsState, picks: readonly AccountsPick[]): ReadyEntry[] => {
    const keys = new Set(picks.map(sourceKey));
    return state.ready.filter(({ entry }) => keys.has(sourceKey(entry)));
  };

  /** Keeps the records, left out for a `reason` or in a file, and answers with how many no one kept first. */
  async function keep(
    tx: Tx,
    context: FinanceContext,
    linkId: string,
    entries: readonly ReadyEntry[],
    { reason = null, fileId = null }: { reason?: string | null; fileId?: string | null } = {},
  ): Promise<number> {
    let kept = 0;
    // Someone erased since they were paid has no name left, and the record names nobody.
    const named = await namesOf(
      tx,
      entries.map(({ entry }) => entry.partyId),
    );
    for (const { entry, coded } of entries) {
      const partyId = entry.partyId !== null && named.has(entry.partyId) ? entry.partyId : null;
      const row = await financeDb(tx)
        .insertInto(RECORD)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          link_id: linkId,
          kind: entry.kind,
          source_id: entry.sourceId,
          turn: entry.turn,
          party_id: partyId,
          payer_name: entry.payerName,
          number: numberFrom(deps.newId()),
          dated: entry.dated,
          due_on: entry.dueOn,
          amount_minor: entry.amountMinor,
          currency: entry.currency,
          down: entry.down,
          detail: entry.detail,
          path: entry.path,
          lines: JSON.stringify(reason === null ? coded.lines : []),
          settles_id: reason === null ? settledBy(entry) : null,
          status: reason === null ? 'waiting' : 'left_out',
          reason: reason ?? '',
          file_id: fileId,
          created_by: context.membership.id,
        }))
        .onConflict((conflict) =>
          conflict.columns(['tenant_id', 'link_id', 'kind', 'source_id', 'turn']).doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      if (row === undefined) continue;
      kept += 1;
      await context.audit.record({
        action: accountsRecordAction(
          reason === null ? 'finance.accounts_record.queued' : 'finance.accounts_record.left_out',
          partyId,
        ),
        entityId: row.id,
        changes: {
          [`${RECORD}.status`]: { after: reason === null ? 'waiting' : 'left_out' },
          [`${RECORD}.kind`]: { after: entry.kind },
          [`${RECORD}.source_id`]: { after: entry.sourceId },
          [`${RECORD}.amount_minor`]: { after: entry.amountMinor },
          ...(reason === null ? {} : { [`${RECORD}.reason`]: {} }),
        },
      });
    }
    return kept;
  }

  const sendSoon = (tx: Tx, context: FinanceContext, linkId: string) =>
    deps.accounts.queue(tx, context, { linkId, task: 'send', tries: 0 });

  async function sendAccountsRecords({
    tx,
    context,
    input: { body },
  }: Args<{ body: SendInput }>): Promise<SendAnswer> {
    const link = await linked(tx, true);
    if (accountsPackages[link.package].file) throw refuse('accountsIsFile');
    if (link.status === 'stopped') throw refuse('accountsStopped');
    if (link.refreshedAt === null) throw refuse('accountsNotRefreshed');
    const state = await readState(deps, tx, link);
    const going = chosen(state, body.records).filter(({ coded }) => coded.holds.length === 0);
    const queued = await keep(tx, context, link.id, going);
    if (queued > 0) await sendSoon(tx, context, link.id);
    return { queued, skipped: body.records.length - queued };
  }

  async function leaveOutAccountsRecords({
    tx,
    context,
    input: { body },
  }: Args<{ body: LeaveOutInput }>): Promise<SendAnswer> {
    const link = await linked(tx, true);
    const state = await readState(deps, tx, link);
    const { reason } = body;
    const queued = await keep(tx, context, link.id, chosen(state, body.records), { reason });
    return { queued, skipped: body.records.length - queued };
  }

  async function listAccountsRecords({
    tx,
    input: { query },
  }: Args<{ query: AccountsRecordFilter }>): Promise<AccountsRecordList> {
    const state = await readState(deps, tx, await linked(tx));
    const names = await namesOf(
      tx,
      state.records.map((record) => record.partyId),
    );
    const words = query.q;
    const show: Readonly<Record<RecordShow, (record: KeptRecord) => boolean>> = {
      all: () => true,
      waiting: (record) => record.status === 'waiting',
      failed: (record) => record.status === 'failed',
      sent: (record) => record.status === 'sent',
      left_out: (record) => record.status === 'left_out',
      differs: (record) => state.differenceOf(record) !== null,
    };
    const found = state.records
      .filter(show[query.show])
      .filter((record) => query.kind === undefined || record.kind === query.kind)
      .filter((record) => query.file === undefined || record.fileId === query.file)
      .filter((record) =>
        matches(
          words,
          record.number,
          recordBankReference(record),
          record.detail,
          record.payerName,
          record.partyId === null ? null : (names.get(record.partyId) ?? null),
        ),
      );
    const { rows, page } = pageOf(found, query.page, ACCOUNTS_PAGE_SIZE);
    return {
      records: rows.map((record) => toRecord(record, names, state)),
      total: found.length,
      page,
      pageSize: ACCOUNTS_PAGE_SIZE,
    };
  }

  /** The open link, once the record is known to be the organisation's own, so another's is never found. */
  async function linkedFor(tx: Tx, recordId: string, lock = false) {
    const kept = await financeDb(tx)
      .selectFrom(RECORD)
      .select('id')
      .where('id', '=', recordId)
      .executeTakeFirst();
    if (kept === undefined) throw deps.notFound();
    return linked(tx, lock);
  }

  const recordIn = (state: AccountsState, recordId: string): KeptRecord => {
    const record = state.records.find(({ id }) => id === recordId);
    if (record === undefined) throw deps.notFound();
    return record;
  };

  /** What changed in some income after it was sent, with each fund by its name. */
  function readableChange(
    state: AccountsState,
    record: KeptRecord,
  ): AccountsRecordDetail['change'] {
    const change = state.changeIn(record);
    if (change === null) return null;
    const names = new Map(state.funds.map(({ id, name }) => [id, name]));
    const readable = ({ currency, on, funds }: IncomeSums) => ({
      dated: on,
      currency: currencyOf(currency),
      funds: [...funds].map(([id, amountMinor]) => ({
        id: id === '' ? null : id,
        name: names.get(id) ?? null,
        amountMinor,
      })),
    });
    return { was: readable(change.was), now: readable(change.now) };
  }

  async function detail(tx: Tx, recordId: string): Promise<AccountsRecordDetail> {
    const link = await linkedFor(tx, recordId);
    const state = await readState(deps, tx, link);
    const record = recordIn(state, recordId);
    const names = await namesOf(tx, [record.partyId]);
    const members = await deps.memberNames(tx, [record.createdBy]);
    const settles = state.records.find(({ id }) => id === record.settlesId);
    return {
      ...toRecord(record, names, state),
      package: link.package,
      lines: readableLines(record.lines, state.items),
      change: readableChange(state, record),
      attempts: record.attempts,
      sentBy: members.get(record.createdBy) ?? null,
      link:
        record.externalId === null
          ? null
          : packageLink(link, record.kind, record.externalId, record.settlesId !== null),
      settles: settles === undefined ? null : { id: settles.id, number: settles.number },
      settledBy: state.records
        .filter(({ settlesId }) => settlesId === record.id)
        .map(({ id, number, dated }) => ({ id, number, dated })),
    };
  }

  const getAccountsRecord = ({ tx, input }: RecordArgs) => detail(tx, input.params.recordId);

  async function retryAccountsRecord({
    tx,
    context,
    input: {
      params: { recordId },
    },
  }: RecordArgs): Promise<AccountsRecordDetail> {
    const link = await linkedFor(tx, recordId, true);
    if (link.status === 'stopped') throw refuse('accountsStopped');
    const state = await readState(deps, tx, link, recordId);
    const record = recordIn(state, recordId);
    if (record.status !== 'failed') throw refuse('accountsNotFailed');
    // An award's next turn is whatever is still to be told, so it takes the refused one's place.
    const now = state.ready.find(
      ({ entry }) => entry.kind === record.kind && entry.sourceId === record.sourceId,
    );
    const [hold] = now?.coded.holds ?? [];
    if (hold !== undefined) throw deps.refuse(409, accountsHolds[hold]);
    if (now === undefined) throw refuse('accountsGone');
    const { entry, coded } = now;
    // The award itself would go under a change to it, and then be sent again as a first.
    if (entry.turn === 1 && record.turn > 1) throw refuse('accountsAwardFirst');
    await financeDb(tx)
      .updateTable(RECORD)
      .set({
        status: 'waiting',
        problem: null,
        problem_detail: null,
        dated: entry.dated,
        due_on: entry.dueOn,
        amount_minor: entry.amountMinor,
        currency: entry.currency,
        down: entry.down,
        detail: entry.detail,
        payer_name: entry.payerName,
        lines: JSON.stringify(coded.lines),
        settles_id: settledBy(entry),
      })
      .where('id', '=', record.id)
      .execute();
    await context.audit.record({
      action: accountsRecordAction('finance.accounts_record.queued', record.partyId),
      entityId: record.id,
      changes: {
        [`${RECORD}.status`]: { before: 'failed', after: 'waiting' },
        [`${RECORD}.amount_minor`]: { before: record.amountMinor, after: entry.amountMinor },
        ...(record.currency === entry.currency
          ? {}
          : { [`${RECORD}.currency`]: { before: record.currency, after: entry.currency } }),
      },
    });
    await sendSoon(tx, context, link.id);
    return detail(tx, record.id);
  }

  async function putBackAccountsRecord({
    tx,
    context,
    input: {
      params: { recordId },
    },
  }: RecordArgs): Promise<AccountsOverview> {
    const link = await linkedFor(tx, recordId, true);
    const row = await financeDb(tx)
      .selectFrom(RECORD)
      .select(['id', 'status', 'party_id'])
      .where('link_id', '=', link.id)
      .where('id', '=', recordId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'left_out' && row.status !== 'failed') throw refuse('accountsNotLeftOut');
    // Recorded first, because the record names who the entry is about.
    await context.audit.record({
      action: accountsRecordAction('finance.accounts_record.put_back', row.party_id),
      entityId: recordId,
      changes: { [`${RECORD}.status`]: { before: row.status, after: null } },
    });
    await financeDb(tx).deleteFrom(RECORD).where('id', '=', recordId).execute();
    return overview(tx);
  }

  /**
   * A journal says nothing of how its reversal was entered, and no package
   * says what a record of its own now comes to, so a member says those were
   * put right.
   */
  async function putRightAccountsRecord({
    tx,
    context,
    input: {
      params: { recordId },
    },
  }: RecordArgs): Promise<AccountsRecordDetail> {
    const link = await linkedFor(tx, recordId, true);
    const state = await readState(deps, tx, link);
    const record = recordIn(state, recordId);
    const difference = state.differenceOf(record);
    const unread = difference === 'changed_here' || difference === 'back_here';
    // Any other record is put right in the package, and read back from there.
    if (
      difference === null ||
      !PUT_RIGHT.includes(difference) ||
      (!accountsPackages[link.package].journals && !unread)
    ) {
      throw refuse('accountsNotDifferent');
    }
    const sums = state.sumsNow(record);
    await financeDb(tx)
      .updateTable(RECORD)
      .set((eb) => ({
        put_right_at: eb.fn<Date>('now', []),
        put_right_by: context.membership.id,
        put_right_for: difference,
        put_right_to: difference === 'changed_here' && sums !== null ? keptSums(sums) : null,
      }))
      .where('id', '=', record.id)
      .execute();
    await context.audit.record({
      action: accountsRecordAction('finance.accounts_record.put_right', record.partyId),
      entityId: record.id,
      changes: { [`${RECORD}.put_right_for`]: { before: record.putRightFor, after: difference } },
    });
    return detail(tx, record.id);
  }

  return {
    keep,
    chosen,
    handlers: {
      listAccountsReady,
      sendAccountsRecords,
      leaveOutAccountsRecords,
      listAccountsRecords,
      getAccountsRecord,
      retryAccountsRecord,
      putBackAccountsRecord,
      putRightAccountsRecord,
    },
  };
}

/** The id of the record an entry settles, once that is sent. */
const settledBy = ({ settles }: ReadyEntry['entry']): string | null =>
  typeof settles === 'object' && settles !== null ? settles.recordId : null;
