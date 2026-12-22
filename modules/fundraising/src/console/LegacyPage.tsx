// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  LinkButton,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback } from 'react';

import { estateLabel, legacyShareLabels } from '../contracts/index.ts';
import type { Legacy } from '../contracts/index.ts';
import { loadLegacy, loadLegacyHistory } from './loaders.ts';
import { FundraisingScreen, linked, SupporterLink, useParam } from './parts.tsx';
import { campaignPath, changeLegacyPath, FUNDRAISING_PATH, LEGACIES_PATH } from './paths.ts';
import { SourceGifts } from './SourceGifts.tsx';
import { count, formatDate, legacyTones, money, personName } from './words.ts';

function LegacyRecord({ legacy }: { legacy: Legacy }) {
  const canGive = useCan('fundraising.gifts.manage');
  const title = estateLabel(legacy.estateName);
  useRecordTitle(title);
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadLegacyHistory(legacy.id, query),
    [legacy.id],
  );
  const { currency, estimateMinor, receivedMinor, stage } = legacy;
  return (
    <>
      <PageHeader
        title={title}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            Legacy
            <Tag tone={legacyTones[stage.outcome]}>{stage.label}</Tag>
          </span>
        }
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Legacies', to: LEGACIES_PATH },
          { label: title },
        ]}
        actions={
          canGive && (
            <LinkButton to={changeLegacyPath(legacy.id)} variant="primary">
              Change legacy
            </LinkButton>
          )
        }
      />
      {legacy.late && (
        <Notice tone="warning" title="This was expected by now">
          Ask the executor how it stands, or give it a new day.
        </Notice>
      )}
      <Stats
        label="Where this legacy stands"
        items={[
          {
            label: 'Thought to be worth',
            value: estimateMinor === null ? 'Not known' : money(estimateMinor, currency),
          },
          {
            label: 'In so far',
            value: money(receivedMinor, currency),
            detail: count(legacy.gifts, 'payment'),
          },
          {
            label: 'Expected by',
            value: legacy.expectedOn === null ? 'Not known' : formatDate(legacy.expectedOn),
          },
        ]}
      />
      <SourceGifts
        from="legacy"
        id={legacy.id}
        what="this legacy"
        {...(stage.outcome === 'lost' ? {} : { record: { legacy: legacy.id } })}
      />
      <Panel title="About this legacy">
        <SummaryList
          items={[
            { term: 'What was left', value: legacyShareLabels[legacy.share] },
            { term: 'Told on', value: formatDate(legacy.toldOn) },
            ...(legacy.donor === null
              ? []
              : [{ term: 'Left by', value: <SupporterLink supporter={legacy.donor} /> }]),
            {
              // They may never have given, and then they have no page here.
              term: 'Executor or solicitor',
              value: legacy.contact?.name ?? 'Not recorded',
            },
            ...(legacy.closedOn === null
              ? []
              : [{ term: 'Finished on', value: formatDate(legacy.closedOn) }]),
            { term: 'Campaign', value: linked(legacy.campaign, campaignPath, 'None') },
            ...(legacy.fund === null ? [] : [{ term: 'Fund', value: legacy.fund.name }]),
            ...(legacy.note === ''
              ? []
              : [{ term: 'Note', value: <LongText label="the note">{legacy.note}</LongText> }]),
            { term: 'Recorded by', value: personName(legacy.recordedBy) },
          ]}
        />
      </Panel>
      <RecordHistory load={loadHistory} what="this legacy" />
    </>
  );
}

/** One legacy: what was left, how far it has got, and what came in. */
export default function LegacyPage() {
  const legacyId = useParam('legacyId');
  const { state, retry } = useLoad(loadLegacy, legacyId);
  return (
    <FundraisingScreen title="Legacy">
      <WhenLoaded state={state} label="Loading this legacy" retry={retry}>
        {(legacy) => <LegacyRecord key={legacy.id} legacy={legacy} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
