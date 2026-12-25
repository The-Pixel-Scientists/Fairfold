// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  ChoiceField,
  DateField,
  ErrorSummary,
  FormButtons,
  minorOf,
  Notice,
  PageHeader,
  Panel,
  PartyField,
  refuse,
  TextField,
  useCan,
  useLoad,
  useLocation,
  useNavigate,
  useSession,
  useSubmit,
  WhenLoaded,
  wholeOf,
  wordChoices,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { FoundParty } from '@pixel-scientists/ui';
import { useState } from 'react';

import { fundraisingMessages, fundraisingRefusals } from '../contracts/index.ts';
import type { AskInput } from '../contracts/index.ts';
import { idFrom, loadAskForm, saveAsk } from './loaders.ts';
import { CampaignField, chosen, CurrencyField, FundField, staffOptions } from './money-fields.tsx';
import { FundraisingScreen, ReadOnly, useParam } from './parts.tsx';
import { askPath, ASKS_PATH, FUNDRAISING_PATH } from './paths.ts';

const FIELDS = [
  'partyId',
  'name',
  'kindKey',
  'stageKey',
  'amountMinor',
  'currency',
  'likelihood',
  'decisionOn',
  'ownerId',
  'nextStep',
  'nextOn',
  'campaignId',
  'fundId',
  'note',
];

function AskForm({ loaded }: { loaded: Awaited<ReturnType<typeof loadAskForm>> }) {
  const { settings, choices, ask } = loaded;
  const { words } = settings;
  const navigate = useNavigate();
  const { state } = useSession();
  const me = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  const stages = wordChoices(words.askStages, ask?.stage);
  /** How likely an ask at a stage usually is, in the organisation's own settings. */
  const usual = (key: string) =>
    String(words.askStages.find((stage) => stage.key === key)?.likelihood ?? 0);
  const [party, setParty] = useState<FoundParty | null>(ask?.party ?? loaded.party);
  const [name, setName] = useState(ask?.name ?? '');
  const [kindKey, setKindKey] = useState(ask?.kind.key ?? '');
  const [stageKey, setStageKey] = useState(ask?.stage.key ?? stages[0]?.value ?? '');
  const [currency, setCurrency] = useState<string>(ask?.currency ?? choices.base);
  const [amount, setAmount] = useState<unknown>(amountOf(ask?.amountMinor, currency));
  const [likelihood, setLikelihood] = useState(
    ask === null ? usual(stageKey) : String(ask.likelihood),
  );
  const [decisionOn, setDecisionOn] = useState(ask?.decisionOn ?? null);
  const [ownerId, setOwnerId] = useState(
    ask?.owner.membershipId ??
      choices.staff.find((each) => each.membershipId === me)?.membershipId ??
      '',
  );
  const [nextStep, setNextStep] = useState(ask?.nextStep ?? '');
  const [nextOn, setNextOn] = useState(ask?.nextOn ?? null);
  const [campaignId, setCampaignId] = useState(ask?.campaign?.id ?? '');
  const [fundId, setFundId] = useState(ask?.fund?.id ?? '');
  const [note, setNote] = useState(ask?.note ?? '');

  const opened = useOpened(ask);
  const form = useSubmit(FIELDS, async () => {
    if (party === null) return refuse('partyId', fundraisingMessages.donor);
    const amountMinor = minorOf(amount);
    if (amountMinor === null && amount !== null && amount !== '') {
      return refuse('amountMinor', fundraisingMessages.amount);
    }
    if (ownerId === '') return refuse('ownerId', fundraisingMessages.lead);
    const saved = await opened((options) =>
      saveAsk(
        ask?.id ?? null,
        {
          partyId: party.id,
          name,
          kindKey,
          stageKey,
          amountMinor,
          currency: currency as AskInput['currency'],
          likelihood:
            wholeOf('likelihood', likelihood, fundraisingMessages.likelihood) ??
            refuse('likelihood', fundraisingMessages.likelihood),
          decisionOn,
          ownerId,
          nextStep,
          nextOn,
          campaignId: chosen(campaignId),
          fundId: chosen(fundId),
          note,
        },
        options,
      ),
    );
    navigate(askPath(saved.id));
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The ask">
        <div className="flex flex-col gap-5">
          <PartyField
            id="partyId"
            label="Who you are asking"
            party={party}
            onChange={setParty}
            error={form.errorFor('partyId')}
          />
          <TextField
            form={form}
            id="name"
            label="What for"
            hint="Such as “Three years of the youth programme”."
            value={name}
            onChange={setName}
          />
          <ChoiceField
            form={form}
            id="kindKey"
            label="Kind of supporter"
            value={kindKey}
            onChange={setKindKey}
            options={wordChoices(words.askKinds, ask?.kind)}
            none="Choose a kind"
          />
          {ask?.counted === true ? (
            <Notice tone="info" title="The currency is fixed">
              {fundraisingRefusals.askGifts}
            </Notice>
          ) : (
            <CurrencyField
              form={form}
              choices={choices}
              value={currency}
              onChange={(value) => {
                setCurrency(value);
                setCampaignId('');
                setAmount(amountOf(minorOf(amount), value));
              }}
            />
          )}
          <AmountField
            key={currency}
            form={form}
            id="amountMinor"
            label="Amount (optional)"
            hint="Leave it empty until you know how much to ask for."
            value={amount}
            onChange={setAmount}
            currency={currency}
          />
        </div>
      </Panel>
      <Panel title="Where it stands">
        <div className="flex flex-col gap-5">
          <ChoiceField
            form={form}
            id="stageKey"
            label="Stage"
            value={stageKey}
            onChange={(value) => {
              // A likelihood someone set by hand stays as they set it.
              if (likelihood === usual(stageKey)) setLikelihood(usual(value));
              setStageKey(value);
            }}
            options={stages}
          />
          <TextField
            form={form}
            id="likelihood"
            label="How likely, out of 100"
            hint="Your own judgement. It starts at what is usual for the stage."
            className="max-w-24"
            numeric
            value={likelihood}
            onChange={setLikelihood}
          />
          <DateField
            form={form}
            id="decisionOn"
            label="They decide on"
            optional
            value={decisionOn}
            onChange={setDecisionOn}
          />
          <ChoiceField
            form={form}
            id="ownerId"
            label="Looked after by"
            value={ownerId}
            onChange={setOwnerId}
            options={staffOptions(choices, ask?.owner ?? null)}
            none="Choose who"
          />
          <TextField
            form={form}
            id="nextStep"
            label="Next step"
            optional
            hint="Such as “Send the budget they asked for”."
            value={nextStep}
            onChange={setNextStep}
          />
          <DateField
            form={form}
            id="nextOn"
            label="Next step by"
            optional
            value={nextOn}
            onChange={setNextOn}
          />
        </div>
      </Panel>
      <Panel title="What it is for">
        <div className="flex flex-col gap-5">
          <CampaignField
            form={form}
            choices={choices}
            current={ask?.campaign ?? null}
            currency={currency}
            value={campaignId}
            onChange={setCampaignId}
          />
          <FundField
            form={form}
            choices={choices}
            current={ask?.fund ?? null}
            value={fundId}
            onChange={setFundId}
          />
          <TextField
            form={form}
            id="note"
            label="Note"
            optional
            hint="They can ask to see what you hold about them, so write it as if they will."
            rows={4}
            value={note}
            onChange={setNote}
          />
        </div>
      </Panel>
      <FormButtons
        submit={ask === null ? 'Add ask' : 'Save ask'}
        form={form}
        cancel={ask === null ? ASKS_PATH : askPath(ask.id)}
      />
    </form>
  );
}

/** Adds an ask to the pipeline, or changes one. */
export default function AskFormPage() {
  const askId = useParam('askId');
  const { search } = useLocation();
  const key = askId === '' ? `/${idFrom(search, 'party')}` : askId;
  const title = askId === '' ? 'Add an ask' : 'Change an ask';
  const { state, retry } = useLoad(loadAskForm, key);
  const canPlan = useCan('fundraising.campaigns.manage');
  return (
    <FundraisingScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Pipeline', to: ASKS_PATH },
          ...(askId === '' ? [] : [{ label: 'Ask', to: askPath(askId) }]),
          { label: title },
        ]}
      />
      {canPlan ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <AskForm key={key} loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="asks" />
      )}
    </FundraisingScreen>
  );
}
