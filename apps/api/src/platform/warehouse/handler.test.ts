// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import { classification } from '@pixel-scientists/db/classification';
import { warehouseTableNames } from '@pixel-scientists/domain/warehouse';
import { describe, expect, it, vi } from 'vitest';

import { offlineSnapshot } from '../../../test/offline-snapshot.ts';
import { ApiError } from '../../problems.ts';
import { countField, warehouseSnapshotHandler } from './handler.ts';
import type { Contribution } from './snapshot.ts';

describe('countField', () => {
  it('names each table by a different classified column that keeps its value in the audit log', () => {
    const fields = warehouseTableNames.map(countField);

    expect(new Set(fields).size).toBe(fields.length);
    for (const field of fields) {
      const dot = field.lastIndexOf('.');
      const column = classification[field.slice(0, dot)]?.[field.slice(dot + 1)];
      expect(['public', 'internal'], field).toContain(column?.sensitivity);
    }
  });
});

describe('warehouseSnapshotHandler', () => {
  const tenant = randomUUID();
  const record = vi.fn();
  /**
   * A transaction that answers the tenant query and the switched-on tools,
   * and a context that records audit events.
   */
  const call = (handler: ReturnType<typeof warehouseSnapshotHandler>, on: string[] = ['forms']) =>
    handler({
      tx: {
        $extendTables: () => ({
          selectFrom: () => ({
            select: () => ({
              where: () => ({
                executeTakeFirstOrThrow: () =>
                  Promise.resolve({ timezone: 'Europe/London', fiscal_year_start_month: 4 }),
                execute: () => Promise.resolve(on.map((module) => ({ module }))),
              }),
            }),
          }),
        }),
      },
      context: { session: { tenant }, audit: { record } },
      input: {},
    } as never);

  const rows = Array.from({ length: 50 }, () => ({
    id: randomUUID(),
    status: 'active',
    name: 'Northfield Allotment Society',
    legal_form: 'charity',
    website: null,
    org_id: null,
    org_id_verified: null,
    created_at: '2026-10-01T10:00:00.000Z',
    identifier_gb_chc: null,
    identifier_gb_sc: null,
    identifier_gb_nic: null,
    identifier_gb_coh: null,
    identifier_gb_mpr: null,
    identifier_xi_ror: null,
  }));
  const feeds = (list: readonly Record<string, unknown>[]): Contribution[] => [
    {
      module: 'party',
      tables: {
        organisation: () => Promise.resolve(list),
        organisation_identifier: () => Promise.resolve([]),
        organisation_field: () => Promise.resolve([]),
        person: () => Promise.resolve([]),
      },
    },
    {
      module: 'grants',
      tables: Object.fromEntries(
        [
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
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'forms',
      tables: {
        forms_form: formsRead,
        forms_response: () => Promise.resolve([]),
        forms_answer: () => Promise.resolve([]),
      },
    },
    {
      module: 'impact',
      tables: Object.fromEntries(
        [
          'impact_framework',
          'impact_outcome',
          'impact_indicator',
          'impact_target',
          'impact_result',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'finance',
      tables: Object.fromEntries(
        [
          'finance_payment',
          'finance_payment_run',
          'finance_payment_run_item',
          'finance_owed',
          'finance_owed_due',
          'finance_owed_receipt',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'governance',
      tables: Object.fromEntries(
        [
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
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'crm',
      tables: Object.fromEntries(
        ['crm_list', 'crm_list_member', 'crm_interaction', 'crm_relationship', 'crm_merge'].map(
          (name) => [name, () => Promise.resolve([])],
        ),
      ),
    },
    {
      module: 'assure',
      tables: Object.fromEntries(
        [
          'assure_register_check',
          'assure_screening',
          'assure_screening_match',
          'assure_checklist',
          'assure_checklist_response',
          'assure_visit',
          'assure_rating',
          'assure_income',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'privacy',
      tables: Object.fromEntries(
        [
          'privacy_rights_request',
          'privacy_breach',
          'privacy_dpia',
          'privacy_activity',
          'privacy_processor',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    { module: 'atlas', tables: { atlas_gap: () => Promise.resolve([]) } },
    {
      module: 'finder',
      tables: {
        finder_opportunity: () => Promise.resolve([]),
        finder_bid: () => Promise.resolve([]),
        finder_report: () => Promise.resolve([]),
      },
    },
    {
      module: 'passport',
      tables: Object.fromEntries(
        ['passport_document', 'passport_year', 'passport_share', 'passport_request'].map((name) => [
          name,
          () => Promise.resolve([]),
        ]),
      ),
    },
    {
      module: 'engage',
      tables: Object.fromEntries(
        [
          'engage_mailing',
          'engage_delivery',
          'engage_story',
          'engage_event',
          'engage_event_attendee',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'funds',
      tables: Object.fromEntries(
        [
          'funds_period',
          'funds_fund',
          'funds_budget',
          'funds_accounts_figure',
          'funds_allocation',
          'funds_budget_move',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'volunteers',
      tables: Object.fromEntries(
        [
          'volunteer_role',
          'volunteer',
          'volunteer_involvement',
          'volunteer_shift',
          'volunteer_booking',
          'volunteer_hours',
          'volunteer_expense',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    { module: 'field', tables: { field_submission: () => Promise.resolve([]) } },
    {
      module: 'people',
      tables: Object.fromEntries(
        ['vacancy', 'job_application', 'job_application_move', 'job_interview', 'job_offer'].map(
          (name) => [name, () => Promise.resolve([])],
        ),
      ),
    },
    {
      module: 'membership',
      tables: Object.fromEntries(
        [
          'member_grade',
          'member',
          'member_application',
          'member_term',
          'member_charge',
          'member_payment',
          'member_booking',
          'member_activity',
          'member_review',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'cases',
      tables: {
        case_service: () => Promise.resolve([]),
        case_month: () => Promise.resolve([]),
      },
    },
    { module: 'connect', tables: { agent_proposal: () => Promise.resolve([]) } },
    {
      module: 'dca',
      tables: Object.fromEntries(
        [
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
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
    {
      module: 'fundraising',
      tables: Object.fromEntries(
        [
          'fundraising_campaign',
          'fundraising_ask',
          'fundraising_promise',
          'fundraising_legacy',
          'fundraising_gift',
          'fundraising_given_back',
          'fundraising_claim',
        ].map((name) => [name, () => Promise.resolve([])]),
      ),
    },
  ];
  const formsRead = vi.fn(() => Promise.resolve([]));

  it('refuses a snapshot past the limit in plain words, and records nothing', async () => {
    record.mockClear();
    const handler = warehouseSnapshotHandler({
      contributions: feeds(rows),
      maxBytes: 2_000,
      build: offlineSnapshot,
    });

    const refused = await call(handler).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({ status: 400 });
    expect((refused as ApiError).detail).toMatch(/50 MB.*operator/);
    expect(record).not.toHaveBeenCalled();
  });

  it('answers the script as SQL and records the export once built', async () => {
    record.mockClear();
    const handler = warehouseSnapshotHandler({
      contributions: feeds(rows),
      now: () => new Date('2026-10-23T09:30:00.000Z'),
      build: offlineSnapshot,
    });

    const reply = await call(handler);

    expect(reply).toMatchObject({
      type: 'application/sql',
      headers: {
        'content-disposition': 'attachment; filename="warehouse-snapshot-2026-10-23.sql"',
      },
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'platform.warehouse.exported',
        entityId: tenant,
        changes: expect.objectContaining({
          [countField('organisation')]: { before: null, after: 50 },
        }) as object,
      }),
    );
  });

  it("reads a switched-off tool's tables as empty, and keeps them in the script", async () => {
    const handler = warehouseSnapshotHandler({
      contributions: feeds([]),
      build: offlineSnapshot,
    });

    formsRead.mockClear();
    const off = (await call(handler, [])) as { body: string };
    expect(formsRead).not.toHaveBeenCalled();
    expect(off.body).toContain('CREATE TABLE "dim_form"');

    await call(handler, ['forms']);
    expect(formsRead).toHaveBeenCalledOnce();
  });
});
