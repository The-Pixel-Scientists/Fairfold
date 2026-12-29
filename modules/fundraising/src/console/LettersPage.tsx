// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  Nothing,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { letterShowLabels, letterShows } from '../contracts/index.ts';
import { loadLetters } from './loaders.ts';
import { FundraisingScreen } from './parts.tsx';
import { FUNDRAISING_PATH, THANKS_PATH } from './paths.ts';
import { letterColumns } from './tables.tsx';
import { count } from './words.ts';

const TITLE = 'Thank-yous sent';

/** Every thank-you and receipt, and the emails that did not go. */
export default function LettersPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadLetters, list.key);
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What was written to each donor, and whether it went. A donor whose thank-you did not go is back on the list to thank."
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Thank-yous', to: THANKS_PATH },
          { label: TITLE },
        ]}
      />
      <WhenLoaded state={state} label="Loading thank-yous" retry={retry}>
        {(found) => (
          <Panel title="Thank-yous found">
            <PagedToolbar
              list={list}
              filters={[
                {
                  name: 'show',
                  label: 'Show',
                  options: letterShows.map((show) => ({
                    value: show,
                    label: letterShowLabels[show],
                  })),
                },
              ]}
              found={count(found.total, 'thank-you')}
            />
            <DataTable
              caption="Thank-yous, latest first"
              captionHidden
              columns={letterColumns()}
              rows={found.letters}
              rowKey={(letter) => letter.id}
              empty={<Nothing>No thank-yous here.</Nothing>}
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of thank-yous"
            />
          </Panel>
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
