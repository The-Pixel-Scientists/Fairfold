// SPDX-License-Identifier: AGPL-3.0-or-later

import { DataTable, Link, Panel, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import type { Project } from '../../contracts/index.ts';
import { loadProjectRecords } from '../loaders.ts';
import { LinkButton, Nothing } from '../parts.tsx';
import {
  BUYING_PATH,
  CONTRACTS_PATH,
  NEW_CONTRACT_PATH,
  NEW_PURCHASE_PATH,
  SUPPORT_PATH,
} from '../paths.ts';
import { contractColumns, purchaseColumns, supportColumns } from '../tables.tsx';
import { count } from '../words.ts';

/** Says a table shows only the first page of what there is. */
function More({
  shown,
  total,
  to,
  what,
}: {
  shown: number;
  total: number;
  to: string;
  what: string;
}) {
  return shown < total ? (
    <p className="text-body">
      <Link to={to}>See all {count(total, what)}</Link>
    </p>
  ) : null;
}

/** What a project buys, the contracts under it, and any help it gave to grantees. */
export function Records({ project, open }: { project: Project; open: boolean }) {
  const canBuy = useCan('dca.buying.manage') && open;
  const { state, retry } = useLoad(loadProjectRecords, project.id);
  const of = `project=${project.id}`;
  return (
    <WhenLoaded state={state} label="Loading buying and contracts" retry={retry}>
      {({ purchases, contracts, support }) => (
        <>
          <Panel
            title="Buying"
            actions={
              canBuy && <LinkButton to={`${NEW_PURCHASE_PATH}?${of}`}>Buy something</LinkButton>
            }
          >
            <DataTable
              caption="What this project is buying, newest first"
              captionHidden
              columns={purchaseColumns(true)}
              rows={purchases.purchases}
              rowKey={(row) => row.id}
              empty={<Nothing>Nothing is being bought for this project.</Nothing>}
            />
            <More
              shown={purchases.purchases.length}
              total={purchases.total}
              to={`${BUYING_PATH}?show=all&${of}`}
              what="purchase"
            />
          </Panel>
          <Panel
            title="Contracts"
            actions={
              canBuy && <LinkButton to={`${NEW_CONTRACT_PATH}?${of}`}>Record a contract</LinkButton>
            }
          >
            <DataTable
              caption="Contracts under this project, soonest to end first"
              captionHidden
              columns={contractColumns(true)}
              rows={contracts.contracts}
              rowKey={(row) => row.id}
              empty={<Nothing>No contracts yet.</Nothing>}
            />
            <More
              shown={contracts.contracts.length}
              total={contracts.total}
              to={`${CONTRACTS_PATH}?show=all&${of}`}
              what="contract"
            />
          </Panel>
          {support.total > 0 && (
            <Panel title="Help given to grantees">
              <DataTable
                caption="Help this project gave to grantees, latest first"
                captionHidden
                columns={supportColumns(true)}
                rows={support.support}
                rowKey={(row) => row.id}
              />
              <More
                shown={support.support.length}
                total={support.total}
                to={`${SUPPORT_PATH}?${of}`}
                what="time"
              />
            </Panel>
          )}
        </>
      )}
    </WhenLoaded>
  );
}
