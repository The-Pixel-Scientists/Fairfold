// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a record is coded for the accounts package (ADR 0073): which of the
// package's accounts each part of it goes to, and which of its categories
// it carries. Nothing here reads the database, so the same rules price what
// is ready, what is sent and what is tried again.
//
// A part goes to its fund's account, then its programme's, then the one
// for grants as a whole, or for a project of the organisation's own the one
// for its own work. Where awards are sent, what an award owes sits in
// grants payable, so a payment on it comes off there and its cost is not
// counted twice.
//
// Sage Intacct (ADR 0120) and a package that takes a file (ADR 0088) are
// given nothing but journals, so each record gets the other side as well: debits above nothing and credits
// below it, which add up to nothing.

import { splitMinor } from '@pixel-scientists/domain/platform';

import type {
  AccountsHold,
  AccountsKind,
  AccountsLinkSettings,
  AccountsLine,
} from '../../contracts/index.ts';
import type { CodedLine, CodedOption } from '../../contracts/accounts-kept.ts';

/** Which record of Fairfold's it is. An award has a turn for each change in what it owes. */
export interface Source {
  readonly kind: AccountsKind;
  readonly sourceId: string;
  readonly turn: number;
}

export const sourceKey = ({ kind, sourceId, turn }: Source): string =>
  `${kind} ${sourceId} ${String(turn)}`;

/** One fund's part of what a record is for; null for the part that draws on no fund. */
export interface FundPart {
  readonly fundId: string | null;
  readonly amountMinor: number;
}

/** The record an entry settles, once that is sent, or what has to be sent first. */
export type Settles = { readonly recordId: string } | 'bill_first' | 'invoice_first';

/** What stands in Fairfold and belongs in the accounts, before it is coded. */
export interface Entry extends Source {
  readonly partyId: string;
  readonly dated: string;
  readonly dueOn: string | null;
  readonly amountMinor: number;
  readonly currency: string;
  readonly down: boolean;
  readonly detail: string;
  readonly path: string | null;
  readonly programmeId: string | null;
  readonly funds: readonly FundPart[];
  /** Where its parts go: the cost of grants, the cost of the organisation's own work, what is owed on them, money come back, or a kind of money owed. */
  readonly to: 'cost' | 'work' | 'payable' | 'returned' | { readonly owedKind: string };
  readonly settles: Settles | null;
}

/** An account, category or option of the package's, as it was last read. */
export interface PackageItem {
  readonly kind: 'account' | 'bank' | 'category' | 'option' | 'journal';
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly class: string | null;
  /** An option's code, where people know it by one. */
  readonly code?: string | null;
}

export interface Mapping {
  readonly accountCode: string | null;
  readonly optionId: string | null;
}

export interface Setup {
  readonly settings: AccountsLinkSettings;
  readonly currency: string | null;
  /** Whether the package takes journals alone. */
  readonly journals: boolean;
  /** Whether it takes only the currency its accounts are in. */
  readonly oneCurrency: boolean;
  /** Whether a member chooses the journal its entries go in. */
  readonly picksJournal: boolean;
  readonly items: readonly PackageItem[];
  readonly mappingOf: (
    subject: 'programme' | 'fund' | 'owed_kind',
    key: string,
  ) => Mapping | undefined;
}

export interface Coded {
  readonly holds: readonly AccountsHold[];
  readonly uncoded: boolean;
  readonly lines: readonly CodedLine[];
}

export function codeEntry(entry: Entry, setup: Setup): Coded {
  const coded = linesOf(entry, setup);
  const { lines, holds, uncoded } = setup.journals ? asJournal(entry, coded, setup) : coded;
  const found = new Set(holds);
  if (setup.oneCurrency && entry.currency !== setup.currency) found.add('other_currency');
  if (setup.picksJournal && setup.settings.journalId === null) found.add('no_journal');
  return { lines, holds: [...found], uncoded };
}

/** The kinds that bring money or a debt in, so what they are for is the credit. */
const COMES_IN: readonly AccountsKind[] = ['return', 'repayment', 'owed', 'owed_receipt'];

/** The record as debits and credits that balance, with whatever keeps it from being one. */
function asJournal(entry: Entry, { lines, holds, uncoded }: Coded, setup: Setup): Coded {
  const { accounts } = setup.settings;
  const found = new Set(holds);
  const owedToUs = (amountMinor: number): CodedLine => {
    if (accounts.receivable === null) found.add('no_receivable');
    return {
      account: accounts.receivable ?? '',
      name: null,
      bank: false,
      amountMinor,
      about: entry.detail,
      options: [],
    };
  };
  const others = lines.filter((line) => !line.bank);
  const bank = lines.filter((line) => line.bank);
  const sides = (() => {
    // An award is one already, against grants payable.
    if (entry.kind === 'award') return lines;
    // Money that comes in for something owed takes it off what is owed.
    if (entry.kind === 'owed_receipt') return [...bank, owedToUs(-entry.amountMinor)];
    if (entry.kind === 'owed') return [owedToUs(entry.amountMinor), ...others.map(turned)];
    return COMES_IN.includes(entry.kind)
      ? [...bank, ...others.map(turned)]
      : [...others, ...bank.map(turned)];
  })();
  const named = sides.map((line) => {
    const item = setup.items.find(
      ({ kind, id }) => kind === (line.bank ? 'bank' : 'account') && id === line.account,
    );
    if (line.account !== '' && item === undefined) found.add('gone_account');
    return { ...line, name: item?.name ?? null };
  });
  if (entry.kind === 'owed_receipt') found.delete('no_account');
  return { lines: named, holds: [...found], uncoded: entry.kind !== 'owed_receipt' && uncoded };
}

const turned = (line: CodedLine): CodedLine => ({ ...line, amountMinor: -line.amountMinor });

function linesOf(entry: Entry, setup: Setup): Coded {
  const { settings, items } = setup;
  const holds = new Set<AccountsHold>();
  let uncoded = false;
  const { bank } = settings.accounts;
  const bankLine = (): CodedLine[] => {
    if (bank === null) holds.add('no_bank');
    return [
      {
        account: bank ?? '',
        name: null,
        bank: true,
        amountMinor: entry.amountMinor,
        about: entry.detail,
        options: [],
      },
    ];
  };

  if (entry.settles === 'bill_first' || entry.settles === 'invoice_first') holds.add(entry.settles);
  if (entry.settles !== null) return { lines: bankLine(), holds: [...holds], uncoded };

  const optionOf = (id: string | null | undefined): CodedOption | undefined => {
    const option = items.find((item) => item.kind === 'option' && item.id === id);
    const category = items.find((item) => item.kind === 'category' && item.id === option?.parentId);
    return option === undefined || category === undefined
      ? undefined
      : {
          categoryId: category.id,
          category: category.name,
          id: option.id,
          name: option.name,
          code: option.code ?? null,
        };
  };
  const programme =
    entry.programmeId === null ? undefined : setup.mappingOf('programme', entry.programmeId);
  const owedKind =
    typeof entry.to === 'object' ? setup.mappingOf('owed_kind', entry.to.owedKind) : undefined;
  const { grants, work, payable, returned } = settings.accounts;

  const accountFor = (fund: Mapping | undefined): string | null => {
    const cost = fund?.accountCode ?? programme?.accountCode ?? grants;
    if (entry.to === 'cost') return cost;
    if (entry.to === 'work') return fund?.accountCode ?? work;
    if (entry.to === 'payable') return payable;
    if (entry.to === 'returned') return returned ?? cost;
    return owedKind?.accountCode ?? returned ?? cost;
  };

  const optionsFor = (fundId: string | null, fund: Mapping | undefined): CodedOption[] => {
    const chosen: CodedOption[] = [];
    const take = (categoryId: string | null, optionId: string | null | undefined, due: boolean) => {
      if (categoryId === null) return;
      const option = optionOf(optionId);
      if (option?.categoryId === categoryId) chosen.push(option);
      else if (due) uncoded = true;
    };
    take(settings.programmeCategoryId, programme?.optionId, entry.programmeId !== null);
    take(settings.fundCategoryId, fund?.optionId, fundId !== null);
    const own = optionOf(owedKind?.optionId);
    if (own !== undefined && !chosen.some((option) => option.categoryId === own.categoryId)) {
      chosen.push(own);
    }
    return chosen;
  };

  // A journal's cost goes up when the award does, and down when it does.
  const sign = entry.kind === 'award' && entry.down ? -1 : 1;
  const parts = entry.funds.filter((part) => part.amountMinor > 0);
  const weights = parts.length === 0 ? [{ fundId: null, amountMinor: 1 }] : parts;
  const amounts = splitMinor(
    entry.amountMinor,
    weights.map((part) => part.amountMinor),
  );
  const lines = new Map<string, CodedLine>();
  for (const [index, { fundId }] of weights.entries()) {
    const amountMinor = (amounts[index] ?? 0) * sign;
    if (amountMinor === 0) continue;
    const fund = fundId === null ? undefined : setup.mappingOf('fund', fundId);
    const account = accountFor(fund);
    if (account === null) holds.add(entry.to === 'payable' ? 'no_payable' : 'no_account');
    const options = optionsFor(fundId, fund);
    const key = JSON.stringify([account, options.map((option) => option.id)]);
    const same = lines.get(key);
    lines.set(key, {
      account: account ?? '',
      name: null,
      bank: false,
      amountMinor: amountMinor + (same?.amountMinor ?? 0),
      about: entry.detail,
      options,
    });
  }

  const coded = [...lines.values()];
  if (entry.kind === 'award') {
    if (payable === null) holds.add('no_payable');
    if (setup.currency !== null && entry.currency !== setup.currency) holds.add('other_currency');
    coded.push({
      account: payable ?? '',
      name: null,
      bank: false,
      amountMinor: -entry.amountMinor * sign,
      about: entry.detail,
      options: [],
    });
  } else if (entry.kind !== 'bill' && entry.kind !== 'owed') {
    coded.push(...bankLine());
  }
  return { lines: coded, holds: [...holds], uncoded };
}

/** The lines as a member reads them, each account by the name the package gives it. */
export function readableLines(
  lines: readonly CodedLine[],
  items: readonly PackageItem[],
): AccountsLine[] {
  return lines.map(({ account, name, bank, amountMinor, about, options }) => ({
    account,
    accountName:
      items.find((item) => item.kind === (bank ? 'bank' : 'account') && item.id === account)
        ?.name ?? name,
    bank,
    amountMinor,
    about,
    options: options.map((option) => option.name),
  }));
}
