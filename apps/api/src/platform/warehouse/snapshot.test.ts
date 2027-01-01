// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import { offlineTransaction } from '@pixel-scientists/db';
import { classification } from '@pixel-scientists/db/classification';
import {
  keepsHistory,
  starName,
  warehouseTableNames,
  type WarehouseTenant,
} from '@pixel-scientists/domain/warehouse';
import { describe, expect, it, vi } from 'vitest';

import { offlineSnapshot } from '../../../test/offline-snapshot.ts';
import type { Contribution } from './snapshot.ts';

const tx = await offlineTransaction();
const tenant: WarehouseTenant = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };

type Reader = () => Promise<readonly Record<string, unknown>[]>;

const empty: Reader = () => Promise.resolve([]);

/** Contributions that feed every table with no rows, unless a reader is given. */
function contributions(readers: Partial<Record<string, Reader>> = {}) {
  const feed = (names: string[]) =>
    Object.fromEntries(names.map((name) => [name, readers[name] ?? empty]));
  return [
    {
      module: 'party',
      tables: feed(['organisation', 'organisation_identifier', 'organisation_field', 'person']),
    },
    {
      module: 'grants',
      tables: feed([
        'programme',
        'commitment',
        'grants_round',
        'grants_application',
        'grants_score',
        'grants_application_country',
        'grants_application_field',
        'grants_budget_line',
        'grants_payment',
        'grants_agreement',
        'grants_award_condition',
        'grants_variation',
        'grants_closeout',
        'grants_fellowship',
        'grants_vote',
      ]),
    },
    { module: 'forms', tables: feed(['forms_form', 'forms_response', 'forms_answer']) },
    {
      module: 'impact',
      tables: feed([
        'impact_framework',
        'impact_outcome',
        'impact_indicator',
        'impact_target',
        'impact_result',
      ]),
    },
    {
      module: 'finance',
      tables: feed([
        'finance_payment',
        'finance_payment_run',
        'finance_payment_run_item',
        'finance_owed',
        'finance_owed_due',
        'finance_owed_receipt',
      ]),
    },
    {
      module: 'governance',
      tables: feed([
        'governance_board',
        'governance_seat',
        'governance_meeting',
        'governance_attendance',
        'governance_decision',
        'governance_vote',
        'governance_decision_organisation',
        'governance_delegation_rule',
        'governance_risk',
        'governance_risk_rating',
        'governance_policy',
        'governance_incident',
      ]),
    },
    {
      module: 'crm',
      tables: feed([
        'crm_list',
        'crm_list_member',
        'crm_interaction',
        'crm_relationship',
        'crm_merge',
      ]),
    },
    {
      module: 'assure',
      tables: feed([
        'assure_register_check',
        'assure_screening',
        'assure_screening_match',
        'assure_checklist',
        'assure_checklist_response',
        'assure_visit',
        'assure_rating',
        'assure_income',
      ]),
    },
    {
      module: 'privacy',
      tables: feed([
        'privacy_rights_request',
        'privacy_breach',
        'privacy_dpia',
        'privacy_activity',
        'privacy_processor',
      ]),
    },
    { module: 'atlas', tables: feed(['atlas_gap']) },
    { module: 'finder', tables: feed(['finder_opportunity', 'finder_bid', 'finder_report']) },
    {
      module: 'passport',
      tables: feed(['passport_document', 'passport_year', 'passport_share', 'passport_request']),
    },
    {
      module: 'engage',
      tables: feed([
        'engage_mailing',
        'engage_delivery',
        'engage_story',
        'engage_event',
        'engage_event_attendee',
      ]),
    },
    {
      module: 'funds',
      tables: feed([
        'funds_period',
        'funds_fund',
        'funds_budget',
        'funds_accounts_figure',
        'funds_allocation',
        'funds_budget_move',
      ]),
    },
    {
      module: 'volunteers',
      tables: feed([
        'volunteer_role',
        'volunteer',
        'volunteer_involvement',
        'volunteer_shift',
        'volunteer_booking',
        'volunteer_hours',
        'volunteer_expense',
      ]),
    },
    { module: 'field', tables: feed(['field_submission']) },
    {
      module: 'people',
      tables: feed([
        'vacancy',
        'job_application',
        'job_application_move',
        'job_interview',
        'job_offer',
      ]),
    },
    {
      module: 'membership',
      tables: feed([
        'member_grade',
        'member',
        'member_application',
        'member_term',
        'member_charge',
        'member_payment',
        'member_booking',
        'member_activity',
        'member_review',
      ]),
    },
    { module: 'cases', tables: feed(['case_service', 'case_month']) },
    { module: 'connect', tables: feed(['agent_proposal']) },
    {
      module: 'dca',
      tables: feed([
        'dca_project',
        'dca_milestone',
        'dca_partner',
        'dca_budget_line',
        'dca_cost',
        'dca_purchase',
        'dca_quote',
        'dca_contract',
        'dca_contract_payment',
        'dca_support',
      ]),
    },
    {
      module: 'fundraising',
      tables: feed([
        'fundraising_campaign',
        'fundraising_ask',
        'fundraising_promise',
        'fundraising_legacy',
        'fundraising_gift',
        'fundraising_given_back',
        'fundraising_claim',
      ]),
    },
  ] satisfies Contribution[];
}

const build = (list: readonly Contribution[]) =>
  offlineSnapshot(tx, {
    tenantId: randomUUID(),
    tenant,
    contributions: list,
    classification,
    at: new Date('2026-10-23T09:30:00.000Z'),
    maxBytes: 1024 * 1024,
  });

describe('buildSnapshot', () => {
  it('writes every table of the model, in its order', async () => {
    const { script, counts } = await build(contributions());

    expect(Object.keys(counts)).toEqual(warehouseTableNames);
    expect([...script.matchAll(/^CREATE TABLE "(\w+)"/gm)].map((match) => match[1])).toEqual(
      warehouseTableNames.map(starName),
    );
    // A view of the current rows of each table that keeps history.
    expect([...script.matchAll(/^CREATE VIEW "(\w+)"/gm)].map((match) => match[1])).toEqual(
      warehouseTableNames.filter(keepsHistory).map((name) => `${starName(name)}_current`),
    );
    expect(new Set(warehouseTableNames.map(starName)).size).toBe(warehouseTableNames.length);
  });

  it("builds the date table from the commitments' days, with the tenant's fiscal year", async () => {
    const commitment = (committed_on: string, current_amount_minor = 1_000) => ({
      id: randomUUID(),
      programme_id: randomUUID(),
      organisation_id: randomUUID(),
      amount_minor: 1_000,
      current_amount_minor,
      currency: 'GBP',
      committed_on,
    });
    // The last one's offer was withdrawn.
    const read = vi.fn(() =>
      Promise.resolve([
        commitment('2026-03-31'),
        commitment('2026-04-02'),
        commitment('2026-04-01', 0),
      ]),
    );

    const { script, counts } = await build(contributions({ commitment: read }));

    expect(read).toHaveBeenCalledWith(tx, tenant);
    expect(counts['date']).toBe(3);
    expect(script).toContain('2026-03-31\t2026\t1\t3\t2025\t4\n');
    expect(script).toContain('2026-04-01\t2026\t2\t4\t2026\t1\n');
    expect(script).toContain('2026-04-02\t2026\t2\t4\t2026\t1\n');
    // And the rollup: one programme a commitment, each in its month, and no offer withdrawn (#1207).
    expect(counts['commitment_month']).toBe(2);
    expect(script).toMatch(/\t2026-03-01\t[0-9a-f-]{36}\tGBP\t1\t1000\n/);
  });

  it('reads a table only from the module that owns it', async () => {
    const stray = vi.fn(() => Promise.resolve([]));
    const [party, ...others] = contributions();

    await build([{ module: 'party', tables: { ...party?.tables, programme: stray } }, ...others]);

    expect(stray).not.toHaveBeenCalled();
  });

  it('fails when a module that owns a table feeds nothing', async () => {
    const [party] = contributions();
    await expect(build([party as Contribution])).rejects.toThrow(
      /No module feeds the warehouse table programme/,
    );
  });
});
