// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  Link,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Tag,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { useShowLabels, useShows, useStateLabels } from '../contracts/index.ts';
import type { Use } from '../contracts/index.ts';
import { loadAwards } from './loaders.ts';
import { FundSections, FundsScreen, None } from './parts.tsx';
import { awardFundsPath, AWARDS_PATH, FUNDS_PATH } from './paths.ts';
import { count, money, useStateTones } from './words.ts';

const columns: readonly Column<Use>[] = [
  {
    key: 'name',
    header: 'Awarded to',
    rowHeader: true,
    cell: (use) => (
      <span className="block min-w-48 whitespace-normal">
        <Link to={awardFundsPath(use.id)}>{use.name}</Link>
        <span className="block text-sm font-normal text-muted">
          {[use.programme?.title, use.closed ? 'Closed' : null].filter(Boolean).join(', ')}
        </span>
      </span>
    ),
  },
  {
    key: 'amount',
    header: 'Award',
    align: 'end',
    cell: (use) => money(use.amountMinor, use.currency),
  },
  {
    key: 'funds',
    header: 'Funds',
    cell: (use) =>
      use.funds.length === 0 ? (
        <None />
      ) : (
        <ul className="min-w-48 whitespace-normal">
          {use.funds.map((share) => (
            <li key={share.fundId}>
              {share.fundName}{' '}
              <span className="text-muted">{money(share.amountMinor, use.currency)}</span>
            </li>
          ))}
        </ul>
      ),
  },
  {
    key: 'state',
    header: 'State',
    cell: (use) => (
      <span className="flex flex-col items-start gap-1">
        <Tag tone={useStateTones[use.state]}>{useStateLabels[use.state]}</Tag>
        {use.funds.some((share) => share.warnings.length > 0) && (
          <Tag tone="warning">Has a warning</Tag>
        )}
      </span>
    ),
  },
];

/** Every award and the funds it draws on, opening on those that need someone. */
export default function AwardsPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadAwards, list.key);
  return (
    <FundsScreen title="Awards and their funds">
      <PageHeader
        title="Awards and their funds"
        description="Which fund each award is paid from. One award can draw on several funds, and its payments are shared between them in the same proportions."
        breadcrumbs={[{ label: 'Fund Accounting', to: FUNDS_PATH }, { label: 'Awards' }]}
      >
        <FundSections />
      </PageHeader>
      <Panel title="Awards">
        <WhenLoaded state={state} label="Loading awards" retry={retry}>
          {(found) => (
            <div className="flex flex-col gap-4">
              <PagedToolbar
                list={list}
                search="Name or programme"
                filters={[
                  {
                    name: 'show',
                    label: 'Show',
                    options: useShows.map((show) => ({ value: show, label: useShowLabels[show] })),
                  },
                ]}
                found={count(found.total, 'award')}
              >
                {list.value('fund') !== '' && (
                  <p className="pb-2 text-body text-muted">
                    Only awards that draw on one fund. <Link to={AWARDS_PATH}>Show every fund</Link>
                  </p>
                )}
              </PagedToolbar>
              <DataTable
                caption="Awards, largest first, and the funds each draws on"
                captionHidden
                columns={columns}
                rows={found.uses}
                rowKey={(use) => use.id}
                empty={
                  <p className="text-body text-muted">
                    {list.key === ''
                      ? 'Every award has its funds, and they add up.'
                      : 'No awards match.'}
                  </p>
                }
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of awards"
              />
            </div>
          )}
        </WhenLoaded>
      </Panel>
    </FundsScreen>
  );
}
