// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  LinkButton,
  Nothing,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  useCan,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { legacyShowLabels, legacyShows } from '../contracts/index.ts';
import { loadLegacies } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import { FUNDRAISING_PATH, NEW_LEGACY_PATH } from './paths.ts';
import { legacyColumns } from './tables.tsx';
import { count, sums } from './words.ts';

const TITLE = 'Legacies';

/** Gifts left in wills, and how far each has got. */
export default function LegaciesPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadLegacies, list.key);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Gifts left to you in wills, from the first letter to the last payment."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          canGive && (
            <LinkButton to={NEW_LEGACY_PATH} variant="primary">
              Record a legacy
            </LinkButton>
          )
        }
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading legacies" retry={retry}>
        {({ list: found, words }) => {
          const toCome = sums(found.toCome);
          return (
            <Panel title="Legacies found">
              <PagedToolbar
                list={list}
                search="Estate"
                filters={[
                  {
                    name: 'show',
                    label: 'Show',
                    options: legacyShows.map((show) => ({
                      value: show,
                      label: legacyShowLabels[show],
                    })),
                  },
                  {
                    name: 'stage',
                    label: 'Stage',
                    options: [
                      { value: '', label: 'Any stage' },
                      ...words.legacyStages.map((word) => ({
                        value: word.key,
                        label: word.label,
                      })),
                    ],
                  },
                ]}
                found={`${count(found.total, 'legacy', 'legacies')}${toCome === null ? '' : `, ${toCome} thought to be still to come`}`}
              />
              <DataTable
                caption="Legacies, the latest first"
                captionHidden
                columns={legacyColumns}
                rows={found.legacies}
                rowKey={(legacy) => legacy.id}
                empty={<Nothing>No legacies match.</Nothing>}
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of legacies"
              />
            </Panel>
          );
        }}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
