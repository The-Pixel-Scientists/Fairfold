// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Checkbox,
  ConfirmButton,
  CurrencyInput,
  DataTable,
  DateInput,
  FormDialog,
  FormField,
  LongText,
  Panel,
  Stats,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { fundsMessages } from '../contracts/index.ts';
import type { AccountsFigureRow, AccountsFigures, Fund, Left } from '../contracts/index.ts';
import { minorOf, refuse } from './BudgetDialog.tsx';
import { addFigure, loadFigures, removeFigure } from './loaders.ts';
import { None } from './parts.tsx';
import { differenceWords, formatDate, money, signedMoney } from './words.ts';

function LeftStats({ left, currency }: { left: Left; currency: string }) {
  const short = left.afterMinor < 0;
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
        {
          label: 'Promised',
          value: money(left.promisedMinor, currency),
          detail: 'Agreed, not paid yet',
        },
        {
          label: short ? 'Short by' : 'Left after promises',
          value: money(Math.abs(left.afterMinor), currency),
          detail: short ? 'More is promised than is left' : 'Once all of it is paid',
        },
      ]}
    />
  );
}

/** Copies what the accounts say was in a fund at the end of a day. */
function FigureDialog({
  fund,
  onClose,
  onSaved,
}: {
  fund: Fund;
  onClose: () => void;
  onSaved: (figures: AccountsFigures) => void;
}) {
  const [asAt, setAsAt] = useState('');
  const [amount, setAmount] = useState<unknown>(null);
  const [overdrawn, setOverdrawn] = useState(false);
  const [promised, setPromised] = useState<unknown>({ amountMinor: 0, currency: fund.currency });
  const [note, setNote] = useState('');
  const form = useSubmit(['asAt', 'amountMinor', 'promisedMinor', 'note'], async () => {
    if (asAt === '') refuse('asAt', fundsMessages.figureDay);
    onSaved(
      await addFigure(fund.id, {
        asAt,
        amountMinor: minorOf(amount) ?? refuse('amountMinor', fundsMessages.figureAmount),
        overdrawn,
        promisedMinor: minorOf(promised) ?? refuse('promisedMinor', fundsMessages.budgetAmount),
        note,
      }),
    );
  });
  return (
    <FormDialog
      title={`What your accounts say is in ${fund.name}`}
      description="Copy the fund's balance from your accounts package. Fairfold adds what reaches your bank after that day and takes off what is paid. Anything that reached the bank, or was paid, on the day itself or before is taken to be in the balance already."
      submit="Add balance"
      form={form}
      onClose={onClose}
    >
      <DateInput
        id="asAt"
        legend="At the end of"
        hint="Such as the last day of a month you have finished in your accounts. For a new fund, use the day before its first gift and enter 0."
        value={asAt}
        onChange={(day) => {
          setAsAt(day ?? '');
        }}
        error={form.errorFor('asAt')}
      />
      <FormField id="amountMinor" label="Balance" error={form.errorFor('amountMinor')}>
        <CurrencyInput value={amount} onChange={setAmount} currency={fund.currency} />
      </FormField>
      <Checkbox
        id="overdrawn"
        label="The fund is overspent by this much"
        checked={overdrawn}
        onCheckedChange={setOverdrawn}
      />
      <FormField
        id="promisedMinor"
        label="Grants not yet paid that the balance already leaves out"
        hint="If your accounts count a grant as spent when you award it, enter what was still to be paid that day. Fairfold adds it back, so nothing is taken off twice."
        error={form.errorFor('promisedMinor')}
      >
        <CurrencyInput value={promised} onChange={setPromised} currency={fund.currency} />
      </FormField>
      <FormField
        id="note"
        label="Note"
        optional
        hint="Such as which report it came from."
        error={form.errorFor('note')}
      >
        <Textarea
          rows={3}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

const figureColumns = (
  { currency }: AccountsFigures,
  takeOut: ((figure: AccountsFigureRow) => React.ReactNode) | null,
): readonly Column<AccountsFigureRow>[] => [
  {
    key: 'day',
    header: 'At the end of',
    rowHeader: true,
    cell: (figure) => (
      <span className="block min-w-40 whitespace-normal">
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
  {
    key: 'promised',
    header: 'Unpaid grants added back',
    align: 'end',
    cell: (figure) =>
      figure.promisedMinor === 0 ? <None /> : money(figure.promisedMinor, currency),
  },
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
        differenceWords(figure.amountMinor + figure.promisedMinor - figure.expectedMinor, currency)
      ),
  },
  ...(takeOut === null ? [] : [{ key: 'out', header: 'Take out', cell: takeOut }]),
];

/** What is left in a fund, worked out from the latest figure its accounts gave, and each figure so far. */
export function LeftInFund({
  fund,
  action,
  onChanged,
}: {
  fund: Fund;
  action: Action;
  /** The fund's own figures have changed too. */
  onChanged: () => void;
}) {
  const canManage = useCan('funds.funds.manage') && fund.closedAt === null;
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState<AccountsFigures | null>(null);
  const { state, retry } = useLoad(loadFigures, fund.id);
  const changed = (figures: AccountsFigures, words: string) => {
    setSaved(figures);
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
          canManage && (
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
            : 'Fairfold counts gifts, Gift Aid, awards, projects and payments recorded here. Salaries, investments and anything else paid outside Fairfold are missing until you add a newer balance.'}
        </p>
        <WhenLoaded state={state} label="Loading balances from your accounts" retry={retry}>
          {(loaded) => {
            const found = saved ?? loaded;
            return (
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
            );
          }}
        </WhenLoaded>
      </Panel>
      {adding && (
        <FigureDialog
          fund={fund}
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
