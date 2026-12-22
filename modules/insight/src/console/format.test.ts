// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { groupWords, periodShort, periodWords, plainName, tableWords } from './format.ts';

describe('a period of time in words', () => {
  it('reads a financial year from its first month to its last', () => {
    expect(periodWords('2025-04/2026-03', 'financial_year')).toBe('April 2025 to March 2026');
    expect(periodShort('2025-04/2026-03', 'financial_year')).toBe('2025/26');
    expect(periodWords('2026-01/2026-12', 'financial_year')).toBe('January 2026 to December 2026');
    expect(periodShort('2026-01/2026-12', 'financial_year')).toBe('2026');
  });

  it('reads months, quarters and years as before', () => {
    expect(periodWords('2026-03', 'month')).toBe('March 2026');
    expect(periodWords('2026-Q1', 'quarter')).toBe('January to March 2026');
    expect(periodShort('2026-Q1', 'quarter')).toBe('Q1 2026');
    expect(periodWords('2026', 'year')).toBe('2026');
  });

  it('names a group by financial year in words', () => {
    expect(groupWords('financial_year.settled_on')).toBe('Settled on, by financial year');
    expect(groupWords('quarter.settled_on')).toBe('Settled on, by quarter');
  });
});

describe('a warehouse table in words', () => {
  it('goes by the name of its tool people see, never by the tool’s code', () => {
    expect(tableWords('assure_visit')).toBe('Due Diligence: visit');
    expect(tableWords('privacy_dpia')).toBe('Data Protection: DPIA');
    expect(tableWords('engage_event_attendee')).toBe('Communications: event attendee');
    expect(tableWords('finance_payment_run')).toBe('Payments: payment run');
    expect(tableWords('crm_list_member')).toBe('CRM list member');
    expect(tableWords('governance_meeting')).toBe('Governance meeting');
    expect(tableWords('grants_application')).toBe('Grants application');
  });

  it('names a column holding a record’s id by the record', () => {
    expect(groupWords('board_id')).toBe('Board');
    expect(groupWords('id')).toBe('Id');
  });

  it('leaves a table named for no tool as it reads', () => {
    expect(tableWords('organisation')).toBe('Organisation');
    expect(tableWords('commitment_month')).toBe('Commitment month');
    expect(plainName('ico_told_at')).toBe('ICO told at');
  });
});
