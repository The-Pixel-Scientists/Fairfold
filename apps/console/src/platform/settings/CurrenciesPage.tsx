// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Currencies (#144): the funder's base currency, the currencies its rounds
// award in, and the exchange rates that turn every amount into the base for
// totals. A rate is kept for good once recorded; a newer one takes over from
// the day it takes effect, so history reads as it was.

import { call } from '@pixel-scientists/domain/api';
import {
  dateFormatOf,
  currencies,
  currencyName,
  getCurrencySettings,
  listExchangeRates,
  messages,
  recordExchangeRate,
  updateCurrencySettings,
  type Currency,
  type CurrencySettings,
  type ExchangeRate,
  type ExchangeRateList,
} from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  DateInput,
  FormField,
  Input,
  Select,
  asProblem,
  useCan,
  type Column,
} from '@pixel-scientists/ui';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

const day = (date: string): string =>
  dateFormatOf({
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));

/** "1 EUR = 0.8512 GBP". */
const rateWords = (rate: ExchangeRate): string => `1 ${rate.currency} = ${rate.rate} ${rate.base}`;

/** What went wrong, by field where the API says which, as `rate` for `body.rate`. */
interface Problems {
  readonly fields: Readonly<Record<string, string>>;
  readonly form: string | null;
}

const NO_PROBLEMS: Problems = { fields: {}, form: null };

function problemsOf(error: unknown, shown: readonly string[]): Problems {
  const problem = asProblem(error);
  if (problem === null) return { fields: {}, form: messages.serviceFailed };
  const named = problem.errors.map(
    ({ field, message }) => [field.replace(/^body\./, ''), message] as const,
  );
  const elsewhere = named.filter(([field]) => !shown.includes(field)).map(([, message]) => message);
  return {
    fields: Object.fromEntries(named.filter(([field]) => shown.includes(field))),
    form: named.length === 0 ? problem.detail : elsewhere.length === 0 ? null : elsewhere.join(' '),
  };
}

const loadSettings = () => call(getCurrencySettings, {});

/** Each currency is a line of its own, so that two people adding different ones keep both. */
const linesOf = (codes: readonly string[]) => codes.map((key) => ({ key }));

const saveCurrencies = keepingOthers<
  CurrencySettings,
  { base: string; awards: readonly { readonly key: string }[] }
>({
  load: loadSettings,
  input: ({ base, awardCurrencies }) => ({ base, awards: linesOf(awardCurrencies) }),
  send: ({ base, awards }, options) =>
    call(
      updateCurrencySettings,
      {
        body: {
          base: base as Currency,
          // The base is always one they award in, whoever chose it.
          awardCurrencies: [
            base,
            ...awards.map(({ key }) => key).filter((code) => code !== base),
          ] as Currency[],
        },
      },
      options,
    ),
});

function CurrencyChoices({ initial, onSaved }: { initial: CurrencySettings; onSaved: () => void }) {
  const [saved, setSaved] = useState(initial);
  const [base, setBase] = useState(initial.base);
  const [chosen, setChosen] = useState<readonly string[]>(initial.awardCurrencies);
  const [adding, setAdding] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState('');

  const others = chosen.filter((code) => code !== base);
  const addable = currencies.filter((code) => code !== base && !chosen.includes(code));

  async function save() {
    if (pending) return;
    setPending(true);
    setProblem(null);
    setDone('');
    try {
      const answer = await saveCurrencies(saved, { base, awards: linesOf([base, ...others]) });
      setSaved(answer);
      setBase(answer.base);
      setChosen(answer.awardCurrencies);
      setDone('Currencies saved.');
      onSaved();
    } catch (error) {
      setProblem(problemsOf(error, []).form);
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsCard title="Currencies you award in">
      <p className="text-body text-muted">
        Each round is in one currency, chosen when it is set up. Totals across rounds, payments and
        reports are shown in your base currency, using the exchange rates below.
      </p>
      <FormField
        id="base"
        label="Base currency"
        hint={
          saved.baseFixed
            ? 'Payments have been asked for in this currency, so it can no longer change.'
            : 'The currency your accounts are kept in. It is fixed once the first payment is asked for.'
        }
      >
        <Select
          value={base}
          disabled={saved.baseFixed}
          onChange={(event) => {
            setBase(event.currentTarget.value);
          }}
        >
          {currencies.map((code) => (
            <option key={code} value={code}>
              {currencyName(code)}
            </option>
          ))}
        </Select>
      </FormField>
      <div className="flex flex-col gap-2">
        <h3 className="text-body font-medium text-ink">Other currencies</h3>
        {others.length === 0 ? (
          <p className="text-body text-muted">
            None yet. Every round awards in {base} until you add another.
          </p>
        ) : (
          <ul role="list" className="flex flex-col divide-y divide-divider">
            {others.map((code) => (
              <li key={code} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="text-body text-ink">{currencyName(code as Currency)}</span>
                <Button
                  onClick={() => {
                    setChosen((current) => current.filter((found) => found !== code));
                  }}
                >
                  Remove {code}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <FormField id="add-currency" label="Add a currency">
          <Select
            value={adding}
            onChange={(event) => {
              setAdding(event.currentTarget.value);
            }}
          >
            <option value="">Choose a currency</option>
            {addable.map((code) => (
              <option key={code} value={code}>
                {currencyName(code)}
              </option>
            ))}
          </Select>
        </FormField>
        <Button
          aria-disabled={adding === '' || undefined}
          onClick={() => {
            if (adding === '') return;
            setChosen((current) => [...current, adding]);
            setAdding('');
          }}
        >
          Add
        </Button>
      </div>
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          aria-disabled={pending || undefined}
          onClick={() => {
            void save();
          }}
        >
          Save currencies
        </Button>
        <p role="status" className="text-body font-medium text-success">
          {done}
        </p>
      </div>
    </SettingsCard>
  );
}

const historyColumns: readonly Column<ExchangeRate>[] = [
  { key: 'rate', header: 'Rate', rowHeader: true, cell: rateWords },
  { key: 'from', header: 'From', cell: (rate) => day(rate.effectiveOn) },
  { key: 'by', header: 'Recorded by', cell: (rate) => rate.recordedBy },
];

function Rates({ initial }: { initial: ExchangeRateList }) {
  const canChoose = useCan('platform.settings.manage');
  const [list, setList] = useState(initial);
  const waiting = list.current.filter(({ rate }) => rate === null).map(({ currency }) => currency);
  const [currency, setCurrency] = useState(waiting[0] ?? list.current[0]?.currency ?? '');
  const [rate, setRate] = useState('');
  const [effectiveOn, setEffectiveOn] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [problems, setProblems] = useState(NO_PROBLEMS);
  const [done, setDone] = useState('');

  async function record() {
    if (pending) return;
    setPending(true);
    setProblems(NO_PROBLEMS);
    setDone('');
    try {
      const saved = await call(recordExchangeRate, {
        body: {
          currency: currency as Currency,
          rate: rate.trim(),
          effectiveOn: effectiveOn ?? '',
        },
      });
      setList(await call(listExchangeRates, {}));
      setRate('');
      setDone(`Recorded ${rateWords(saved)} from ${day(saved.effectiveOn)}.`);
    } catch (error) {
      setProblems(problemsOf(error, ['currency', 'rate', 'effectiveOn']));
    } finally {
      setPending(false);
    }
  }

  if (list.current.length === 0) {
    return (
      <SettingsCard title="Exchange rates">
        <p className="text-body text-muted">
          You award only in {list.base}, so no rates are needed.{' '}
          {canChoose
            ? 'Add another currency above and its rate is asked for here.'
            : 'If an administrator adds another currency, its rate is asked for here.'}
        </p>
      </SettingsCard>
    );
  }

  return (
    <SettingsCard title="Exchange rates">
      <p className="text-body text-muted">
        How many {list.base} one unit of each currency is worth. A payment keeps the rate in use on
        the day it is asked for, so totals already reported never move.
      </p>
      <dl className="grid gap-3 sm:grid-cols-2">
        {list.current.map(({ currency: code, rate: found }) => (
          <div key={code} className="rounded-md border border-divider p-3">
            <dt className="text-body font-medium text-ink">{code}</dt>
            <dd className={found === null ? 'text-body text-danger' : 'text-body text-muted'}>
              {found === null
                ? 'No rate yet: payments in it cannot be sent'
                : `${rateWords(found)}, from ${day(found.effectiveOn)}`}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-4">
        <h3 className="text-body font-medium text-ink">Record a rate</h3>
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          <FormField id="rate-currency" label="Currency" error={problems.fields['currency']}>
            <Select
              value={currency}
              onChange={(event) => {
                setCurrency(event.currentTarget.value);
              }}
            >
              {list.current.map(({ currency: code }) => (
                <option key={code} value={code}>
                  {currencyName(code as Currency)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="rate"
            label={`${list.base} for one ${currency}`}
            hint="Up to 8 decimal places, such as 0.8512."
            error={problems.fields['rate']}
          >
            <Input
              value={rate}
              inputMode="decimal"
              autoComplete="off"
              className="max-w-48"
              onChange={(event) => {
                setRate(event.currentTarget.value);
              }}
            />
          </FormField>
        </div>
        <DateInput
          id="effective-on"
          legend="Takes effect on"
          hint="For example, 1 4 2027. Payments asked for on or after this day use it."
          value={effectiveOn}
          error={problems.fields['effectiveOn']}
          onChange={setEffectiveOn}
        />
        {problems.form !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problems.form}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            aria-disabled={pending || undefined}
            onClick={() => {
              void record();
            }}
          >
            Record rate
          </Button>
          <p role="status" className="text-body font-medium text-success">
            {done}
          </p>
        </div>
      </div>
      {list.history.length > 0 && (
        <DataTable
          caption="Rates recorded, newest first"
          columns={historyColumns}
          rows={list.history}
          rowKey={(found) => found.id}
        />
      )}
    </SettingsCard>
  );
}

const loadRates = () => call(listExchangeRates, {});

function Currencies({ onSaved }: { onSaved: () => void }) {
  const settings = useLoad(loadSettings);
  return (
    <WhenLoaded state={settings.state} label="Loading currencies" retry={settings.retry}>
      {(value) => <CurrencyChoices initial={value} onSaved={onSaved} />}
    </WhenLoaded>
  );
}

function ExchangeRates() {
  const rates = useLoad(loadRates);
  return (
    <WhenLoaded state={rates.state} label="Loading exchange rates" retry={rates.retry}>
      {(value) => <Rates initial={value} />}
    </WhenLoaded>
  );
}

/** The funder's currencies, for whoever may change settings, and its exchange rates, for whoever records them. */
export default function CurrenciesPage() {
  const canChoose = useCan('platform.settings.manage');
  const canRecord = useCan('platform.rates.manage');
  // The rates asked for follow the currencies, so a change there reads them again.
  const [saves, setSaves] = useState(0);
  return (
    <SettingsFrame title="Currencies" or="platform.rates.manage">
      {canChoose && (
        <Currencies
          onSaved={() => {
            setSaves((count) => count + 1);
          }}
        />
      )}
      {canRecord && <ExchangeRates key={saves} />}
    </SettingsFrame>
  );
}
