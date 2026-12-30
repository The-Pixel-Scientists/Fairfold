// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  formatTime,
  Link,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Tag,
  useCan,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { moveStatuses, moveStatusLabels } from '../contracts/index.ts';
import type { Move } from '../contracts/index.ts';
import { loadMoves } from './loaders.ts';
import { FundSections, FundsScreen, LinkButton } from './parts.tsx';
import { FUNDS_PATH, movePath, MOVES_PATH, NEW_MOVE_PATH } from './paths.ts';
import { count, money, moveTones } from './words.ts';

const columns: readonly Column<Move>[] = [
  {
    key: 'amount',
    header: 'Amount',
    rowHeader: true,
    cell: (move) => (
      <Link to={movePath(move.id)}>
        {money(move.amountMinor, move.currency)}{' '}
        <span className="sr-only">
          from {move.from.fundName} to {move.to.fundName}
        </span>
      </Link>
    ),
  },
  {
    key: 'from',
    header: 'From',
    cell: (move) => (
      <span className="block min-w-40 wrap-anywhere whitespace-normal">
        {move.from.fundName}
        <span className="block text-sm text-muted">{move.from.periodName}</span>
      </span>
    ),
  },
  {
    key: 'to',
    header: 'To',
    cell: (move) => (
      <span className="block min-w-40 wrap-anywhere whitespace-normal">
        {move.to.fundName}
        <span className="block text-sm text-muted">{move.to.periodName}</span>
      </span>
    ),
  },
  {
    key: 'asked',
    header: 'Asked for',
    cell: (move) => (
      <>
        {formatTime(move.createdAt)}
        {move.requestedBy !== null && (
          <span className="block text-sm text-muted">{move.requestedBy}</span>
        )}
      </>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (move) => (
      <span className="flex flex-col items-start gap-1">
        <Tag tone={moveTones[move.status]}>{moveStatusLabels[move.status]}</Tag>
        {move.approval.canDecide && <Tag tone="info">Waiting for you</Tag>}
      </span>
    ),
  },
];

/** Every move between budgets, newest first. */
export default function MovesPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadMoves, list.key);
  const canAsk = useCan('funds.moves.request');
  return (
    <FundsScreen title="Moves between budgets">
      <PageHeader
        title="Moves between budgets"
        description="Money moved from one fund's budget to another's, or between periods. One person asks and says why; someone else approves."
        breadcrumbs={[{ label: 'Fund Accounting', to: FUNDS_PATH }, { label: 'Moves' }]}
        actions={
          canAsk && (
            <LinkButton to={NEW_MOVE_PATH} variant="primary">
              Move money
            </LinkButton>
          )
        }
      >
        <FundSections />
      </PageHeader>
      <Panel title="Moves">
        <WhenLoaded state={state} label="Loading moves" retry={retry}>
          {(found) => (
            <div className="flex flex-col gap-4">
              <PagedToolbar
                list={list}
                filters={[
                  {
                    name: 'status',
                    label: 'Status',
                    options: [
                      { value: '', label: 'Any status' },
                      ...moveStatuses.map((status) => ({
                        value: status,
                        label: moveStatusLabels[status],
                      })),
                    ],
                  },
                ]}
                found={count(found.total, 'move')}
              >
                {list.value('fund') !== '' && (
                  <p className="pb-2 text-body text-muted">
                    Only moves to and from one fund. <Link to={MOVES_PATH}>Show every fund</Link>
                  </p>
                )}
              </PagedToolbar>
              <DataTable
                caption="Moves between budgets, newest first"
                captionHidden
                columns={columns}
                rows={found.moves}
                rowKey={(move) => move.id}
                empty={
                  <p className="text-body text-muted">
                    {list.key === '' ? 'No money has been moved yet.' : 'No moves match.'}
                  </p>
                }
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of moves"
              />
            </div>
          )}
        </WhenLoaded>
      </Panel>
    </FundsScreen>
  );
}
