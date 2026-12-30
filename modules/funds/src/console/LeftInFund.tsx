// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  Button,
  Checkbox,
  CheckboxGroup,
  ConfirmButton,
  DataTable,
  DateField,
  FormDialog,
  LongText,
  minorOf,
  Panel,
  refuse,
  Stats,
  TextField,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { fundsMessages } from '../contracts/index.ts';
import type {
  AccountsFigureRow,
  AccountsFigures,
  EntryRow,
  Fund,
  Left,
} from '../contracts/index.ts';
import { addFigure, loadEntries, loadFigures, removeFigure } from './loaders.ts';
import { None } from './parts.tsx';
import { again, useKept } from './useKept.ts';
import { count, differenceWords, entryWords, formatDate, money, signedMoney } from './words.ts';

/** Each sum in the order it is worked out: the first ones come to what is left, and the rest to what may be spent. */
function LeftStats({ left, currency }: { left: Left; currency: string }) {
  const short = left.afterMinor < 0;
  // What is still to spend cannot be told until someone says how much is capital.
  const unknown = left.keepsCapital && left.capitalMinor === null;
  const after = !left.keepsCapital
    ? {
        label: short ? 'Short by' : 'Left after promises',
        value: money(Math.abs(left.afterMinor), currency),
        detail: short ? 'More is promised than is left' : 'Once all of it is paid',
      }
    : short
      ? {
          label: 'Short by',
          value: money(-left.afterMinor, currency),
          detail: unknown
            ? 'More is promised than is left, before any capital is taken off'
            : 'The capital and what is promised come to more than is left',
        }
      : {
          label: 'Left to spend',
          value: unknown ? 'Not known' : money(left.afterMinor, currency),
          detail: unknown
            ? `${money(left.afterMinor, currency)} after promises, with the capital still in it`
            : 'Less the capital and what is promised',
        };
  return (
    <Stats
      label="What is left in this fund"
      items={[
        {
          label: 'In the accounts',
          value: signedMoney(left.startMinor, currency),
          detail: `At the end of ${formatDate(left.asAt)}, with everything dated up to then`,
        },
        {
          label: 'Come in since',
          value: signedMoney(left.receivedMinor, currency),
          detail: 'By the day it reached your bank, less what went back and payment fees',
        },
        ...(left.investedMinor === 0
          ? []
          : [
              {
                label: 'Investments since',
                value: `${money(Math.abs(left.investedMinor), currency)} ${left.investedMinor < 0 ? 'lost' : 'gained'}`,
                detail: 'Income and gains, less losses',
              },
            ]),
        ...(left.chargesInMinor === 0
          ? []
          : [
              {
                label: 'Charges paid in since',
                value: money(left.chargesInMinor, currency),
                detail: 'From other funds',
              },
            ]),
        ...(left.chargedMinor === 0
          ? []
          : [
              {
                label: 'Charges since',
                value: money(left.chargedMinor, currency),
                detail: 'Taken off for looking after it',
              },
            ]),
        {
          label: 'Paid out since',
          value: signedMoney(left.spentMinor, currency),
          detail: 'Less what came back',
        },
        {
          label: left.leftMinor < 0 ? 'Overspent by' : 'Left now',
          value: money(Math.abs(left.leftMinor), currency),
          detail: 'By what Fairfold knows of',
        },
        ...(left.keepsCapital
          ? [
              {
                label: 'Capital',
                value:
                  left.capitalMinor === null
                    ? 'Not known'
                    : signedMoney(left.capitalMinor, currency),
                detail:
                  left.capitalMinor === null
                    ? 'Say how much of the latest balance is capital'
                    : 'Part of what is left, and not to spend',
              },
            ]
          : []),
        {
          label: 'Promised',
          value: money(left.promisedMinor, currency),
          detail: 'Agreed, not paid yet',
        },
        after,
      ]}
    />
  );
}

/**
 * The entries a balance for `asAt` might not have yet: those dated up to that
 * day and after the balance before it, and those that one did not have either.
 */
export function mayBeLeftOut(
  asAt: string,
  figures: readonly Pick<AccountsFigureRow, 'asAt'>[],
  entries: readonly EntryRow[],
): EntryRow[] {
  // A day still being typed is not one yet.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asAt)) return [];
  // Latest first, so the first one earlier than the day is the one before it.
  const at = figures.findIndex((figure) => figure.asAt < asAt);
  const before = figures[at]?.asAt ?? null;
  return entries.filter(
    ({ on, leftOut }) =>
      on <= asAt &&
      // Whether an entry was left out is told only of the latest balance.
      (before === null || on > before || (at === 0 && leftOut)),
  );
}

/** Copies what the accounts say was in a fund at the end of a day. */
function FigureDialog({
  fund,
  figures,
  onClose,
  onSaved,
}: {
  fund: Fund;
  figures: readonly AccountsFigureRow[];
  onClose: () => void;
  onSaved: (figures: AccountsFigures) => void;
}) {
  const [asAt, setAsAt] = useState<string | null>(null);
  const [amount, setAmount] = useState<unknown>(null);
  const [overdrawn, setOverdrawn] = useState(false);
  const [capital, setCapital] = useState<unknown>(null);
  const [promised, setPromised] = useState<unknown>({ amountMinor: 0, currency: fund.currency });
  const [ticked, setTicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const { state, retry } = useLoad(loadEntries, fund.id);
  const maybe =
    state.status === 'ready' ? mayBeLeftOut(asAt ?? '', figures, state.value.entries) : [];
  const form = useSubmit(
    ['asAt', 'amountMinor', 'overdrawn', 'capitalMinor', 'promisedMinor', 'leftOut', 'note'],
    async () => {
      const day = asAt ?? refuse('asAt', fundsMessages.figureDay);
      const amountMinor = minorOf(amount) ?? refuse('amountMinor', fundsMessages.figureAmount);
      const capitalMinor =
        !fund.keepsCapital || capital === null
          ? null
          : (minorOf(capital) ?? refuse('capitalMinor', fundsMessages.figureAmount));
      const promisedMinor =
        minorOf(promised) ?? refuse('promisedMinor', fundsMessages.budgetAmount);
      // Saved without them, a charge finance has still to post would be lost with no word of it.
      if (state.status !== 'ready') {
        refuse('body', 'The charges and investments on this fund have not loaded. Try again.');
      }
      onSaved(
        await addFigure(fund.id, {
          asAt: day,
          amountMinor,
          overdrawn,
          promisedMinor,
          capitalMinor,
          // One ticked for another day than the one chosen now does not count.
          leftOut: maybe.map(({ id }) => id).filter((id) => ticked.includes(id)),
          note,
        }),
      );
    },
  );
  return (
    <FormDialog
      title={`What your accounts say is in ${fund.name}`}
      description="Copy the fund's balance from your accounts package. Fairfold adds what reaches your bank after that day and takes off what is paid or charged. Anything that reached the bank, or was paid or charged, on the day itself or before is taken to be in the balance already."
      submit="Add balance"
      form={form}
      onClose={onClose}
    >
      <DateField
        form={form}
        id="asAt"
        label="At the end of"
        hint="Such as the last day of a month you have finished in your accounts. For a new fund, use the day before its first gift and enter 0."
        value={asAt}
        onChange={setAsAt}
      />
      <AmountField
        form={form}
        id="amountMinor"
        label="Balance"
        value={amount}
        onChange={setAmount}
        currency={fund.currency}
      />
      <Checkbox
        id="overdrawn"
        label="The fund is overspent by this much"
        checked={overdrawn}
        onCheckedChange={setOverdrawn}
      />
      {fund.keepsCapital && (
        <AmountField
          form={form}
          id="capitalMinor"
          label="How much of it is capital"
          hint="It is kept and not spent. If nobody knows yet, leave this empty. What may be spent then shows as not known."
          value={capital}
          onChange={setCapital}
          currency={fund.currency}
        />
      )}
      <WhenLoaded state={state} label="Loading charges and investments" retry={retry}>
        {() =>
          maybe.length > 0 && (
            <CheckboxGroup
              id="leftOut"
              name="leftOut"
              legend="Not in this balance yet"
              hint="Tick anything your accounts do not show yet, such as a charge finance has still to post. Without a tick it is taken to be in the balance, and that charge would disappear from what is left."
              values={ticked}
              onValuesChange={setTicked}
              options={maybe.map((entry) => ({
                value: entry.id,
                label: entryWords(entry, fund.currency),
              }))}
              error={form.errorFor('leftOut')}
            />
          )
        }
      </WhenLoaded>
      <AmountField
        form={form}
        id="promisedMinor"
        label="Grants not yet paid that the balance already leaves out"
        hint="If your accounts count a grant as spent when you award it, enter what was still to be paid that day. Fairfold adds it back, so nothing is taken off twice."
        value={promised}
        onChange={setPromised}
        currency={fund.currency}
      />
      <TextField
        form={form}
        id="note"
        label="Note"
        optional
        hint="Such as which report it came from."
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

/** What the entries a balance does not have come to: "2 entries, £600 out". */
const leftOutWords = (
  { leftOut, leftOutMinor }: Pick<AccountsFigureRow, 'leftOut' | 'leftOutMinor'>,
  currency: string,
): string =>
  `${count(leftOut, 'entry', 'entries')}${
    leftOutMinor === 0
      ? ''
      : `, ${money(Math.abs(leftOutMinor), currency)} ${leftOutMinor < 0 ? 'out' : 'in'}`
  }`;

const figureColumns = (
  { currency, keepsCapital, figures }: AccountsFigures,
  takeOut: ((figure: AccountsFigureRow) => React.ReactNode) | null,
): readonly Column<AccountsFigureRow>[] => [
  {
    key: 'day',
    header: 'At the end of',
    rowHeader: true,
    cell: (figure) => (
      <span className="block min-w-40 whitespace-normal wrap-anywhere">
        {formatDate(figure.asAt)}
        {figure.addedBy !== null && (
          <span className="block text-sm font-normal text-muted">Added by {figure.addedBy}</span>
        )}
        {figure.note !== '' && (
          <span className="block text-sm font-normal text-muted">
            <LongText label="this note">{figure.note}</LongText>
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'amount',
    header: 'Balance in the accounts',
    align: 'end',
    cell: (figure) => signedMoney(figure.amountMinor, currency),
  },
  ...(keepsCapital
    ? [
        {
          key: 'capital',
          header: 'Capital',
          align: 'end' as const,
          cell: (figure: AccountsFigureRow) =>
            figure.capitalMinor === null ? 'Not known' : money(figure.capitalMinor, currency),
        },
      ]
    : []),
  // These two show only where a balance has any, so that most funds' tables fit.
  ...(figures.every(({ promisedMinor }) => promisedMinor === 0)
    ? []
    : [
        {
          key: 'promised',
          header: 'Unpaid grants added back',
          align: 'end' as const,
          cell: (figure: AccountsFigureRow) =>
            figure.promisedMinor === 0 ? <None /> : money(figure.promisedMinor, currency),
        },
      ]),
  ...(figures.every(({ leftOut }) => leftOut === 0)
    ? []
    : [
        {
          key: 'leftOut',
          header: 'Not in it yet',
          align: 'end' as const,
          cell: (figure: AccountsFigureRow) =>
            figure.leftOut === 0 ? <None /> : leftOutWords(figure, currency),
        },
      ]),
  {
    key: 'expected',
    header: 'Fairfold made it',
    align: 'end',
    cell: (figure) =>
      figure.expectedMinor === null ? (
        <None words="Nothing to compare with" />
      ) : (
        signedMoney(figure.expectedMinor, currency)
      ),
  },
  {
    key: 'difference',
    header: 'Difference',
    cell: (figure) =>
      figure.expectedMinor === null ? (
        <None words="Nothing to compare with" />
      ) : (
        differenceWords(
          figure.amountMinor + figure.promisedMinor + figure.leftOutMinor - figure.expectedMinor,
          currency,
        )
      ),
  },
  ...(takeOut === null ? [] : [{ key: 'out', header: 'Take out', cell: takeOut }]),
];

const readFigures = again(loadFigures);

/** What is left in a fund, worked out from the latest figure its accounts gave, and each figure so far. */
export function LeftInFund({
  fund,
  action,
  readAgain,
  onChanged,
}: {
  fund: Fund;
  action: Action;
  /** Counts the changes elsewhere on the page that change how the balances compare. */
  readAgain: number;
  /** The fund's own figures have changed too. */
  onChanged: () => void;
}) {
  const canManage = useCan('funds.funds.manage') && fund.closedAt === null;
  const [adding, setAdding] = useState(false);
  const { state, retry, keep } = useKept(readFigures, `${fund.id}/${String(readAgain)}`);
  const changed = (figures: AccountsFigures, words: string) => {
    keep(figures);
    action.say(words);
    onChanged();
  };
  const { left } = fund;
  return (
    <section aria-labelledby="left" className="flex flex-col gap-3">
      <h2 id="left" className="text-lg font-semibold tracking-tight text-ink">
        What is left
      </h2>
      {left !== null && <LeftStats left={left} currency={fund.currency} />}
      <Panel
        title="Balances from your accounts"
        actions={
          canManage &&
          state.status === 'ready' && (
            <Button
              onClick={() => {
                setAdding(true);
              }}
            >
              Add a balance
            </Button>
          )
        }
      >
        <p className="text-body text-muted">
          {left === null
            ? 'Add what your accounts say is in this fund, and Fairfold works out what is left from there as money comes in and goes out.'
            : 'Fairfold counts the gifts, Gift Aid, awards, projects, payments, charges and investments recorded here. Salaries and anything else paid outside Fairfold are missing until you add a newer balance. Your accounts stay the official record.'}
        </p>
        <WhenLoaded state={state} label="Loading balances from your accounts" retry={retry}>
          {(found) => (
            <DataTable
              caption="Balances copied from your accounts, latest first"
              captionHidden
              columns={figureColumns(
                found,
                canManage
                  ? (figure) => (
                      <ConfirmButton
                        label="Take out"
                        about={formatDate(figure.asAt)}
                        title={`Take out the balance for ${formatDate(figure.asAt)}?`}
                        detail="Do this if it was copied wrongly. What is left is then worked out from the balance before it."
                        submit="Take it out"
                        action={() => removeFigure(fund.id, figure.id)}
                        onDone={(figures) => {
                          changed(figures, `Balance for ${formatDate(figure.asAt)} taken out.`);
                        }}
                      />
                    )
                  : null,
              )}
              rows={found.figures}
              rowKey={(figure) => figure.id}
              empty={<p className="text-body text-muted">No balance has been added yet.</p>}
            />
          )}
        </WhenLoaded>
      </Panel>
      {adding && state.status === 'ready' && (
        <FigureDialog
          fund={fund}
          figures={state.value.figures}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(figures) => {
            setAdding(false);
            changed(figures, 'Balance added.');
          }}
        />
      )}
    </section>
  );
}
