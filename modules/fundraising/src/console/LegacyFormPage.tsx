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
  useNavigate,
  useSubmit,
  WhenLoaded,
  wordChoices,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { FoundParty } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  fundraisingMessages,
  fundraisingRefusals,
  legacyShareLabels,
  legacyShares,
} from '../contracts/index.ts';
import type { LegacyInput, LegacyShare } from '../contracts/index.ts';
import { loadLegacyForm, saveLegacy } from './loaders.ts';
import { CampaignField, chosen, CurrencyField, FundField } from './money-fields.tsx';
import { FundraisingScreen, ReadOnly, useParam } from './parts.tsx';
import { FUNDRAISING_PATH, LEGACIES_PATH, legacyPath } from './paths.ts';

const FIELDS = [
  'estateName',
  'donorId',
  'contactId',
  'share',
  'stageKey',
  'toldOn',
  'estimateMinor',
  'currency',
  'expectedOn',
  'campaignId',
  'fundId',
  'note',
];

function LegacyForm({ loaded }: { loaded: Awaited<ReturnType<typeof loadLegacyForm>> }) {
  const { settings, choices, legacy } = loaded;
  const navigate = useNavigate();
  const stages = wordChoices(settings.words.legacyStages, legacy?.stage);
  const [estateName, setEstateName] = useState(legacy?.estateName ?? '');
  const [donor, setDonor] = useState<FoundParty | null>(legacy?.donor ?? null);
  const [contact, setContact] = useState<FoundParty | null>(legacy?.contact ?? null);
  const [share, setShare] = useState<LegacyShare>(legacy?.share ?? 'unknown');
  const [stageKey, setStageKey] = useState(legacy?.stage.key ?? stages[0]?.value ?? '');
  const [toldOn, setToldOn] = useState<string | null>(legacy?.toldOn ?? choices.today);
  const [currency, setCurrency] = useState<string>(legacy?.currency ?? choices.base);
  const [estimate, setEstimate] = useState<unknown>(amountOf(legacy?.estimateMinor, currency));
  const [expectedOn, setExpectedOn] = useState(legacy?.expectedOn ?? null);
  const [campaignId, setCampaignId] = useState(legacy?.campaign?.id ?? '');
  const [fundId, setFundId] = useState(legacy?.fund?.id ?? '');
  const [note, setNote] = useState(legacy?.note ?? '');

  const opened = useOpened(legacy);
  const form = useSubmit(FIELDS, async () => {
    const estimateMinor = minorOf(estimate);
    if (estimateMinor === null && estimate !== null && estimate !== '') {
      return refuse('estimateMinor', fundraisingMessages.amount);
    }
    const saved = await opened((options) =>
      saveLegacy(
        legacy?.id ?? null,
        {
          estateName,
          donorId: donor?.id ?? null,
          contactId: contact?.id ?? null,
          share,
          stageKey,
          toldOn: toldOn ?? '',
          estimateMinor,
          currency: currency as LegacyInput['currency'],
          expectedOn,
          campaignId: chosen(campaignId),
          fundId: chosen(fundId),
          note,
        },
        options,
      ),
    );
    navigate(legacyPath(saved.id));
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The legacy">
        <div className="flex flex-col gap-5">
          <TextField
            form={form}
            id="estateName"
            label="Name of the estate"
            hint="Usually the name of the person who died, as the executor writes it."
            value={estateName}
            onChange={setEstateName}
          />
          <PartyField
            id="donorId"
            label="The person who left it (optional)"
            hint="Where they were already on your shared record."
            kinds={['party.person']}
            party={donor}
            onChange={setDonor}
            error={form.errorFor('donorId')}
          />
          <PartyField
            id="contactId"
            label="Executor or solicitor (optional)"
            hint="Who to write to about it."
            party={contact}
            onChange={setContact}
            error={form.errorFor('contactId')}
          />
          <ChoiceField
            form={form}
            id="share"
            label="What was left"
            value={share}
            onChange={(value) => {
              setShare(value as LegacyShare);
            }}
            options={legacyShares.map((each) => ({ value: each, label: legacyShareLabels[each] }))}
          />
          <DateField form={form} id="toldOn" label="Told on" value={toldOn} onChange={setToldOn} />
        </div>
      </Panel>
      <Panel title="Where it stands">
        <div className="flex flex-col gap-5">
          <ChoiceField
            form={form}
            id="stageKey"
            label="Stage"
            value={stageKey}
            onChange={setStageKey}
            options={stages}
          />
          {(legacy?.gifts ?? 0) > 0 ? (
            <Notice tone="info" title="The currency is fixed">
              {fundraisingRefusals.legacyGifts}
            </Notice>
          ) : (
            <CurrencyField
              form={form}
              choices={choices}
              value={currency}
              onChange={(value) => {
                setCurrency(value);
                setCampaignId('');
                setEstimate(amountOf(minorOf(estimate), value));
              }}
            />
          )}
          <AmountField
            key={currency}
            form={form}
            id="estimateMinor"
            label="Thought to be worth (optional)"
            value={estimate}
            onChange={setEstimate}
            currency={currency}
          />
          <DateField
            form={form}
            id="expectedOn"
            label="Expected by"
            optional
            value={expectedOn}
            onChange={setExpectedOn}
          />
        </div>
      </Panel>
      <Panel title="What it is for">
        <div className="flex flex-col gap-5">
          <CampaignField
            form={form}
            choices={choices}
            current={legacy?.campaign ?? null}
            currency={currency}
            value={campaignId}
            onChange={setCampaignId}
          />
          <FundField
            form={form}
            choices={choices}
            current={legacy?.fund ?? null}
            hint="Where the will says what it is for."
            value={fundId}
            onChange={setFundId}
          />
          <TextField
            form={form}
            id="note"
            label="Note"
            optional
            hint="Families may one day read this. Write it kindly."
            rows={4}
            value={note}
            onChange={setNote}
          />
        </div>
      </Panel>
      <FormButtons
        submit={legacy === null ? 'Record legacy' : 'Save legacy'}
        form={form}
        cancel={legacy === null ? LEGACIES_PATH : legacyPath(legacy.id)}
      />
    </form>
  );
}

/** Records a legacy, or changes one. */
export default function LegacyFormPage() {
  const legacyId = useParam('legacyId');
  const title = legacyId === '' ? 'Record a legacy' : 'Change a legacy';
  const { state, retry } = useLoad(loadLegacyForm, legacyId);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Legacies', to: LEGACIES_PATH },
          ...(legacyId === '' ? [] : [{ label: 'Legacy', to: legacyPath(legacyId) }]),
          { label: title },
        ]}
      />
      {canGive ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <LegacyForm key={legacyId} loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="legacies" />
      )}
    </FundraisingScreen>
  );
}
