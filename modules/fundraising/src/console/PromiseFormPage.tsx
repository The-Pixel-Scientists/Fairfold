// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  Button,
  ChoiceField,
  DateField,
  ErrorSummary,
  FormButtons,
  minorOf,
  Notice,
  PageHeader,
  Panel,
  PartyField,
  RadioGroup,
  refuse,
  TextField,
  useCan,
  useLoad,
  useLocation,
  useNavigate,
  useSubmit,
  WhenLoaded,
  wordChoices,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { FoundParty } from '@pixel-scientists/ui';
import { useRef, useState } from 'react';

import {
  frequencies,
  frequencyLabels,
  fundraisingMessages,
  fundraisingRefusals,
  MAX_PLEDGE_DATES,
  promiseKindLabels,
  promiseKinds,
} from '../contracts/index.ts';
import type { Frequency, PromiseInput, PromiseKind } from '../contracts/index.ts';
import { idFrom, loadPromiseForm, savePromise } from './loaders.ts';
import { CampaignField, chosen, CurrencyField, FundField } from './money-fields.tsx';
import { FundraisingScreen, ReadOnly, useParam } from './parts.tsx';
import { FUNDRAISING_PATH, promisePath, PROMISES_PATH } from './paths.ts';
import { money } from './words.ts';

const FIELDS = [
  'donorId',
  'amountMinor',
  'currency',
  'frequency',
  'methodKey',
  'startsOn',
  'endsOn',
  'dates',
  'campaignId',
  'fundId',
  'note',
];

/** A day a pledge is due, as it is being typed. */
interface Due {
  readonly key: number;
  readonly dueOn: string | null;
  readonly amount: unknown;
}

function PledgeDates({
  form,
  dates,
  currency,
  onChange,
}: {
  form: Parameters<typeof DateField>[0]['form'];
  dates: readonly Due[];
  currency: string;
  onChange: (dates: readonly Due[]) => void;
}) {
  const next = useRef(dates.length);
  const total = dates.reduce((sum, { amount }) => sum + (minorOf(amount) ?? 0), 0);
  const problem = form.errorFor('dates');
  const change = (key: number, to: Partial<Due>) => {
    onChange(dates.map((due) => (due.key === key ? { ...due, ...to } : due)));
  };
  return (
    <fieldset id="dates" tabIndex={-1} className="flex flex-col gap-4">
      <legend className="mb-2 text-body font-medium text-ink">When it is due</legend>
      {problem !== undefined && <p className="text-body font-medium text-danger">{problem}</p>}
      {dates.map((due, index) => (
        <div
          key={due.key}
          className="flex flex-wrap items-end gap-4 border-b border-divider pb-4 last:border-0"
        >
          <DateField
            form={form}
            id={`dates-${String(index)}-dueOn`}
            label={`Payment ${String(index + 1)}`}
            value={due.dueOn}
            onChange={(dueOn) => {
              change(due.key, { dueOn });
            }}
          />
          <AmountField
            key={currency}
            form={form}
            id={`dates-${String(index)}-amount`}
            label="Amount"
            value={due.amount}
            onChange={(amount) => {
              change(due.key, { amount });
            }}
            currency={currency}
          />
          {dates.length > 1 && (
            <Button
              variant="quiet"
              onClick={() => {
                onChange(dates.filter(({ key }) => key !== due.key));
              }}
            >
              Take out<span className="sr-only"> payment {String(index + 1)}</span>
            </Button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-4">
        {dates.length < MAX_PLEDGE_DATES && (
          <Button
            onClick={() => {
              next.current += 1;
              onChange([...dates, { key: next.current, dueOn: null, amount: null }]);
            }}
          >
            Add a payment
          </Button>
        )}
        <p role="status" className="text-body text-muted">
          {money(total, currency)} pledged in all
        </p>
      </div>
    </fieldset>
  );
}

type Loaded = Awaited<ReturnType<typeof loadPromiseForm>>;

function PromiseForm({ loaded }: { loaded: Loaded }) {
  const { settings, choices, promise, ask } = loaded;
  const navigate = useNavigate();
  const fixed = (promise?.gifts ?? 0) > 0;
  const [kind, setKind] = useState<PromiseKind>(promise?.kind ?? (ask ? 'pledge' : 'regular'));
  const [donor, setDonor] = useState<FoundParty | null>(
    promise?.donor ?? ask?.party ?? loaded.donor,
  );
  const [currency, setCurrency] = useState<string>(
    promise?.currency ?? ask?.currency ?? choices.base,
  );
  const [amount, setAmount] = useState<unknown>(
    amountOf(promise?.kind === 'regular' ? promise.amountMinor : null, currency),
  );
  const [frequency, setFrequency] = useState<string>(promise?.frequency ?? 'monthly');
  const [methodKey, setMethodKey] = useState(promise?.method.key ?? '');
  const [startsOn, setStartsOn] = useState<string | null>(promise?.startsOn ?? choices.today);
  const [endsOn, setEndsOn] = useState(promise?.endsOn ?? null);
  const [dates, setDates] = useState<readonly Due[]>(() =>
    promise !== null && promise.planned.length > 0
      ? promise.planned.map((date, key) => ({
          key,
          dueOn: date.dueOn,
          amount: amountOf(date.amountMinor, currency),
        }))
      : [{ key: 0, dueOn: null, amount: amountOf(ask?.amountMinor, currency) }],
  );
  const [campaignId, setCampaignId] = useState(promise?.campaign?.id ?? ask?.campaign?.id ?? '');
  const [fundId, setFundId] = useState(promise?.fund?.id ?? ask?.fund?.id ?? '');
  const [note, setNote] = useState(promise?.note ?? '');

  const opened = useOpened(promise);
  const form = useSubmit(FIELDS, async () => {
    if (donor === null) return refuse('donorId', fundraisingMessages.donor);
    const regular = kind === 'regular';
    const planned = regular
      ? []
      : dates.map(({ dueOn, amount: due }) => ({
          dueOn: dueOn ?? refuse('dates', fundraisingMessages.dueOn),
          amountMinor: minorOf(due) ?? refuse('dates', fundraisingMessages.amount),
        }));
    const body: PromiseInput = {
      kind,
      donorId: donor.id,
      amountMinor: regular
        ? (minorOf(amount) ?? refuse('amountMinor', fundraisingMessages.amount))
        : planned.reduce((sum, { amountMinor }) => sum + amountMinor, 0),
      currency: currency as PromiseInput['currency'],
      frequency: regular ? (frequency as Frequency) : null,
      methodKey,
      startsOn: startsOn ?? '',
      endsOn: regular ? endsOn : null,
      dates: planned,
      campaignId: chosen(campaignId),
      fundId: chosen(fundId),
      askId: promise === null ? (ask?.id ?? null) : (promise.ask?.id ?? null),
      note,
    };
    const saved = await opened((options) => savePromise(promise?.id ?? null, body, options));
    navigate(promisePath(saved.id));
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {fixed && (
        <Notice tone="info" title="Some of this is fixed">
          {fundraisingRefusals.promiseGifts} When someone changes what they give each time, stop
          this one and record a new one, so what they gave before still adds up.
        </Notice>
      )}
      <Panel title="The promise">
        <div className="flex flex-col gap-5">
          {promise === null && (
            <RadioGroup
              legend="What they promised"
              name="kind"
              value={kind}
              onValueChange={(value) => {
                setKind(value as PromiseKind);
              }}
              options={promiseKinds.map((each) => ({
                value: each,
                label: promiseKindLabels[each],
                hint:
                  each === 'regular'
                    ? 'The same amount again and again.'
                    : 'A sum of money, in one payment or several on set days.',
              }))}
            />
          )}
          <PartyField
            id="donorId"
            label="Donor"
            party={donor}
            onChange={setDonor}
            error={form.errorFor('donorId')}
          />
          <CurrencyField
            form={form}
            choices={choices}
            value={currency}
            onChange={(value) => {
              setCurrency(value);
              setCampaignId('');
              setAmount(amountOf(minorOf(amount), value));
              setDates(
                dates.map((due) => ({ ...due, amount: amountOf(minorOf(due.amount), value) })),
              );
            }}
          />
          {kind === 'regular' && (
            <>
              <AmountField
                key={currency}
                form={form}
                id="amountMinor"
                label="Amount each time"
                value={amount}
                onChange={setAmount}
                currency={currency}
              />
              <ChoiceField
                form={form}
                id="frequency"
                label="How often"
                value={frequency}
                onChange={setFrequency}
                options={frequencies.map((each) => ({
                  value: each,
                  label: frequencyLabels[each],
                }))}
              />
            </>
          )}
          <ChoiceField
            form={form}
            id="methodKey"
            label="How it will be paid"
            hint="Set it up with your bank or giving website. Nothing is taken from here."
            value={methodKey}
            onChange={setMethodKey}
            options={wordChoices(settings.words.methods, promise?.method)}
            none="Choose how"
          />
          <DateField
            form={form}
            id="startsOn"
            label={kind === 'regular' ? 'First payment' : 'Promised on'}
            value={startsOn}
            onChange={setStartsOn}
          />
          {kind === 'regular' && (
            <DateField
              form={form}
              id="endsOn"
              label="Last day"
              optional
              hint="Leave it empty if it goes on until they stop."
              value={endsOn}
              onChange={setEndsOn}
            />
          )}
          {kind === 'pledge' && (
            <PledgeDates form={form} dates={dates} currency={currency} onChange={setDates} />
          )}
        </div>
      </Panel>
      <Panel title="What it is for">
        <div className="flex flex-col gap-5">
          {ask !== null && (
            <p className="text-body text-ink">Counts towards the ask “{ask.name}”.</p>
          )}
          <CampaignField
            form={form}
            choices={choices}
            current={promise?.campaign ?? ask?.campaign ?? null}
            currency={currency}
            value={campaignId}
            onChange={setCampaignId}
          />
          <FundField
            form={form}
            choices={choices}
            current={promise?.fund ?? ask?.fund ?? null}
            value={fundId}
            onChange={setFundId}
          />
          <TextField
            form={form}
            id="note"
            label="Note"
            optional
            rows={3}
            value={note}
            onChange={setNote}
          />
        </div>
      </Panel>
      <FormButtons
        submit={promise === null ? 'Record promise' : 'Save promise'}
        form={form}
        cancel={promise === null ? PROMISES_PATH : promisePath(promise.id)}
      />
    </form>
  );
}

/** Records a regular gift or a pledge, or changes one. */
export default function PromiseFormPage() {
  const promiseId = useParam('promiseId');
  const { search } = useLocation();
  const key = promiseId === '' ? `/${idFrom(search, 'donor')}/${idFrom(search, 'ask')}` : promiseId;
  const title = promiseId === '' ? 'Record a promise' : 'Change a promise';
  const { state, retry } = useLoad(loadPromiseForm, key);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Regular gifts and pledges', to: PROMISES_PATH },
          ...(promiseId === '' ? [] : [{ label: 'Promise', to: promisePath(promiseId) }]),
          { label: title },
        ]}
      />
      {canGive ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <PromiseForm key={key} loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="regular gifts and pledges" />
      )}
    </FundraisingScreen>
  );
}
