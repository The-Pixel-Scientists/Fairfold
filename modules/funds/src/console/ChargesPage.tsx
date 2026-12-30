// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Charges for looking after funds (ADR 0133): what is due, each worked out
// in a line that can be checked on paper, and the organisation's own charges.
// Nothing is taken until a member has ticked it and said yes.

import {
  AmountField,
  amountOf,
  Button,
  Checkbox,
  ChoiceField,
  ConfirmButton,
  CurrencyInput,
  DataTable,
  DateField,
  ErrorSummary,
  FormDialog,
  FormField,
  Link,
  minorOf,
  Notice,
  PageHeader,
  Panel,
  refuse,
  Tag,
  Textarea,
  TextField,
  useAction,
  useBaseCurrency,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { refuseFields } from '@pixel-scientists/ui/tool';
import { ProblemError } from '@pixel-scientists/domain/api';
import { currencyName, plainNumber } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import {
  chargeBases,
  chargeBasisLabels,
  chargeEvery,
  chargeEveryLabels,
  chargeMeasureLabels,
  chargeMeasures,
  fundsMessages,
  MAX_CHARGES_AT_ONCE,
  MAX_RATE,
  rateWords,
} from '../contracts/index.ts';
import type {
  ChargeBasis,
  ChargeEvery,
  ChargeRule,
  ChargeRuleList,
  DueCharge,
  DueChargeList,
  TakeCharges,
} from '../contracts/index.ts';
import {
  changeChargeRule,
  createChargeRule,
  loadChargeRules,
  loadDueCharges,
  takeDueCharges,
} from './loaders.ts';
import { FundSections, FundsScreen, None } from './parts.tsx';
import { fundPath, FUNDS_PATH } from './paths.ts';
import { count, daysWords, formatDate, money, ruleWords } from './words.ts';

const TITLE = 'Charges for looking after funds';

const load = async () => {
  const [due, rules] = await Promise.all([loadDueCharges(''), loadChargeRules()]);
  return { due, rules };
};

const yearParts: Readonly<Record<ChargeEvery, string>> = {
  month: 'a twelfth of a year',
  quarter: 'a quarter of a year',
  half_year: 'half a year',
  year: 'a year',
};

/** How a charge was worked out, for a person to check on paper: "1.5% of £113,700 for a quarter of a year". */
export function workedWords({
  rule,
  baseMinor,
  currency,
}: Pick<DueCharge, 'rule' | 'baseMinor' | 'currency'>): string {
  if (rule.basis === 'set') {
    return `${money(rule.amountMinor ?? 0, currency)} a year, for ${yearParts[rule.every]}`;
  }
  if (baseMinor === null || rule.rate === null) return '';
  const share = `${rateWords(rule.rate)} of ${money(baseMinor, currency)}`;
  return rule.basis === 'gifts'
    ? `${share} in gifts${rule.countsGiftAid ? ' and Gift Aid' : ''}`
    : `${share} for ${yearParts[rule.every]}`;
}

/** A charge that is due, by the fund's charge and its first day. It names the row's fields too. */
const keyOf = ({ fundChargeId, from }: Pick<DueCharge, 'fundChargeId' | 'from'>) =>
  `${fundChargeId}-${from}`;

const amountId = (key: string) => `amount-${key}`;
const noteId = (key: string) => `note-${key}`;

/** What the member has done to one row. */
interface Choice {
  readonly ticked: boolean;
  /** What CurrencyInput holds. */
  readonly amount: unknown;
  readonly note: string;
}

const untouched = ({ workedMinor, currency }: DueCharge): Choice => ({
  ticked: false,
  amount: amountOf(workedMinor, currency),
  note: '',
});

/** A charge that has been worked out, so it can be taken. */
type Worked = DueCharge & { readonly workedMinor: number };

const isWorked = (charge: DueCharge): charge is Worked => charge.workedMinor !== null;

/** The sum for each currency, in the order each first shows. Amounts are never added across them. */
export function totalsIn(
  amounts: readonly { readonly currency: string; readonly amountMinor: number }[],
): string {
  const sums = new Map<string, number>();
  for (const { currency, amountMinor } of amounts) {
    sums.set(currency, (sums.get(currency) ?? 0) + amountMinor);
  }
  return [...sums].map(([currency, sum]) => money(sum, currency)).join(' and ');
}

/** Asks once more, with the total, and takes them. */
function TakeDialog({
  body,
  total,
  onClose,
  onTaken,
  onChanged,
}: {
  body: TakeCharges;
  total: string;
  onClose: () => void;
  onTaken: (due: DueChargeList, taken: number) => void;
  /** What is due is no longer what the page showed. */
  onChanged: (detail: string) => Promise<void>;
}) {
  const form = useSubmit([], async () => {
    try {
      const { taken, today, due } = await takeDueCharges(body);
      onTaken({ today, due }, taken);
    } catch (error) {
      if (!(error instanceof ProblemError) || error.status !== 409) throw error;
      await onChanged(error.detail);
    }
  });
  return (
    <FormDialog
      title={`Take ${count(body.charges.length, 'charge')}?`}
      description={`This takes ${total} from the funds, dated ${formatDate(body.on)}. Nothing is sent to your accounts, so your finance team posts it there too.`}
      submit="Take these charges"
      form={form}
      onClose={onClose}
    />
  );
}

/** Charges dated in a balance's own days are taken to be in it already, so the page says which. */
function InBalance({ charges, on }: { charges: readonly DueCharge[]; on: string }) {
  const funds = new Map(
    charges
      .filter(({ latestFigure }) => latestFigure !== null && on <= latestFigure)
      .map((charge) => [charge.fund.id, charge]),
  );
  if (funds.size === 0) return null;
  return (
    <Notice tone="warning" title="A newer balance will be taken to have these charges in it">
      <p>
        These funds have a balance from your accounts for the day you chose or later. That balance
        is taken to have the charge in it already, so what is left will not go down. If your
        accounts did not have the charge yet, take the balance out on the fund's page after this.
        Then add it again and tick the charge as one it does not have.
      </p>
      <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
        {[...funds.values()].map(({ fund, latestFigure }) => (
          <li key={fund.id}>
            <Link to={fundPath(fund.id)}>{fund.name}</Link>
            {latestFigure !== null && `, balance for ${formatDate(latestFigure)}`}
          </li>
        ))}
      </ul>
    </Notice>
  );
}

function DueNow({ loaded, action }: { loaded: DueChargeList; action: Action }) {
  const canManage = useCan('funds.funds.manage');
  const [{ today, due }, setDue] = useState(loaded);
  const [choices, setChoices] = useState<ReadonlyMap<string, Choice>>(new Map());
  const [on, setOn] = useState<string | null>(loaded.today);
  const [asking, setAsking] = useState<TakeCharges | null>(null);
  const [changed, setChanged] = useState('');

  const choiceOf = (charge: DueCharge) => choices.get(keyOf(charge)) ?? untouched(charge);
  const choose = (some: readonly DueCharge[], change: Partial<Choice>) => {
    setChoices((now) => {
      const next = new Map(now);
      for (const charge of some) {
        const key = keyOf(charge);
        next.set(key, { ...(now.get(key) ?? untouched(charge)), ...change });
      }
      return next;
    });
  };
  const isChanged = (charge: DueCharge) => minorOf(choiceOf(charge).amount) !== charge.workedMinor;

  const takeable = due.filter(isWorked);
  const ticked = takeable.filter((charge) => choiceOf(charge).ticked);
  const total = totalsIn(
    ticked.map((charge) => ({
      currency: charge.currency,
      amountMinor: minorOf(choiceOf(charge).amount) ?? 0,
    })),
  );

  const fields = [
    'takenOn',
    ...ticked.flatMap((charge) => [amountId(keyOf(charge)), noteId(keyOf(charge))]),
  ];
  const form = useSubmit(fields, () => {
    setChanged('');
    if (ticked.length === 0) refuse('charges', fundsMessages.chargeSome);
    if (ticked.length > MAX_CHARGES_AT_ONCE) refuse('charges', fundsMessages.chargeLimit);
    const problems: { field: string; message: string }[] = [];
    const day = on ?? '';
    if (day === '' || day > today || ticked.some(({ to }) => day < to)) {
      problems.push({ field: 'takenOn', message: fundsMessages.chargeOn });
    }
    const charges = ticked.map((charge) => {
      const { amount, note } = choiceOf(charge);
      const { fundChargeId, from, workedMinor } = charge;
      const amountMinor = minorOf(amount);
      if (amountMinor === null) {
        problems.push({ field: amountId(keyOf(charge)), message: fundsMessages.figureAmount });
      } else if (isChanged(charge) && note.trim() === '') {
        problems.push({ field: noteId(keyOf(charge)), message: fundsMessages.chargeNote });
      }
      return {
        fundChargeId,
        from,
        workedMinor,
        amountMinor: amountMinor ?? 0,
        note: isChanged(charge) ? note : '',
      };
    });
    refuseFields(problems);
    setAsking({ on: day, charges });
    return Promise.resolve();
  });

  /** Shows what is due now, and keeps what was ticked and typed on each row that is still the same. */
  const reload = async (detail: string) => {
    const now = await loadDueCharges('');
    const same = new Set(
      now.due
        .filter((charge) =>
          due.some((was) => keyOf(was) === keyOf(charge) && was.workedMinor === charge.workedMinor),
        )
        .map(keyOf),
    );
    setChoices((all) => new Map([...all].filter(([key]) => same.has(key))));
    setDue(now);
    setAsking(null);
    setChanged(detail);
  };

  const columns: readonly Column<DueCharge>[] = [
    // Not the table's own selection: that leaves Tab to one row at a time, and every row here has boxes to fill in.
    ...(canManage
      ? [
          {
            key: 'take',
            header:
              takeable.length === 0 ? (
                'Take'
              ) : (
                <Checkbox
                  label="Tick every charge that can be taken"
                  labelHidden
                  checked={ticked.length === takeable.length}
                  indeterminate={ticked.length > 0 && ticked.length < takeable.length}
                  onCheckedChange={(all) => {
                    choose(takeable, { ticked: all });
                  }}
                />
              ),
            cell: (charge: DueCharge) =>
              isWorked(charge) ? (
                <Checkbox
                  label={`Take ${charge.rule.name} from ${charge.fund.name} for ${daysWords(charge)}`}
                  labelHidden
                  checked={choiceOf(charge).ticked}
                  onCheckedChange={(tick) => {
                    choose([charge], { ticked: tick });
                  }}
                />
              ) : (
                <None words="It cannot be taken yet" />
              ),
          },
        ]
      : []),
    {
      key: 'fund',
      header: 'Fund',
      rowHeader: true,
      cell: ({ fund, rule }) => (
        <span className="block min-w-36 whitespace-normal wrap-anywhere">
          <Link to={fundPath(fund.id)}>{fund.name}</Link>
          <span className="block text-sm font-normal text-muted">{rule.name}</span>
        </span>
      ),
    },
    {
      key: 'days',
      header: 'For the days',
      cell: (charge) => (
        <span className="block min-w-32 whitespace-normal wrap-anywhere">{daysWords(charge)}</span>
      ),
    },
    {
      key: 'worked',
      header: 'How it is worked out',
      cell: (charge) => (
        <span className="block min-w-48 whitespace-normal wrap-anywhere">
          {isWorked(charge) ? (
            <>
              {workedWords(charge)}
              {charge.rule.measured !== null && (
                <span className="block text-sm text-muted">
                  {chargeMeasureLabels[charge.rule.measured]}
                </span>
              )}
              {charge.givenBack !== null && (
                <span className="block text-sm">
                  {money(charge.givenBack.giftsMinor, charge.currency)} more was given back than
                  came in. If you charged for those gifts, that charge was{' '}
                  {money(charge.givenBack.chargeMinor, charge.currency)}, and it is still in the
                  fund&rsquo;s figures. To give it back, take it out on the{' '}
                  <Link to={fundPath(charge.fund.id)}>
                    fund&rsquo;s page<span className="sr-only"> for {charge.fund.name}</span>
                  </Link>
                  , then take it again for less.
                </span>
              )}
            </>
          ) : (
            <>
              There is nothing to work it out from yet.{' '}
              <Link to={fundPath(charge.fund.id)}>
                Add a balance first
                <span className="sr-only"> for {charge.fund.name}</span>
              </Link>
            </>
          )}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: canManage ? 'start' : 'end',
      cell: (charge) => {
        if (!isWorked(charge)) return <None words="Not worked out" />;
        if (!canManage) return money(charge.workedMinor, charge.currency);
        const key = keyOf(charge);
        const { amount, note } = choiceOf(charge);
        const about = (
          <span className="sr-only">
            {' '}
            for {charge.fund.name}, {charge.rule.name}, from {formatDate(charge.from)}
          </span>
        );
        return (
          <div className="flex w-56 min-w-56 flex-col gap-2 whitespace-normal wrap-anywhere">
            <FormField
              id={amountId(key)}
              label={<>Amount{about}</>}
              error={form.errorFor(amountId(key))}
            >
              <CurrencyInput
                value={amount}
                currency={charge.currency}
                onChange={(typed) => {
                  choose([charge], { amount: typed });
                }}
              />
            </FormField>
            {isChanged(charge) && (
              <FormField
                id={noteId(key)}
                label={<>Why it is different{about}</>}
                hint={`Worked out as ${money(charge.workedMinor, charge.currency)}.`}
                error={form.errorFor(noteId(key))}
              >
                <Textarea
                  rows={2}
                  value={note}
                  onChange={(event) => {
                    choose([charge], { note: event.currentTarget.value });
                  }}
                />
              </FormField>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <Panel title="Due now">
      <p className="text-body text-muted">
        A charge is due once the days it is for are over. Tick the ones to take. Nothing is sent to
        your accounts, so your finance team posts them there too.
      </p>
      {changed !== '' && (
        <div role="alert">
          <Notice tone="warning" title="Nothing was taken">
            {changed}
          </Notice>
        </div>
      )}
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <DataTable
          caption="Charges that are due, by fund"
          captionHidden
          columns={columns}
          rows={due}
          rowKey={keyOf}
          empty={<p className="text-body text-muted">No charges are due.</p>}
        />
        {canManage && takeable.length > 0 && (
          <>
            <div className="flex">
              <DateField
                form={form}
                id="takenOn"
                label="Taken on"
                hint="The day the charges leave the funds, on or after the last day each is for."
                value={on}
                onChange={setOn}
              />
            </div>
            {on !== null && <InBalance charges={ticked} on={on} />}
            <p role="status" className="text-body font-medium text-ink">
              {ticked.length === 0
                ? 'No charges ticked.'
                : `${count(ticked.length, 'charge')} ticked, ${total} in all.`}
            </p>
            <div>
              <Button type="submit" variant="primary">
                Take these charges
              </Button>
            </div>
          </>
        )}
      </form>
      {asking !== null && (
        <TakeDialog
          body={asking}
          total={total}
          onClose={() => {
            setAsking(null);
          }}
          onTaken={(now, taken) => {
            setAsking(null);
            setDue(now);
            setChoices(new Map());
            action.say(
              `${count(taken, 'charge')} taken, ${total} in all. Your finance team posts ${taken === 1 ? 'it' : 'them'} to your accounts.`,
            );
          }}
          onChanged={reload}
        />
      )}
    </Panel>
  );
}

/** "1.5" or "1.5%" in hundredths of a per cent, or null for anything that is not from 0.01 to 100 with up to two decimal places. */
export function rateOf(typed: string): number | null {
  const plain = plainNumber(typed.trim().replace(/\s*%$/, ''));
  const [, whole, fraction = ''] = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(plain ?? '') ?? [];
  if (whole === undefined) return null;
  const rate = Number(whole + fraction.padEnd(2, '0'));
  return rate >= 1 && rate <= MAX_RATE ? rate : null;
}

const ruleFields = [
  'name',
  'currency',
  'basis',
  'rate',
  'amountMinor',
  'measured',
  'every',
  'toFundId',
];

const choicesOf = <T extends string>(values: readonly T[], labels: Readonly<Record<T, string>>) =>
  values.map((value) => ({ value, label: labels[value] }));

function AddRuleDialog({
  list,
  onClose,
  onSaved,
}: {
  list: ChargeRuleList;
  onClose: () => void;
  onSaved: (list: ChargeRuleList) => void;
}) {
  const base = useBaseCurrency();
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState<string>(
    list.currencies.find((each) => each === base) ?? list.currencies[0] ?? base,
  );
  const [basis, setBasis] = useState<ChargeBasis>('held');
  const [rate, setRate] = useState('');
  const [amount, setAmount] = useState<unknown>(null);
  const [measured, setMeasured] = useState('');
  const [countsGiftAid, setCountsGiftAid] = useState(false);
  const [every, setEvery] = useState('');
  const [fromCapital, setFromCapital] = useState(false);
  const [toFundId, setToFundId] = useState('');
  const form = useSubmit(ruleFields, async () => {
    onSaved(
      await createChargeRule({
        name: name.trim() === '' ? refuse('name', fundsMessages.chargeName) : name,
        currency:
          list.currencies.find((each) => each === currency) ??
          refuse('currency', fundsMessages.chargeRule),
        basis,
        rate: basis === 'set' ? null : (rateOf(rate) ?? refuse('rate', fundsMessages.chargeRate)),
        amountMinor:
          basis === 'set' ? (minorOf(amount) ?? refuse('amountMinor', fundsMessages.amount)) : null,
        measured:
          basis === 'held'
            ? (chargeMeasures.find((each) => each === measured) ??
              refuse('measured', fundsMessages.chargeMeasured))
            : null,
        countsGiftAid: basis === 'gifts' && countsGiftAid,
        every:
          chargeEvery.find((each) => each === every) ?? refuse('every', fundsMessages.chargeEvery),
        fromCapital,
        toFundId: toFundId === '' ? null : toFundId,
      }),
    );
  });
  const funds = list.funds.filter((fund) => fund.currency === currency);
  return (
    <FormDialog
      title="Add a charge"
      description="How it works never changes once it is added, so a charge already taken can always be explained. For another rate, archive it and add a new one."
      submit="Add charge"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="name"
        label="Name"
        hint="Such as Administration."
        value={name}
        onChange={setName}
      />
      {list.currencies.length > 1 && (
        <ChoiceField
          form={form}
          id="currency"
          label="Currency"
          hint="It can be put on funds in this currency."
          value={currency}
          onChange={(chosen) => {
            setCurrency(chosen);
            // An amount and a fund belong to the currency they were chosen in.
            setAmount(null);
            setToFundId('');
          }}
          options={list.currencies.map((each) => ({ value: each, label: currencyName(each) }))}
        />
      )}
      <ChoiceField
        form={form}
        id="basis"
        label="Worked out from"
        value={basis}
        onChange={(chosen) => {
          setBasis(chargeBases.find((each) => each === chosen) ?? 'held');
        }}
        options={choicesOf(chargeBases, chargeBasisLabels)}
      />
      {basis === 'set' ? (
        <AmountField
          key={currency}
          form={form}
          id="amountMinor"
          label="Sum for a year"
          hint="It is split evenly if you charge more often than once a year."
          value={amount}
          onChange={setAmount}
          currency={currency}
        />
      ) : (
        <TextField
          form={form}
          id="rate"
          label={basis === 'held' ? 'Share for a year, as a percentage' : 'Share, as a percentage'}
          hint="Such as 1.5 for 1.5%, with up to two decimal places."
          className="max-w-32"
          value={rate}
          onChange={setRate}
        />
      )}
      {basis === 'held' && (
        <ChoiceField
          form={form}
          id="measured"
          label="Which day it is measured on"
          value={measured}
          onChange={setMeasured}
          none="Choose one"
          options={choicesOf(chargeMeasures, chargeMeasureLabels)}
        />
      )}
      {basis === 'gifts' && (
        <Checkbox
          label="Count Gift Aid as well as the gifts"
          checked={countsGiftAid}
          onCheckedChange={setCountsGiftAid}
        />
      )}
      <ChoiceField
        form={form}
        id="every"
        label="How often"
        value={every}
        onChange={setEvery}
        none="Choose one"
        options={choicesOf(chargeEvery, chargeEveryLabels)}
      />
      <Checkbox
        label="Take it from the capital, in a fund that keeps some"
        checked={fromCapital}
        onCheckedChange={setFromCapital}
      />
      <ChoiceField
        form={form}
        id="toFundId"
        label="Paid to"
        optional
        hint="A fund of yours that the charge goes into, such as the one that pays your running costs."
        value={toFundId}
        onChange={setToFundId}
        none="No other fund"
        options={funds.map(({ id, name: label }) => ({ value: id, label }))}
      />
    </FormDialog>
  );
}

function RenameDialog({
  rule,
  onClose,
  onSaved,
}: {
  rule: ChargeRule;
  onClose: () => void;
  onSaved: (list: ChargeRuleList) => void;
}) {
  const [name, setName] = useState(rule.name);
  const form = useSubmit(['name'], async () => {
    if (name.trim() === '') refuse('name', fundsMessages.chargeName);
    onSaved(await changeChargeRule(rule.id, { name, archived: rule.archived }));
  });
  return (
    <FormDialog title={`Rename ${rule.name}`} submit="Save name" form={form} onClose={onClose}>
      <TextField form={form} id="name" label="Name" value={name} onChange={setName} />
    </FormDialog>
  );
}

function Rules({ loaded, action }: { loaded: ChargeRuleList; action: Action }) {
  const canManage = useCan('funds.funds.manage');
  const [list, setList] = useState(loaded);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<ChargeRule | null>(null);
  const columns: readonly Column<ChargeRule>[] = [
    {
      key: 'name',
      header: 'Charge',
      rowHeader: true,
      cell: (rule) => (
        <span className="block min-w-36 whitespace-normal wrap-anywhere">
          {rule.name} {rule.archived && <Tag tone="neutral">Archived</Tag>}
        </span>
      ),
    },
    {
      key: 'works',
      header: 'How it works',
      cell: (rule) => (
        <span className="block min-w-60 whitespace-normal wrap-anywhere">{ruleWords(rule)}</span>
      ),
    },
    { key: 'funds', header: 'Charged on', cell: (rule) => count(rule.funds, 'fund') },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (rule: ChargeRule) => (
              <span className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    setRenaming(rule);
                  }}
                >
                  Rename<span className="sr-only"> {rule.name}</span>
                </Button>
                {rule.archived ? (
                  <Button
                    onClick={() =>
                      void action.run(
                        () => changeChargeRule(rule.id, { name: rule.name, archived: false }),
                        (saved) => {
                          setList(saved);
                          return `${rule.name} can be put on funds again.`;
                        },
                      )
                    }
                  >
                    Bring back<span className="sr-only"> {rule.name}</span>
                  </Button>
                ) : (
                  <ConfirmButton
                    label="Archive"
                    about={rule.name}
                    title={`Archive ${rule.name}?`}
                    detail={
                      rule.funds === 0
                        ? 'It can no longer be put on a fund. You can bring it back.'
                        : `It can no longer be put on a fund. ${rule.funds === 1 ? '1 fund goes' : `${count(rule.funds, 'fund')} go`} on being charged it until you end it on the fund's page. You can bring it back.`
                    }
                    submit="Archive it"
                    tone="primary"
                    variant="secondary"
                    action={() => changeChargeRule(rule.id, { name: rule.name, archived: true })}
                    onDone={(saved) => {
                      setList(saved);
                      action.say(`${rule.name} archived.`);
                    }}
                  />
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Your charges"
      actions={
        canManage && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add a charge
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        Add each charge here, then put a fund under it on the fund's own page. A charge's rate never
        changes once it is added, so one already taken can always be explained. For another rate,
        archive it and add a new one.
      </p>
      <DataTable
        caption="Your charges for looking after funds"
        captionHidden
        columns={columns}
        rows={list.rules}
        rowKey={(rule) => rule.id}
        empty={<p className="text-body text-muted">No charges have been added yet.</p>}
      />
      {adding && (
        <AddRuleDialog
          list={list}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(saved) => {
            setAdding(false);
            setList(saved);
            action.say("Charge added. Put funds under it on each fund's own page.");
          }}
        />
      )}
      {renaming !== null && (
        <RenameDialog
          rule={renaming}
          onClose={() => {
            setRenaming(null);
          }}
          onSaved={(saved) => {
            setRenaming(null);
            setList(saved);
            action.say('Name saved.');
          }}
        />
      )}
    </Panel>
  );
}

function Charges({ loaded }: { loaded: Awaited<ReturnType<typeof load>> }) {
  const action = useAction();
  return (
    <>
      {action.said}
      <DueNow loaded={loaded.due} action={action} />
      <Rules loaded={loaded.rules} action={action} />
    </>
  );
}

/** What is due to be charged for looking after funds, and the organisation's own charges. */
export default function ChargesPage() {
  const { state, retry } = useLoad(load);
  return (
    <FundsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What you charge funds for looking after them. Fairfold works out what is due, and nothing is taken until you have checked it. Your accounts stay the official record."
        breadcrumbs={[{ label: 'Fund Accounting', to: FUNDS_PATH }, { label: 'Charges' }]}
      >
        <FundSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading charges" retry={retry}>
        {(loaded) => <Charges loaded={loaded} />}
      </WhenLoaded>
    </FundsScreen>
  );
}
