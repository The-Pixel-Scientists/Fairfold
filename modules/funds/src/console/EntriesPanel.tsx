// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  Button,
  ChoiceField,
  ConfirmButton,
  DataTable,
  DateField,
  FormDialog,
  Link,
  LongText,
  minorOf,
  Panel,
  RadioGroup,
  refuse,
  Tag,
  TextField,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { entryKinds, fundsMessages } from '../contracts/index.ts';
import type { EntryKind, EntryList, EntryRow, Fund } from '../contracts/index.ts';
import { addEntry, loadChargeRules, loadEntries, removeEntry } from './loaders.ts';
import { InBalance, None } from './parts.tsx';
import { CHARGES_PATH, fundPath } from './paths.ts';
import { again, useKept } from './useKept.ts';
import {
  daysWords,
  entryLabel,
  entryPart,
  entrySum,
  entryWords,
  formatDate,
  money,
} from './words.ts';

const kindHints: Readonly<Record<EntryKind, string>> = {
  charge:
    'A charge set up on the Charges page is taken there. Record one here only if it is not, so nothing is charged twice.',
  income: 'Interest, dividends or rent that came in to this fund.',
  gain: 'What the fund is invested in is worth more than it was.',
  loss: 'What the fund is invested in is worth less than it was.',
  release: 'Capital that may now be spent. What is in the fund stays the same.',
  keep: 'Money that could be spent and is now capital. What is in the fund stays the same.',
};

/** Records a charge, what the investments did, or a move of capital. */
function EntryDialog({
  fund,
  onClose,
  onSaved,
}: {
  fund: Fund;
  onClose: () => void;
  onSaved: (list: EntryList) => void;
}) {
  const [kind, setKind] = useState<EntryKind | ''>('');
  const [on, setOn] = useState<string | null>(null);
  const [amount, setAmount] = useState<unknown>(null);
  /** Null until the person chooses. */
  const [part, setPart] = useState<string | null>(null);
  const [toFundId, setToFundId] = useState('');
  const [note, setNote] = useState('');
  const { state, retry } = useLoad(loadChargeRules);
  const charge = kind === 'charge';
  const movesCapital = kind === 'release' || kind === 'keep';
  const hasPart = fund.keepsCapital && kind !== '' && !movesCapital;
  // What is invested is most often the capital, so a change in its value starts there.
  const paidTo =
    charge && state.status === 'ready' ? state.value.funds.filter(({ id }) => id === toFundId) : [];
  const chosenPart = part ?? (kind === 'gain' || kind === 'loss' ? 'capital' : 'spend');
  const form = useSubmit(
    ['kind', 'on', 'amountMinor', 'onCapital', 'toFundId', 'note'],
    async () => {
      if (kind === '') refuse('kind', fundsMessages.entryKind);
      const day = on ?? refuse('on', fundsMessages.entryDay);
      const amountMinor = minorOf(amount) ?? refuse('amountMinor', fundsMessages.amount);
      if (charge && note.trim() === '') refuse('note', fundsMessages.entryNote);
      // Saved without the list, it would say it was paid to no other fund when nobody was asked.
      if (charge && state.status !== 'ready') {
        refuse('body', 'The funds a charge can be paid to have not loaded. Try again.');
      }
      onSaved(
        await addEntry(fund.id, {
          kind,
          on: day,
          amountMinor,
          onCapital: hasPart && chosenPart === 'capital',
          toFundId: charge && toFundId !== '' ? toFundId : null,
          note,
        }),
      );
    },
  );
  return (
    <FormDialog
      title={`Record a charge or an investment change on ${fund.name}`}
      description="Copy it from your accounts or your investment manager's report. It is never changed once it is recorded: take it out and record it again if it is wrong."
      submit="Record entry"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="kind"
        label="What is it?"
        hint={kind === '' ? undefined : kindHints[kind]}
        none="Choose one"
        value={kind}
        onChange={(value) => {
          setKind(value as EntryKind | '');
        }}
        options={entryKinds
          .filter((each) => fund.keepsCapital || (each !== 'release' && each !== 'keep'))
          .map((each) => ({ value: each, label: entryLabel(each) }))}
      />
      <DateField form={form} id="on" label="Day" value={on} onChange={setOn} />
      <AmountField
        form={form}
        id="amountMinor"
        label="Amount"
        value={amount}
        onChange={setAmount}
        currency={fund.currency}
      />
      {hasPart && (
        <RadioGroup
          id="onCapital"
          name="onCapital"
          legend="Which part of the fund does it change?"
          value={chosenPart}
          onValueChange={setPart}
          options={[
            { value: 'capital', label: 'The capital' },
            { value: 'spend', label: 'What may be spent' },
          ]}
          error={form.errorFor('onCapital')}
        />
      )}
      {charge && (
        <WhenLoaded state={state} label="Loading funds" retry={retry}>
          {({ funds }) => (
            <ChoiceField
              form={form}
              id="toFundId"
              label="Fund it is paid to"
              hint="It comes in to that fund as money to spend."
              optional
              none="No other fund"
              value={toFundId}
              onChange={setToFundId}
              options={funds
                .filter(({ id, currency }) => id !== fund.id && currency === fund.currency)
                .map(({ id, name }) => ({ value: id, label: name }))}
            />
          )}
        </WhenLoaded>
      )}
      <TextField
        form={form}
        id="note"
        label={charge ? 'What it is for' : 'Note'}
        optional={!charge}
        hint={
          charge
            ? "It shows on the donor's statement as what this charge is for. Leave out names and personal details."
            : 'Leave out names and personal details.'
        }
        rows={3}
        value={note}
        onChange={setNote}
      />
      {on !== null && (
        <InBalance
          what="entry"
          funds={[
            { id: fund.id, name: fund.name, latestFigure: fund.left?.asAt ?? null },
            ...paidTo,
          ]}
          on={on}
        />
      )}
    </FormDialog>
  );
}

/** What an entry is, with the rule and the days of a charge, the other fund and the note. */
function What({ entry, currency }: { entry: EntryRow; currency: string }) {
  const { charge, otherFund } = entry;
  return (
    <span className="block min-w-56 whitespace-normal wrap-anywhere">
      {entryLabel(entry.kind)}
      {entry.leftOut && (
        <>
          {' '}
          <Tag tone="warning">Not in the accounts yet</Tag>
        </>
      )}
      <span className="block text-sm font-normal text-muted">
        {charge !== null && (
          <span className="block">
            {charge.name}, for {daysWords(charge)}
            {charge.workedMinor !== entry.amountMinor &&
              `. It was worked out as ${money(charge.workedMinor, currency)}`}
          </span>
        )}
        {otherFund !== null && (
          <span className="block">
            {entry.kind === 'charge_in' ? 'From ' : 'Paid to '}
            <Link to={fundPath(otherFund.id)}>{otherFund.name}</Link>
          </span>
        )}
        {entry.note !== '' && <LongText label="this note">{entry.note}</LongText>}
        {entry.addedBy !== null && <span className="block">Added by {entry.addedBy}</span>}
      </span>
    </span>
  );
}

const readEntries = again(loadEntries);

/** What was charged to a fund and what its investments did, each on its day. */
export function EntriesPanel({
  fund,
  action,
  readAgain,
  onChanged,
}: {
  fund: Fund;
  action: Action;
  /** Counts the changes to the balances, which say what the accounts do not have yet. */
  readAgain: number;
  /** What is left, how the balances compare and what is due have changed too. */
  onChanged: () => void;
}) {
  const canManage = useCan('funds.funds.manage');
  const [adding, setAdding] = useState(false);
  const { state, retry, keep } = useKept(readEntries, `${fund.id}/${String(readAgain)}`);
  const changed = (list: EntryList, words: string) => {
    keep(list);
    action.say(words);
    onChanged();
  };
  const columnsFor = ({ currency, entries }: EntryList): readonly Column<EntryRow>[] => [
    { key: 'on', header: 'Day', cell: (entry) => formatDate(entry.on) },
    {
      key: 'what',
      header: 'What',
      rowHeader: true,
      cell: (entry) => <What entry={entry} currency={currency} />,
    },
    {
      key: 'amount',
      header: 'Amount in or out',
      align: 'end',
      cell: (entry) => entrySum(entry, currency),
    },
    // A fund that stopped keeping capital still has what was recorded while it did.
    ...(fund.keepsCapital ||
    entries.some(({ kind, onCapital }) => onCapital || kind === 'release' || kind === 'keep')
      ? [{ key: 'part', header: 'Capital or to spend', cell: entryPart }]
      : []),
    ...(canManage
      ? [
          {
            key: 'out',
            header: 'Take out',
            cell: (entry: EntryRow) => {
              if (entry.kind === 'charge_in') {
                return <None words="Take it out on the fund it was taken from" />;
              }
              const words = entryWords(entry, currency);
              const due = entry.charge !== null;
              return (
                <ConfirmButton
                  label="Take out"
                  about={words}
                  title="Take out this entry?"
                  detail={
                    due
                      ? `${words}. It becomes due again on the Charges page, for the same days.`
                      : `${words}. Do this if it was recorded wrongly. What is left is worked out again without it.`
                  }
                  submit="Take it out"
                  action={() => removeEntry(fund.id, entry.id)}
                  onDone={(list) => {
                    changed(list, due ? 'Charge taken out. It is due again.' : 'Entry taken out.');
                  }}
                />
              );
            },
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Charges and investments"
      actions={
        canManage &&
        fund.closedAt === null && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Record an entry
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        What no gift or award tells Fairfold of. Charges due on the{' '}
        <Link to={CHARGES_PATH}>Charges page</Link> show here once you take them.
      </p>
      <WhenLoaded state={state} label="Loading charges and investments" retry={retry}>
        {(list) => (
          <>
            <DataTable
              caption="Charges, investment changes and moves of capital, latest first"
              captionHidden
              columns={columnsFor(list)}
              rows={list.entries}
              rowKey={(entry) => entry.id}
              empty={<p className="text-body text-muted">Nothing has been recorded yet.</p>}
            />
            {canManage && list.entries.some(({ kind }) => kind === 'charge_in') && (
              <p className="text-body text-muted">
                To take out a charge paid in from another fund, open that fund.
              </p>
            )}
          </>
        )}
      </WhenLoaded>
      {adding && (
        <EntryDialog
          fund={fund}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(list) => {
            setAdding(false);
            changed(list, 'Entry recorded.');
          }}
        />
      )}
    </Panel>
  );
}
