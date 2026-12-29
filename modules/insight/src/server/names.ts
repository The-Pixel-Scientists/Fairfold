// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Names for the record ids a report groups by, so a result reads "Young
// Makers Fund" rather than an id. Only records whose names are public or
// internal by their data contract are named: programmes, rounds,
// organisations, Governance's boards and meetings, Due Diligence's
// checklists and Communications' mailings and events. A person is never
// named here: the warehouse keeps no person's name for a report to read
// (ADR 0016).

import type { WarehouseTableName } from '@pixel-scientists/domain/warehouse';

import type { InsightDependencies, Tx } from './context.ts';

/** A column holding a record's id, and the table and column that name that record. */
const named: Readonly<Record<string, readonly [table: WarehouseTableName, name: string]>> = {
  programme_id: ['programme', 'title'],
  round_id: ['grants_round', 'title'],
  organisation_id: ['organisation', 'name'],
  host_organisation_id: ['organisation', 'name'],
  payer_party_id: ['organisation', 'name'],
  board_id: ['governance_board', 'name'],
  holder_board_id: ['governance_board', 'name'],
  meeting_id: ['governance_meeting', 'title'],
  from_organisation_id: ['organisation', 'name'],
  to_organisation_id: ['organisation', 'name'],
  checklist_id: ['assure_checklist', 'name'],
  mailing_id: ['engage_mailing', 'name'],
  event_id: ['engage_event', 'title'],
  fund_id: ['funds_fund', 'name'],
  from_fund_id: ['funds_fund', 'name'],
  to_fund_id: ['funds_fund', 'name'],
  period_id: ['funds_period', 'name'],
  from_period_id: ['funds_period', 'name'],
  to_period_id: ['funds_period', 'name'],
  role_id: ['volunteer_role', 'title'],
  vacancy_id: ['vacancy', 'title'],
  grade_id: ['member_grade', 'name'],
  project_id: ['dca_project', 'name'],
  purchase_id: ['dca_purchase', 'title'],
  contract_id: ['dca_contract', 'title'],
  supplier_party_id: ['organisation', 'name'],
  grantee_party_id: ['organisation', 'name'],
  campaign_id: ['fundraising_campaign', 'name'],
  donor_party_id: ['organisation', 'name'],
};

/** Whether a group column holds ids that this file can name. */
export const namesRecords = (column: string): boolean => Object.hasOwn(named, column);

/**
 * The names of `ids` in `column`, by id. A table the funder has switched
 * off, or a name its data contract keeps back, leaves the ids unnamed.
 */
export async function namesOf(
  deps: Pick<InsightDependencies, 'warehouseRows'>,
  tx: Tx,
  membershipId: string,
  column: string,
  ids: ReadonlySet<string>,
): Promise<Record<string, string>> {
  const found = named[column];
  if (found === undefined || ids.size === 0) return {};
  const [table, name] = found;
  const read = await deps.warehouseRows(tx, table, membershipId);
  if (read.status !== 'rows' || !read.columns.includes(name)) return {};
  const names: Record<string, string> = {};
  for (const row of read.rows) {
    const id = row['id'];
    const label = row[name];
    if (typeof id === 'string' && ids.has(id) && typeof label === 'string' && label !== '') {
      names[id] = label;
    }
  }
  return names;
}
