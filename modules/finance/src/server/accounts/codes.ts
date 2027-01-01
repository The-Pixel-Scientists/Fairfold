// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The list of the accounts package's codes that a member enters, and the
// layout of the file, for a package that takes one (ADR 0088). The list is
// a copy of the package's own, as the one read from Xero is: what is kept
// here is only ever chosen from. Each is replaced whole. An option keeps its
// id while its code stays, so what was matched to it stays matched.

import {
  accountsPackages,
  financeMessages,
  financeRefusals,
  fileStartKeys,
  sameLayout,
  startingLayout,
  type AccountsChoices,
  type AccountsCodes,
  type AccountsLink,
  type AccountsOverview,
  type FileLayout,
} from '../../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  financeDb,
  type Args,
  type FinanceDependencies,
  type Tx,
} from '../context.ts';
import type { PackageItem } from './coding.ts';
import type { linkHandlers } from './link.ts';
import { readItems } from './state.ts';

const LINK = 'finance.accounts_link';
const ITEM = 'finance.accounts_item';
/** A statement takes 65,535 values, and each item is eight. */
const ITEMS_AT_ONCE = 2000;

const categoriesOf = (items: readonly PackageItem[]) =>
  items.filter((item) => item.kind === 'category');

/** The most lines an audit event keeps of a list. */
const LOG_LINES = 20;

/** Lines for the log, which says how many more there were where it cannot keep them all. */
const logLines = (lines: readonly string[]): readonly string[] =>
  lines.length <= LOG_LINES
    ? lines
    : [...lines.slice(0, LOG_LINES - 1), `and ${String(lines.length - LOG_LINES + 1)} more`];

/** Each item that only one of the lists has, by what it is, its code and its name: "account 4000 Grants". */
function itemChange(
  before: readonly PackageItem[],
  after: readonly PackageItem[],
): Readonly<Record<string, { before: readonly string[]; after: readonly string[] }>> {
  const line = ({ kind, id, name, code }: PackageItem) =>
    kind === 'category' ? `category ${name}` : `${kind} ${code ?? id} ${name}`;
  const was = new Set(before.map(line));
  const now = new Set(after.map(line));
  const changes = {
    before: logLines([...was].filter((each) => !now.has(each))),
    after: logLines([...now].filter((each) => !was.has(each))),
  };
  return changes.before.length + changes.after.length === 0
    ? {}
    : { [`${ITEM}.external_id`]: changes };
}

/** A layout as the log can keep it: how a file is written, then its columns in order. */
function layoutLines(layout: FileLayout): readonly string[] {
  const { columns, header, dates, separator, debitWord, creditWord } = layout;
  const lines = [
    `dates ${dates}, separator ${separator}, ${header ? 'headings' : 'no headings'}`,
    `debit ${debitWord}, credit ${creditWord}`,
  ];
  const each = columns.map(({ heading, holds, text, categoryId, most, first }) =>
    [
      `${heading}: ${holds}`,
      text === '' ? null : `"${text}"`,
      categoryId,
      most === null ? null : `up to ${String(most)}`,
      first ? 'first line only' : null,
    ]
      .filter((part) => part !== null)
      .join(', '),
  );
  // Two or three columns share a line where there are more columns than lines.
  const together = Math.ceil(each.length / (LOG_LINES - lines.length));
  for (let from = 0; from < each.length; from += together) {
    lines.push(each.slice(from, from + together).join('; '));
  }
  return lines;
}

/**
 * A layout nobody has changed yet gets its columns for the categories as
 * they are now. Both lists are as read, since the order they come in counts.
 */
function follow(
  layout: FileLayout,
  before: readonly PackageItem[],
  after: readonly PackageItem[],
): FileLayout {
  const start = fileStartKeys.find((key) =>
    sameLayout(startingLayout(key, categoriesOf(before)), layout),
  );
  return start === undefined ? layout : startingLayout(start, categoriesOf(after));
}

export function codeHandlers(
  deps: FinanceDependencies,
  {
    linked,
    overview,
    choices,
  }: Pick<ReturnType<typeof linkHandlers>, 'linked' | 'overview' | 'choices'>,
) {
  const field = fieldProblem(deps);

  /** The open link, locked, with its layout, where it is one that takes a file. */
  async function fileLink(tx: Tx): Promise<AccountsLink & { layout: FileLayout }> {
    const link = await linked(tx, true);
    const { layout } = link;
    if (!accountsPackages[link.package].file || layout === null) {
      throw deps.refuse(409, financeRefusals.accountsNotFile);
    }
    return { ...link, layout };
  }

  async function setAccountsCodes({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsCodes }>): Promise<AccountsChoices> {
    const link = await fileLink(tx);
    const before = await readItems(tx, link.id);
    const kept = categoriesOf(before);
    const after: PackageItem[] = [
      ...body.accounts.map(({ code, name }) => item('account', code, name)),
      ...body.banks.map(({ code, name }) => item('bank', code, name)),
    ];
    for (const [at, category] of body.categories.entries()) {
      if (category.id !== null && !kept.some(({ id }) => id === category.id)) {
        throw field(`categories.${String(at)}.name`, financeMessages.accountsCategory);
      }
      const id = category.id ?? deps.newId();
      const options = new Map(
        before
          .filter((one) => one.kind === 'option' && one.parentId === id)
          .map((one) => [one.code, one.id]),
      );
      after.push(item('category', id, category.name));
      for (const { code, name } of category.options) {
        after.push({
          ...item('option', options.get(code) ?? deps.newId(), name),
          parentId: id,
          code,
        });
      }
    }

    const db = financeDb(tx);
    await db.deleteFrom(ITEM).where('link_id', '=', link.id).execute();
    for (let from = 0; from < after.length; from += ITEMS_AT_ONCE) {
      await db
        .insertInto(ITEM)
        .values((eb) =>
          after.slice(from, from + ITEMS_AT_ONCE).map((one) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            link_id: link.id,
            kind: one.kind,
            external_id: one.id,
            parent_id: one.parentId,
            name: one.name,
            class: null,
            code: one.code ?? null,
          })),
        )
        .execute();
    }

    // A category that has gone is no longer sent.
    const there = (id: string | null) =>
      categoriesOf(after).some((category) => category.id === id) ? id : null;
    const was = {
      organisation_currency: link.organisationCurrency,
      programme_category_id: link.settings.programmeCategoryId,
      fund_category_id: link.settings.fundCategoryId,
      file_layout: link.layout,
    };
    const now = {
      organisation_currency: body.currency,
      programme_category_id: there(link.settings.programmeCategoryId),
      fund_category_id: there(link.settings.fundCategoryId),
      file_layout: follow(link.layout, before, await readItems(tx, link.id)),
    };
    await db
      .updateTable(LINK)
      .set((eb) => ({
        ...now,
        file_layout: JSON.stringify(now.file_layout),
        refreshed_at: eb.fn<Date>('now', []),
        updated_by: context.membership.id,
      }))
      .where('id', '=', link.id)
      .execute();
    await context.audit.record({
      action: 'finance.accounts_link.codes_changed',
      entityId: link.id,
      changes: {
        ...changesBetween(
          LINK,
          { ...was, file_layout: layoutLines(was.file_layout) },
          { ...now, file_layout: layoutLines(now.file_layout) },
        ),
        ...itemChange(before, after),
      },
    });
    return choices(tx, await linked(tx));
  }

  async function setAccountsLayout({
    tx,
    context,
    input: { body },
  }: Args<{ body: FileLayout }>): Promise<AccountsOverview> {
    const link = await fileLink(tx);
    const categories = categoriesOf(await readItems(tx, link.id));
    for (const [at, { categoryId }] of body.columns.entries()) {
      if (categoryId !== null && !categories.some(({ id }) => id === categoryId)) {
        throw field(`columns.${String(at)}.categoryId`, financeMessages.accountsCategory);
      }
    }
    if (!sameLayout(link.layout, body)) {
      await financeDb(tx)
        .updateTable(LINK)
        .set({ file_layout: JSON.stringify(body), updated_by: context.membership.id })
        .where('id', '=', link.id)
        .execute();
      await context.audit.record({
        action: 'finance.accounts_link.changed',
        entityId: link.id,
        changes: {
          [`${LINK}.file_layout`]: { before: layoutLines(link.layout), after: layoutLines(body) },
        },
      });
    }
    return overview(tx);
  }

  return { setAccountsCodes, setAccountsLayout };
}

const item = (kind: PackageItem['kind'], id: string, name: string): PackageItem => ({
  kind,
  id,
  parentId: null,
  name,
  class: null,
});
