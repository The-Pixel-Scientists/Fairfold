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

import { contractShowLabels, contractShows } from '../contracts/index.ts';
import { loadContracts } from './loaders.ts';
import { ActivitiesScreen } from './parts.tsx';
import { ACTIVITIES_PATH, BUYING_PATH, CONTRACTS_PATH, NEW_CONTRACT_PATH } from './paths.ts';
import { contractColumns } from './tables.tsx';
import { count } from './words.ts';

const TITLE = 'Contracts';

/** Every contract with a supplier, the soonest to end first. */
export default function ContractsPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadContracts, list.key);
  const canBuy = useCan('dca.buying.manage');
  const one = list.value('project') !== '';
  return (
    <ActivitiesScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Activities', to: ACTIVITIES_PATH }, { label: TITLE }]}
        description="What was agreed with each supplier, when it runs, when notice is due and what has been paid."
        actions={
          <>
            <LinkButton to={BUYING_PATH}>Buying</LinkButton>
            {canBuy && (
              <LinkButton to={NEW_CONTRACT_PATH} variant="primary">
                Record a contract
              </LinkButton>
            )}
          </>
        }
      />
      <WhenLoaded state={state} label="Loading contracts" retry={retry}>
        {(found) => (
          <Panel title="Contracts with suppliers">
            <PagedToolbar
              list={list}
              search="Contract, supplier or project"
              filters={[
                {
                  name: 'show',
                  label: 'Show',
                  options: contractShows.map((show) => ({
                    value: show,
                    label: contractShowLabels[show],
                  })),
                },
              ]}
              found={`${count(found.total, 'contract')}${one ? ' on one project' : ''}`}
            >
              {one && <LinkButton to={CONTRACTS_PATH}>Every project</LinkButton>}
            </PagedToolbar>
            <DataTable
              caption="Contracts, soonest to end first"
              captionHidden
              columns={contractColumns()}
              rows={found.contracts}
              rowKey={(contract) => contract.id}
              empty={<Nothing>No contracts match.</Nothing>}
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of contracts"
            />
          </Panel>
        )}
      </WhenLoaded>
    </ActivitiesScreen>
  );
}
