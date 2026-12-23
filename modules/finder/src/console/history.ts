// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record's history with its codes put into words: the audit log keeps a
// stage, a member or a funder by id, and money in pence.

import { call } from '@pixel-scientists/domain/api';
import type {
  AuditEventPage,
  RecordHistoryQuery,
} from '@pixel-scientists/domain/platform/audit-log';

import { getBidHistory, getFundHistory, getFunderHistory } from '../contracts/index.ts';
import { loadChoices, loadFunderNames, loadOwners, loadStages } from './loaders.ts';
import { decisionWords, money } from './words.ts';

type Value = AuditEventPage['events'][number]['changes'][string]['after'];
type Names = Readonly<Record<string, ReadonlyMap<string, string>>>;

const GONE = 'No longer listed';
/** A stage already says what these two do. */
/** An id with no name to put to it here, so only that it changed is said. */
const UNNAMED = 'finder.funder.open_funder_id';
const LEFT_OUT = new Set(['finder.bid.state', 'finder.bid_file.file_id']);

const named = (rows: readonly { id: string; name: string | null }[]) =>
  new Map(rows.map(({ id, name }) => [id, name ?? 'Team member']));

function inWords(names: Names, currency: string, field: string, value: Value): Value {
  if (typeof value === 'number' && field.endsWith('_minor')) return money(value, currency);
  if (typeof value !== 'string') return value;
  const list = names[field];
  return list === undefined ? value : (list.get(value) ?? GONE);
}

export function historyInWords(
  page: AuditEventPage,
  names: Names,
  currency: string,
): AuditEventPage {
  return {
    ...page,
    events: page.events.map((event) => ({
      ...event,
      changes: Object.fromEntries(
        Object.entries(event.changes)
          .filter(([field]) => !LEFT_OUT.has(field))
          .map(([field, change]) => [
            field,
            field === UNNAMED
              ? {}
              : Object.fromEntries(
                  Object.entries(change).map(([when, value]) => [
                    when,
                    inWords(names, currency, field, value),
                  ]),
                ),
          ]),
      ),
    })),
  };
}

export async function loadBidHistory(
  bid: { id: string; currency: string },
  query: RecordHistoryQuery,
): Promise<AuditEventPage> {
  const [page, { stages }, { choices }, { owners }, { funders }] = await Promise.all([
    call(getBidHistory, { params: { bidId: bid.id }, query }),
    loadStages(),
    loadChoices(),
    loadOwners(),
    loadFunderNames(),
  ]);
  const names = {
    'finder.bid.stage_id': named(stages),
    'finder.bid.reason_id': named(choices),
    'finder.bid.owner_id': named(owners),
    'finder.bid.funder_id': named(funders),
    'finder.bid.fund_id': named(funders.flatMap(({ funds }) => funds)),
  };
  return historyInWords(page, names, bid.currency);
}

export async function loadFunderHistory(
  funderId: string,
  query: RecordHistoryQuery,
): Promise<AuditEventPage> {
  const [page, { owners }] = await Promise.all([
    call(getFunderHistory, { params: { funderId }, query }),
    loadOwners(),
  ]);
  return historyInWords(page, { 'finder.funder.owner_id': named(owners) }, 'GBP');
}

export async function loadFundHistory(
  fund: { id: string; currency: string },
  query: RecordHistoryQuery,
): Promise<AuditEventPage> {
  const page = await call(getFundHistory, { params: { fundId: fund.id }, query });
  const names = { 'finder.fit_check.decision': new Map(Object.entries(decisionWords)) };
  return historyInWords(page, names, fund.currency);
}
