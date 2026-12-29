// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  Checkbox,
  ChoiceField,
  DateField,
  ErrorSummary,
  FormButtons,
  minorOf,
  Notice,
  orNull,
  PageHeader,
  Panel,
  PartyField,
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
import { useState } from 'react';

import {
  benefitLimit,
  GIFT_AID_CURRENCY,
  fundraisingMessages,
  fundraisingRefusals,
  giftAidBarLabels,
  giftAidBars,
  promiseName,
} from '../contracts/index.ts';
import type { GiftAidBar, GiftInput, GiftSource } from '../contracts/index.ts';
import { idFrom, loadGiftForm, loadSources, saveGift } from './loaders.ts';
import { CampaignField, chosen, CurrencyField, FundField } from './money-fields.tsx';
import { FundraisingScreen, ReadOnly, useParam } from './parts.tsx';
import { FUNDRAISING_PATH, giftPath, GIFTS_PATH } from './paths.ts';
import { money } from './words.ts';

const FIELDS = [
  'donorId',
  'receivedOn',
  'amountMinor',
  'currency',
  'methodKey',
  'reference',
  'source',
  'campaignId',
  'fundId',
  'restriction',
  'benefitMinor',
  'giftAidBar',
  'note',
  'another',
];

type Loaded = Awaited<ReturnType<typeof loadGiftForm>>;

/** The one record a gift belongs to, as the choice's value: `promise/` and its id. */
const sourceValue = (source: Pick<GiftSource, 'kind' | 'id'> | null): string =>
  source === null ? '' : `${source.kind}/${source.id}`;

const sourceId = (value: string, kind: GiftSource['kind']): string | null =>
  value.startsWith(`${kind}/`) ? value.slice(kind.length + 1) : null;

/** What a new gift starts from, where the form was opened from a promise, a legacy or an ask. */
function startOf({ gift, promise, legacy, ask, donor }: Loaded) {
  if (gift !== null) {
    return { donor: gift.donor, source: gift.source, of: gift };
  }
  if (promise !== null) {
    const { campaign, fund, currency, method, next, amountMinor, kind } = promise;
    return {
      donor: promise.donor,
      source: { kind: 'promise' as const, id: promise.id, name: promiseName(promise) },
      of: {
        campaign,
        fund,
        currency,
        method,
        amountMinor: next?.amountMinor ?? (kind === 'regular' ? amountMinor : null),
      },
    };
  }
  if (legacy !== null) {
    const { campaign, fund, currency } = legacy;
    return {
      donor: null,
      source: { kind: 'legacy' as const, id: legacy.id, name: legacy.estateName },
      of: { campaign, fund, currency, method: null, amountMinor: null },
    };
  }
  if (ask !== null) {
    const { campaign, fund, currency } = ask;
    return {
      donor: ask.party,
      source: { kind: 'ask' as const, id: ask.id, name: ask.name },
      of: { campaign, fund, currency, method: null, amountMinor: null },
    };
  }
  return { donor, source: null, of: null };
}

function SourceField({
  form,
  donorId,
  current,
  value,
  onChange,
}: {
  form: Parameters<typeof ChoiceField>[0]['form'];
  donorId: string;
  current: GiftSource | null;
  value: string;
  onChange: (value: string) => void;
}) {
  const { state } = useLoad(loadSources, donorId);
  if (state.status !== 'ready') return null;
  const { promises, asks, legacies } = state.value;
  const offered = [
    ...promises.map((promise) => ({
      value: sourceValue({ kind: 'promise', id: promise.id }),
      label: promiseName(promise),
    })),
    ...asks.map((ask) => ({
      value: sourceValue({ kind: 'ask', id: ask.id }),
      label: `Ask: ${ask.name}`,
    })),
    ...legacies.map((legacy) => ({
      value: sourceValue({ kind: 'legacy', id: legacy.id }),
      label: `Legacy: ${legacy.estateName}`,
    })),
  ];
  const options =
    current === null || offered.some((option) => option.value === sourceValue(current))
      ? offered
      : [...offered, { value: sourceValue(current), label: current.name }];
  if (options.length === 0) return null;
  return (
    <ChoiceField
      form={form}
      id="source"
      label="What it counts towards"
      optional
      hint="A regular gift or pledge, an ask they said yes to, or a legacy."
      value={options.some((option) => option.value === value) ? value : ''}
      onChange={onChange}
      options={options}
      none="Nothing in particular"
    />
  );
}

function GiftForm({ loaded }: { loaded: Loaded }) {
  const { settings, choices, gift } = loaded;
  const start = startOf(loaded);
  const navigate = useNavigate();
  const [donor, setDonor] = useState<FoundParty | null>(start.donor);
  const [receivedOn, setReceivedOn] = useState<string | null>(gift?.receivedOn ?? choices.today);
  const [currency, setCurrency] = useState<string>(start.of?.currency ?? choices.base);
  const [amount, setAmount] = useState<unknown>(amountOf(start.of?.amountMinor, currency));
  const [methodKey, setMethodKey] = useState(start.of?.method?.key ?? '');
  const [reference, setReference] = useState(gift?.reference ?? '');
  const [source, setSource] = useState(sourceValue(start.source));
  const [campaignId, setCampaignId] = useState(start.of?.campaign?.id ?? '');
  const [fundId, setFundId] = useState(start.of?.fund?.id ?? '');
  const [restriction, setRestriction] = useState(gift?.restriction ?? '');
  const [benefit, setBenefit] = useState<unknown>(amountOf(gift?.benefitMinor || null, currency));
  const [bar, setBar] = useState<string>(gift?.giftAidBar ?? '');
  const [thanksWanted, setThanksWanted] = useState(gift?.thanksWanted ?? true);
  const [note, setNote] = useState(gift?.note ?? '');
  const [another, setAnother] = useState(false);
  const amountMinor = minorOf(amount);
  const fixed = gift?.fixed ?? false;
  // The money in the bank says how much it was.
  const settled = gift !== null && (gift.payment !== null || gift.deposit !== null);

  const opened = useOpened(gift);
  const form = useSubmit(FIELDS, async () => {
    const body: GiftInput = {
      donorId: donor?.id ?? null,
      receivedOn: receivedOn ?? '',
      amountMinor: amountMinor ?? refuse('amountMinor', fundraisingMessages.amount),
      currency: currency as GiftInput['currency'],
      methodKey,
      reference: orNull(reference),
      campaignId: chosen(campaignId),
      fundId: chosen(fundId),
      restriction,
      promiseId: sourceId(source, 'promise'),
      legacyId: sourceId(source, 'legacy'),
      askId: sourceId(source, 'ask'),
      benefitMinor:
        benefit === null || benefit === ''
          ? 0
          : (minorOf(benefit) ?? refuse('benefitMinor', fundraisingMessages.benefit)),
      giftAidBar: bar === '' ? null : (bar as GiftAidBar),
      thanksWanted,
      note,
      ...(another ? { another } : {}),
    };
    const saved = await opened((options) => saveGift(gift?.id ?? null, body, options));
    navigate(giftPath(saved.id));
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {settled && (
        <Notice tone="info" title="The amount stays as it is">
          {fundraisingRefusals.giftAmountFixed}
        </Notice>
      )}
      {fixed && (
        <Notice tone="info" title="Some of this is fixed">
          {fundraisingRefusals.giftClaimed}
        </Notice>
      )}
      <Panel title="The gift">
        <div className="flex flex-col gap-5">
          <PartyField
            id="donorId"
            label="Donor"
            hint="Search the shared record. Leave it empty for a collection, or a gift from nobody you can name."
            party={donor}
            onChange={(party) => {
              setDonor(party);
              // A promise or an ask belongs to one donor.
              if (!source.startsWith('legacy/')) setSource('');
            }}
            error={form.errorFor('donorId')}
          />
          <DateField
            form={form}
            id="receivedOn"
            label="Came in on"
            value={receivedOn}
            onChange={setReceivedOn}
          />
          <CurrencyField
            form={form}
            choices={choices}
            value={currency}
            onChange={(value) => {
              setCurrency(value);
              // A campaign counts one currency.
              setCampaignId('');
              setAmount(amountOf(minorOf(amount), value));
              setBenefit(amountOf(minorOf(benefit), value));
            }}
          />
          <AmountField
            key={`amount-${currency}`}
            form={form}
            id="amountMinor"
            label="Amount"
            value={amount}
            onChange={setAmount}
            currency={currency}
          />
          <ChoiceField
            form={form}
            id="methodKey"
            label="How it was paid"
            value={methodKey}
            onChange={setMethodKey}
            options={wordChoices(settings.words.methods, gift?.method)}
            none="Choose how"
          />
          <TextField
            form={form}
            id="reference"
            label="Reference"
            optional
            hint="As it shows on your bank statement or the giving page."
            className="max-w-64"
            value={reference}
            onChange={setReference}
          />
        </div>
      </Panel>
      <Panel title="What it is for">
        <div className="flex flex-col gap-5">
          <SourceField
            form={form}
            donorId={donor?.id ?? ''}
            current={start.source}
            value={source}
            onChange={setSource}
          />
          <CampaignField
            form={form}
            choices={choices}
            current={start.of?.campaign ?? null}
            currency={currency}
            value={campaignId}
            onChange={(value) => {
              setCampaignId(value);
              const campaign = choices.campaigns.find(({ id }) => id === value);
              if (fundId === '') setFundId(campaign?.fundId ?? '');
            }}
          />
          <FundField
            form={form}
            choices={choices}
            current={start.of?.fund ?? null}
            hint="Choose the fund a restricted gift belongs to, and Fund Accounting shows where it goes."
            value={fundId}
            onChange={setFundId}
          />
          <TextField
            form={form}
            id="restriction"
            label="What the donor said it is for"
            optional
            hint="Only where they said so. It is then for that and nothing else."
            rows={2}
            value={restriction}
            onChange={setRestriction}
          />
        </div>
      </Panel>
      <Panel title="Gift Aid and thanks">
        <div className="flex flex-col gap-5">
          <AmountField
            key={`benefit-${currency}`}
            form={form}
            id="benefitMinor"
            label="Worth of anything they got back (optional)"
            hint={
              amountMinor !== null && currency === GIFT_AID_CURRENCY
                ? `Such as a dinner or tickets. Above ${money(benefitLimit(amountMinor), currency)}, Gift Aid cannot be claimed on this gift.`
                : 'Such as a dinner or tickets. Too much, and Gift Aid cannot be claimed.'
            }
            value={benefit}
            onChange={setBenefit}
            currency={currency}
          />
          <ChoiceField
            form={form}
            id="giftAidBar"
            label="Why Gift Aid can never be claimed on it"
            optional
            hint="Leave this alone for an ordinary gift. A missing declaration is worked out for you."
            value={bar}
            onChange={setBar}
            options={giftAidBars.map((each) => ({ value: each, label: giftAidBarLabels[each] }))}
            none="No reason"
          />
          <div>
            <Checkbox
              id="thanksWanted"
              label="Thank them for it"
              checked={thanksWanted}
              onCheckedChange={setThanksWanted}
            />
          </div>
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
      {(another || form.errorFor('another') !== undefined) && (
        <Checkbox
          id="another"
          label="This is another gift, so record it as well"
          checked={another}
          onCheckedChange={setAnother}
        />
      )}
      <FormButtons
        submit={gift === null ? 'Record gift' : 'Save gift'}
        form={form}
        cancel={gift === null ? GIFTS_PATH : giftPath(gift.id)}
      />
    </form>
  );
}

/** Records a gift, or puts one right. */
export default function GiftFormPage() {
  const giftId = useParam('giftId');
  const { search } = useLocation();
  const key =
    giftId === ''
      ? ['', ...['donor', 'promise', 'legacy', 'ask'].map((name) => idFrom(search, name))].join('/')
      : giftId;
  const title = giftId === '' ? 'Record a gift' : 'Change a gift';
  const { state, retry } = useLoad(loadGiftForm, key);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Gifts', to: GIFTS_PATH },
          ...(giftId === '' ? [] : [{ label: 'Gift', to: giftPath(giftId) }]),
          { label: title },
        ]}
      />
      {canGive ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <GiftForm key={key} loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="gifts" />
      )}
    </FundraisingScreen>
  );
}
