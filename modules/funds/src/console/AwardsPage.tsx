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

import { fundUseLabels, useShowLabels, useShows, useStateLabels } from '../contracts/index.ts';
import type { Use } from '../contracts/index.ts';
import { loadAwards } from './loaders.ts';
import { FundSections, FundsScreen, None } from './parts.tsx';
import { awardFundsPath, AWARDS_PATH, FUNDS_PATH } from './paths.ts';
import { money, usesCount, useStateTones } from './words.ts';

const columns: readonly Column<Use>[] = [
  {
    key: 'name',
    header: 'Award or project',
    rowHeader: true,
    cell: (use) => (
      <span className="block min-w-48 wrap-anywhere whitespace-normal">
        <Link to={awardFundsPath(use.id)}>{use.name}</Link>
        <span className="block text-sm font-normal text-muted">
          {[use.programme?.title ?? fundUseLabels[use.use], use.closed ? 'Closed' : null]
            .filter(Boolean)
            .join(', ')}
        </span>
      </span>
    ),
  },
  {
    key: 'amount',
    header: 'Worth',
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
        <ul className="min-w-48 wrap-anywhere whitespace-normal">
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

/** Every award and project, and the funds each draws on, opening on those that need someone. */
export default function AwardsPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadAwards, list.key);
  return (
    <FundsScreen title="Awards, projects and their funds">
      <PageHeader
        title="Awards, projects and their funds"
        description="Which fund each award and project is paid from. Each can draw on several funds, and its payments are shared between them in the same proportions."
        breadcrumbs={[
          { label: 'Fund Accounting', to: FUNDS_PATH },
          { label: 'Awards and projects' },
        ]}
      >
        <FundSections />
      </PageHeader>
      <Panel title="What draws on your funds">
        <WhenLoaded state={state} label="Loading awards and projects" retry={retry}>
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
                found={usesCount(found.total)}
              >
                {list.value('fund') !== '' && (
                  <p className="pb-2 text-body text-muted">
                    Only what draws on one fund. <Link to={AWARDS_PATH}>Show every fund</Link>
                  </p>
                )}
              </PagedToolbar>
              <DataTable
                caption="Awards and projects, largest first, and the funds each draws on"
                captionHidden
                columns={columns}
                rows={found.uses}
                rowKey={(use) => use.id}
                empty={
                  <p className="text-body text-muted">
                    {list.key === ''
                      ? 'Every award and project has its funds, and they add up.'
                      : 'Nothing matches.'}
                  </p>
                }
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of awards and projects"
              />
            </div>
          )}
        </WhenLoaded>
      </Panel>
    </FundsScreen>
  );
}
