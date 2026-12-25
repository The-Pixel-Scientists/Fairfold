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
import { useState } from 'react';

import { fundraisingMessages, fundraisingRefusals } from '../contracts/index.ts';
import type { CampaignInput } from '../contracts/index.ts';
import { idFrom, loadCampaignForm, saveCampaign } from './loaders.ts';
import { chosen, CurrencyField, FundField, staffOptions } from './money-fields.tsx';
import { FundraisingScreen, ReadOnly, useParam } from './parts.tsx';
import { campaignPath, CAMPAIGNS_PATH, FUNDRAISING_PATH } from './paths.ts';

const FIELDS = [
  'name',
  'parentId',
  'kindKey',
  'summary',
  'startsOn',
  'endsOn',
  'targetMinor',
  'currency',
  'fundId',
  'leadId',
];

function CampaignForm({
  loaded,
  inside,
}: {
  loaded: Awaited<ReturnType<typeof loadCampaignForm>>;
  /** The campaign a new appeal is part of. */
  inside: string;
}) {
  const { settings, choices, campaign } = loaded;
  const navigate = useNavigate();
  const parent = choices.campaigns.find(({ id }) => id === inside);
  const [name, setName] = useState(campaign?.name ?? '');
  const [parentId, setParentId] = useState(campaign?.parent?.id ?? parent?.id ?? '');
  const [kindKey, setKindKey] = useState(campaign?.kind.key ?? '');
  const [summary, setSummary] = useState(campaign?.summary ?? '');
  const [startsOn, setStartsOn] = useState(campaign?.startsOn ?? null);
  const [endsOn, setEndsOn] = useState(campaign?.endsOn ?? null);
  const [currency, setCurrency] = useState<string>(
    campaign?.currency ?? parent?.currency ?? choices.base,
  );
  const [target, setTarget] = useState<unknown>(amountOf(campaign?.targetMinor, currency));
  const [fundId, setFundId] = useState(campaign?.fund?.id ?? parent?.fundId ?? '');
  const [leadId, setLeadId] = useState(campaign?.lead?.membershipId ?? '');

  const parents = choices.campaigns
    .filter(({ id, parentId: above }) => above === null && id !== campaign?.id)
    .map((each) => ({ value: each.id, label: each.name }));

  const opened = useOpened(campaign);
  const form = useSubmit(FIELDS, async () => {
    const targetMinor = minorOf(target);
    if (targetMinor === null && target !== null && target !== '') {
      return refuse('targetMinor', fundraisingMessages.amount);
    }
    const saved = await opened((options) =>
      saveCampaign(
        campaign?.id ?? null,
        {
          name,
          parentId: chosen(parentId),
          kindKey,
          summary,
          startsOn,
          endsOn,
          targetMinor,
          currency: currency as CampaignInput['currency'],
          fundId: chosen(fundId),
          leadId: chosen(leadId),
        },
        options,
      ),
    );
    navigate(campaignPath(saved.id));
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The campaign">
        <div className="flex flex-col gap-5">
          <TextField form={form} id="name" label="Name" value={name} onChange={setName} />
          <ChoiceField
            form={form}
            id="kindKey"
            label="Kind of campaign"
            value={kindKey}
            onChange={setKindKey}
            options={wordChoices(settings.words.campaignKinds, campaign?.kind)}
            none="Choose a kind"
          />
          {parents.length > 0 && (campaign?.appeals ?? 0) === 0 && (
            <ChoiceField
              form={form}
              id="parentId"
              label="Part of"
              optional
              hint="For an appeal inside a larger campaign. What it raises counts towards both."
              value={parentId}
              onChange={setParentId}
              options={parents}
              none="Nothing larger"
            />
          )}
          <TextField
            form={form}
            id="summary"
            label="What it is for"
            optional
            rows={5}
            value={summary}
            onChange={setSummary}
          />
          <ChoiceField
            form={form}
            id="leadId"
            label="Led by"
            optional
            value={leadId}
            onChange={setLeadId}
            options={staffOptions(choices, campaign?.lead ?? null)}
            none="Nobody yet"
          />
          <DateField
            form={form}
            id="startsOn"
            label="First day"
            optional
            value={startsOn}
            onChange={setStartsOn}
          />
          <DateField
            form={form}
            id="endsOn"
            label="Last day"
            optional
            value={endsOn}
            onChange={setEndsOn}
          />
        </div>
      </Panel>
      <Panel title="The money">
        <div className="flex flex-col gap-5">
          {campaign?.counted === true ? (
            <Notice tone="info" title="The currency is fixed">
              {fundraisingRefusals.campaignCurrency}
            </Notice>
          ) : (
            <CurrencyField
              form={form}
              choices={choices}
              value={currency}
              onChange={(value) => {
                setCurrency(value);
                setTarget(amountOf(minorOf(target), value));
              }}
            />
          )}
          <AmountField
            key={currency}
            form={form}
            id="targetMinor"
            label="Target (optional)"
            value={target}
            onChange={setTarget}
            currency={currency}
          />
          <FundField
            form={form}
            choices={choices}
            current={campaign?.fund ?? null}
            hint="Where its gifts go, unless a gift says otherwise."
            value={fundId}
            onChange={setFundId}
          />
        </div>
      </Panel>
      <FormButtons
        submit={campaign === null ? 'Add campaign' : 'Save campaign'}
        form={form}
        cancel={campaign === null ? CAMPAIGNS_PATH : campaignPath(campaign.id)}
      />
    </form>
  );
}

/** Adds a campaign or an appeal, or changes one. */
export default function CampaignFormPage() {
  const campaignId = useParam('campaignId');
  const { search } = useLocation();
  const title = campaignId === '' ? 'Add a campaign' : 'Change a campaign';
  const { state, retry } = useLoad(loadCampaignForm, campaignId);
  const canPlan = useCan('fundraising.campaigns.manage');
  return (
    <FundraisingScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Campaigns', to: CAMPAIGNS_PATH },
          ...(campaignId === '' ? [] : [{ label: 'Campaign', to: campaignPath(campaignId) }]),
          { label: title },
        ]}
      />
      {canPlan ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => (
            <CampaignForm key={campaignId} loaded={loaded} inside={idFrom(search, 'inside')} />
          )}
        </WhenLoaded>
      ) : (
        <ReadOnly what="campaigns" />
      )}
    </FundraisingScreen>
  );
}
