// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  FormDialog,
  Link,
  LinkButton,
  LongText,
  Meter,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  TextField,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import type { Campaign } from '../contracts/index.ts';
import { closeCampaign, loadCampaign, loadCampaignHistory, reopenCampaign } from './loaders.ts';
import { FundraisingScreen, useParam } from './parts.tsx';
import {
  ASKS_PATH,
  campaignPath,
  CAMPAIGNS_PATH,
  changeCampaignPath,
  FUNDRAISING_PATH,
  NEW_CAMPAIGN_PATH,
  PROMISES_PATH,
  withQuery,
} from './paths.ts';
import { RaisedMonths } from './RaisedMonths.tsx';
import { SourceGifts } from './SourceGifts.tsx';
import { campaignColumns } from './tables.tsx';
import { count, money, percentOf, personName, span } from './words.ts';

function CloseDialog({
  campaign,
  onClose,
  onClosed,
}: {
  campaign: Campaign;
  onClose: () => void;
  onClosed: (campaign: Campaign) => void;
}) {
  const [note, setNote] = useState('');
  const form = useSubmit(['note'], async () => {
    onClosed(await closeCampaign(campaign.id, note));
  });
  return (
    <FormDialog
      title="Close this campaign"
      description="No more gifts are offered it, and its figures stay. You can open it again. Close any appeals inside it first."
      submit="Close campaign"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="note"
        label="How it went"
        optional
        hint="For whoever runs the next one. Leave out personal details."
        rows={5}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function CampaignRecord({ loaded }: { loaded: Campaign }) {
  const [campaign, setCampaign] = useState(loaded);
  const [closing, setClosing] = useState(false);
  const action = useAction();
  const canPlan = useCan('fundraising.campaigns.manage');
  useRecordTitle(campaign.name);
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadCampaignHistory(campaign.id, query),
    [campaign.id],
  );
  const { currency, targetMinor, raisedMinor, parent } = campaign;
  const open = campaign.closedAt === null;
  const here = { campaign: campaign.id };
  return (
    <>
      <PageHeader
        title={campaign.name}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            {campaign.kind.label}
            {!open && <Tag tone="neutral">Closed</Tag>}
          </span>
        }
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Campaigns', to: CAMPAIGNS_PATH },
          ...(parent === null ? [] : [{ label: parent.name, to: campaignPath(parent.id) }]),
          { label: campaign.name },
        ]}
        actions={
          canPlan &&
          (open ? (
            <>
              <Button
                onClick={() => {
                  setClosing(true);
                }}
              >
                Close campaign
              </Button>
              <LinkButton to={changeCampaignPath(campaign.id)} variant="primary">
                Change campaign
              </LinkButton>
            </>
          ) : (
            <Button
              onClick={() =>
                void action.run(
                  () => reopenCampaign(campaign.id),
                  (opened) => {
                    setCampaign(opened);
                    return 'Campaign opened again.';
                  },
                )
              }
            >
              Open again
            </Button>
          ))
        }
      />
      {action.said}
      {!open && (
        <Notice tone="info" title="This campaign is closed">
          {campaign.closeNote === '' ? (
            'Its figures stay as they were.'
          ) : (
            <LongText label="how it went">{campaign.closeNote}</LongText>
          )}
        </Notice>
      )}
      {open && campaign.over && (
        <Notice tone="warning" title="Its last day has passed">
          Close it and say how it went, or give it a later last day.
        </Notice>
      )}
      <Stats
        label="How this campaign is doing"
        items={[
          {
            label: 'Raised',
            value: money(raisedMinor, currency),
            detail: `${count(campaign.gifts, 'gift')} from ${count(campaign.donors, 'donor')}`,
          },
          {
            label: 'Target',
            value: targetMinor === null ? 'None set' : money(targetMinor, currency),
            detail:
              targetMinor === null
                ? undefined
                : raisedMinor >= targetMinor
                  ? 'Reached'
                  : `${money(targetMinor - raisedMinor, currency)} to go`,
          },
          {
            label: 'Promised, not in yet',
            value: money(campaign.promisedMinor, currency),
            detail: <Link to={withQuery(PROMISES_PATH, here)}>See the promises</Link>,
          },
          {
            label: 'Asked for, not decided',
            value: money(campaign.asksMinor, currency),
            detail: (
              <Link to={withQuery(ASKS_PATH, here)}>{count(campaign.asksOpen, 'open ask')}</Link>
            ),
          },
        ]}
      />
      {targetMinor !== null && (
        <Meter
          label={`Raised so far, ${percentOf(raisedMinor, targetMinor) ?? ''} of the target`}
          value={Math.min(raisedMinor, targetMinor)}
          max={targetMinor}
          valueText={`${money(raisedMinor, currency)} of ${money(targetMinor, currency)}`}
          tone={raisedMinor >= targetMinor ? 'success' : 'accent'}
        />
      )}
      <RaisedMonths title="Raised each month" months={campaign.months} currency={currency} />
      {parent === null && (campaign.children.length > 0 || open) && (
        <Panel
          title="Appeals inside it"
          actions={
            canPlan &&
            open && (
              <LinkButton to={withQuery(NEW_CAMPAIGN_PATH, { inside: campaign.id })}>
                Add an appeal
              </LinkButton>
            )
          }
        >
          {campaign.children.length === 0 ? (
            <p className="text-body text-muted">
              None. An appeal is one mailing, event or push within a campaign, with a target of its
              own.
            </p>
          ) : (
            <DataTable
              caption="Appeals inside this campaign"
              captionHidden
              columns={campaignColumns}
              rows={campaign.children}
              rowKey={(row) => row.id}
            />
          )}
        </Panel>
      )}
      <SourceGifts from="campaign" id={campaign.id} what="this campaign" />
      <Panel title="About this campaign">
        <SummaryList
          items={[
            { term: 'Led by', value: personName(campaign.lead) },
            { term: 'Dates', value: span(campaign.startsOn, campaign.endsOn) },
            ...(campaign.fund === null ? [] : [{ term: 'Fund', value: campaign.fund.name }]),
            {
              term: 'What it is for',
              value:
                campaign.summary === '' ? (
                  'Not described yet'
                ) : (
                  <LongText label="what this campaign is for">{campaign.summary}</LongText>
                ),
            },
          ]}
        />
      </Panel>
      <RecordHistory load={loadHistory} what="this campaign" currency={currency} />
      {closing && (
        <CloseDialog
          campaign={campaign}
          onClose={() => {
            setClosing(false);
          }}
          onClosed={(closed) => {
            setClosing(false);
            setCampaign(closed);
            action.say('Campaign closed.');
          }}
        />
      )}
    </>
  );
}

/** One campaign or appeal: what it raised, from whom, and what is still to come. */
export default function CampaignPage() {
  const campaignId = useParam('campaignId');
  const { state, retry } = useLoad(loadCampaign, campaignId);
  return (
    <FundraisingScreen title="Campaign">
      <WhenLoaded state={state} label="Loading this campaign" retry={retry}>
        {(campaign) => <CampaignRecord key={campaign.id} loaded={campaign} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
