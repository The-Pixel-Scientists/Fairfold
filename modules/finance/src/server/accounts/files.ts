// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The file a member imports into any accounts package (ADR 0088). Making
// one fixes what is in it, as sending does: a file always holds the same
// records, coded as they were, however often it is downloaded. Only its
// layout is the one set now, so a file the package would not read can be
// laid out again. Nobody tells Fairfold that a file went in but a member.
//
// Each download holds payees' names, so each is audited.

import {
  accountsKinds,
  accountsPackages,
  FILE_LINES_SHOWN,
  fileRows,
  FILES_PAGE_SIZE,
  fileText,
  financeRefusals,
  MAX_FILE_RECORDS,
  recordBankReference,
  type AccountsFile,
  type AccountsFileDetail,
  type AccountsFileInput,
  type AccountsFileList,
  type AccountsFileQuery,
  type AccountsFileStatus,
  type AccountsFileText,
  type AccountsKind,
  type FileLayout,
  type Journal,
} from '../../contracts/index.ts';
import { currencyOf } from '@pixel-scientists/domain/platform';

import { accountsRecordAction } from '../audit.ts';
import {
  financeDb,
  iso,
  isoOrNull,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
} from '../context.ts';
import type { linkHandlers } from './link.ts';
import type { recordHandlers } from './records.ts';
import { readRecords, readState, type KeptRecord } from './state.ts';

const FILE = 'finance.accounts_file';
const RECORD = 'finance.accounts_record';

type FileArgs = Args<{ params: { fileId: string } }>;

const nameOf = (number: number, layout: FileLayout): string =>
  `accounts-file-${String(number)}.${layout.separator === 'tab' ? 'txt' : 'csv'}`;

/** A record's debits, which are its credits too. */
const debitsOf = (lines: KeptRecord['lines']): number =>
  lines.reduce((sum, { amountMinor }) => sum + Math.max(0, amountMinor), 0);

const filesOf = (tx: Tx) =>
  financeDb(tx)
    .selectFrom(FILE)
    .select((eb) => [
      'id',
      'link_id',
      'number',
      'status',
      'records',
      'total_minor',
      'currency',
      eb.cast<string>('first_on', 'text').as('first_on'),
      eb.cast<string>('last_on', 'text').as('last_on'),
      'created_at',
      'created_by',
      'settled_at',
      'settled_by',
    ]);

type FileRow = Awaited<ReturnType<ReturnType<typeof filesOf>['execute']>>[number];

const toFile = (row: FileRow, members: ReadonlyMap<string, string | null>): AccountsFile => ({
  id: row.id,
  number: row.number,
  status: row.status as AccountsFileStatus,
  records: row.records,
  totalMinor: Number(row.total_minor),
  currency: currencyOf(row.currency),
  firstOn: row.first_on,
  lastOn: row.last_on,
  madeAt: iso(row.created_at),
  madeBy: members.get(row.created_by) ?? null,
  settledAt: isoOrNull(row.settled_at),
  settledBy: row.settled_by === null ? null : (members.get(row.settled_by) ?? null),
});

export function fileHandlers(
  deps: FinanceDependencies,
  { linked }: Pick<ReturnType<typeof linkHandlers>, 'linked'>,
  { keep, chosen }: Pick<ReturnType<typeof recordHandlers>, 'keep' | 'chosen'>,
) {
  const refuse = (reason: keyof typeof financeRefusals) =>
    deps.refuse(409, financeRefusals[reason]);

  const membersIn = (tx: Tx, rows: readonly FileRow[]) =>
    deps.memberNames(tx, [
      ...new Set(
        rows.flatMap((row) => [
          row.created_by,
          ...(row.settled_by === null ? [] : [row.settled_by]),
        ]),
      ),
    ]);

  async function fileLink(tx: Tx, lock = false) {
    const link = await linked(tx, lock);
    const { layout, organisationCurrency } = link;
    if (!accountsPackages[link.package].file || layout === null) {
      throw refuse('accountsNotFile');
    }
    return { ...link, layout, currency: organisationCurrency ?? '' };
  }

  /** The file and its link, once the file is known to be the organisation's own, so another's is never found. */
  async function fileOf(tx: Tx, fileId: string, lock = false) {
    const row = await filesOf(tx).where('id', '=', fileId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const link = await fileLink(tx, lock);
    if (row.link_id !== link.id) throw deps.notFound();
    // Read again under the lock, so two people never settle one file at once.
    return {
      link,
      row: lock ? await filesOf(tx).where('id', '=', fileId).executeTakeFirstOrThrow() : row,
    };
  }

  async function referencesOf(tx: Tx, partyIds: readonly string[]) {
    if (partyIds.length === 0) return new Map<string, string>();
    const rows = await financeDb(tx)
      .selectFrom('finance.reference')
      .select(['payee_party_id', 'reference'])
      .where('payee_party_id', 'in', [...partyIds])
      .execute();
    return new Map(rows.map((row) => [row.payee_party_id ?? '', row.reference]));
  }

  /** What is in a file, oldest first, with each payee by the name they have now. */
  async function journalsOf(tx: Tx, linkId: string, fileId: string) {
    const records = (await readRecords(tx, linkId, fileId)).toSorted((a, b) =>
      a.dated === b.dated ? (a.number < b.number ? -1 : 1) : a.dated < b.dated ? -1 : 1,
    );
    const parties = [
      ...new Set(records.flatMap(({ partyId }) => (partyId === null ? [] : [partyId]))),
    ];
    const names = await deps.payeeNames(tx, parties);
    const references = await referencesOf(tx, parties);
    const journals = records.map((record): Journal => ({
      number: record.number,
      dated: record.dated,
      dueOn: record.dueOn,
      what: `${accountsKinds[record.kind]}${record.turn > 1 ? ' changed' : ''}`,
      detail: record.detail,
      payee: record.payerName ?? names.get(record.partyId ?? '') ?? '',
      bankReference: recordBankReference(record) ?? '',
      payeeReference: references.get(record.partyId ?? '') ?? '',
      currency: record.currency,
      lines: record.lines.map(({ account, name, amountMinor, about, options }) => ({
        accountCode: account,
        accountName: name ?? '',
        amountMinor,
        about,
        options: options.map((option) => ({ ...option, code: option.code ?? '' })),
      })),
    }));
    return { records, journals };
  }

  async function detail(tx: Tx, fileId: string): Promise<AccountsFileDetail> {
    const { link, row } = await fileOf(tx, fileId);
    const { records, journals } = await journalsOf(tx, link.id, fileId);
    const rows = fileRows(journals, link.layout);
    const kinds = Map.groupBy(records, ({ kind }) => kind);
    return {
      ...toFile(row, await membersIn(tx, [row])),
      kinds: (Object.keys(accountsKinds) as AccountsKind[]).flatMap((kind) => {
        const own = kinds.get(kind) ?? [];
        return own.length === 0
          ? []
          : [
              {
                kind,
                records: own.length,
                totalMinor: own.reduce((sum, { lines }) => sum + debitsOf(lines), 0),
              },
            ];
      }),
      unnamed: journals.filter(({ payee }) => payee === '').length,
      filename: nameOf(row.number, link.layout),
      headings: link.layout.columns.map(({ heading }) => heading),
      rows: rows.slice(0, FILE_LINES_SHOWN),
      lines: rows.length,
    };
  }

  const getAccountsFile = ({ tx, input }: FileArgs) => detail(tx, input.params.fileId);

  async function listAccountsFiles({
    tx,
    input: { query },
  }: Args<{ query: AccountsFileQuery }>): Promise<AccountsFileList> {
    const link = await fileLink(tx);
    const { total } = await financeDb(tx)
      .selectFrom(FILE)
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('link_id', '=', link.id)
      .executeTakeFirstOrThrow();
    const last = Math.max(1, Math.ceil(Number(total) / FILES_PAGE_SIZE));
    const page = Math.min(query.page, last);
    const rows = await filesOf(tx)
      .where('link_id', '=', link.id)
      .orderBy('number', 'desc')
      .limit(FILES_PAGE_SIZE)
      .offset((page - 1) * FILES_PAGE_SIZE)
      .execute();
    const members = await membersIn(tx, rows);
    return {
      files: rows.map((row) => toFile(row, members)),
      total: Number(total),
      page,
      pageSize: FILES_PAGE_SIZE,
    };
  }

  async function makeAccountsFile({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsFileInput }>): Promise<AccountsFileDetail> {
    const link = await fileLink(tx, true);
    if (link.refreshedAt === null) throw refuse('accountsNoCodes');
    const state = await readState(deps, tx, link);
    const { upTo, records } = body;
    const going = (
      records === null
        ? state.ready.filter(({ entry }) => upTo !== null && entry.dated <= upTo)
        : chosen(state, records)
    )
      .filter(({ coded }) => coded.holds.length === 0)
      .slice(0, MAX_FILE_RECORDS);
    const [first] = going;
    const last = going.at(-1);
    if (first === undefined || last === undefined) throw refuse('accountsFileEmpty');
    const { id, number } = await financeDb(tx)
      .insertInto(FILE)
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        link_id: link.id,
        number: Math.max(0, ...state.files.values()) + 1,
        records: going.length,
        total_minor: going.reduce((sum, { coded }) => sum + debitsOf(coded.lines), 0),
        currency: link.currency,
        // What is ready is in the order it happened.
        first_on: first.entry.dated,
        last_on: last.entry.dated,
        created_by: context.membership.id,
      }))
      .returning(['id', 'number'])
      .executeTakeFirstOrThrow();
    const kept = await keep(tx, context, link.id, going, { fileId: id });
    // The link is locked, so nobody else can have kept one of them meanwhile.
    if (kept !== going.length) throw new Error('A file would not hold what it says it does.');
    await context.audit.record({
      action: 'finance.accounts_file.made',
      entityId: id,
      changes: {
        [`${FILE}.number`]: { after: number },
        [`${FILE}.records`]: { after: kept },
      },
    });
    return detail(tx, id);
  }

  async function getAccountsFileText({
    tx,
    context,
    input: {
      params: { fileId },
    },
  }: FileArgs): Promise<AccountsFileText> {
    const { link, row } = await fileOf(tx, fileId);
    // Everything in it is ready again, so it must not be imported now.
    if (row.status === 'taken_back') throw refuse('accountsFileNotMade');
    const { journals } = await journalsOf(tx, link.id, fileId);
    await context.audit.record({
      action: 'finance.accounts_file.downloaded',
      entityId: fileId,
      changes: { [`${FILE}.records`]: { after: journals.length } },
    });
    return { filename: nameOf(row.number, link.layout), text: fileText(journals, link.layout) };
  }

  async function settle(
    tx: Tx,
    context: FinanceContext,
    row: FileRow,
    status: AccountsFileStatus,
    action: 'imported' | 'not_imported' | 'taken_back',
  ) {
    await financeDb(tx)
      .updateTable(FILE)
      .set((eb) => ({
        status,
        settled_at: status === 'made' ? null : eb.fn<Date>('now', []),
        settled_by: status === 'made' ? null : context.membership.id,
      }))
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: `finance.accounts_file.${action}`,
      entityId: row.id,
      changes: { [`${FILE}.status`]: { before: row.status, after: status } },
    });
  }

  async function importedAccountsFile({
    tx,
    context,
    input: {
      params: { fileId },
    },
  }: FileArgs): Promise<AccountsFileDetail> {
    const { row } = await fileOf(tx, fileId, true);
    if (row.status !== 'made') throw refuse('accountsFileNotMade');
    await financeDb(tx)
      .updateTable(RECORD)
      .set((eb) => ({ status: 'sent', sent_at: eb.fn<Date>('now', []) }))
      .where('file_id', '=', fileId)
      .execute();
    await settle(tx, context, row, 'imported', 'imported');
    return detail(tx, fileId);
  }

  async function notImportedAccountsFile({
    tx,
    context,
    input: {
      params: { fileId },
    },
  }: FileArgs): Promise<AccountsFileDetail> {
    const { row } = await fileOf(tx, fileId, true);
    if (row.status !== 'imported') throw refuse('accountsFileNotImported');
    await financeDb(tx)
      .updateTable(RECORD)
      .set({
        status: 'waiting',
        sent_at: null,
        put_right_at: null,
        put_right_by: null,
        put_right_for: null,
        put_right_to: null,
      })
      .where('file_id', '=', fileId)
      .execute();
    await settle(tx, context, row, 'made', 'not_imported');
    return detail(tx, fileId);
  }

  async function takeBackAccountsFile({
    tx,
    context,
    input: {
      params: { fileId },
    },
  }: FileArgs): Promise<AccountsFileDetail> {
    const { link, row } = await fileOf(tx, fileId, true);
    if (row.status !== 'made') throw refuse('accountsFileNotMade');
    // Recorded first, because each record names who its entry is about.
    for (const record of await readRecords(tx, link.id, fileId)) {
      await context.audit.record({
        action: accountsRecordAction('finance.accounts_record.put_back', record.partyId),
        entityId: record.id,
        changes: { [`${RECORD}.status`]: { before: record.status, after: null } },
      });
    }
    await financeDb(tx).deleteFrom(RECORD).where('file_id', '=', fileId).execute();
    await settle(tx, context, row, 'taken_back', 'taken_back');
    return detail(tx, fileId);
  }

  return {
    listAccountsFiles,
    makeAccountsFile,
    getAccountsFile,
    getAccountsFileText,
    importedAccountsFile,
    notImportedAccountsFile,
    takeBackAccountsFile,
  };
}
