// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AuditEventPage } from '@pixel-scientists/domain/platform/audit-log';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { RecordHistory } from './RecordHistory.tsx';
import { fieldLabel, valueText } from './words.ts';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;

const page: AuditEventPage = {
  events: [
    {
      id: id(1),
      occurredAt: '2027-02-01T10:05:00.000Z',
      action: 'grants.application.status_changed',
      entityType: 'grants.application',
      entityId: id(9),
      actor: { kind: 'staff', membershipId: id(2), name: 'Sam Patel' },
      changes: { 'grants.grant_status.status': { before: 'under_offer', after: 'awarded' } },
    },
  ],
  nextCursor: 'next',
};

describe('the record history panel', () => {
  it('reads nothing until opened, then lists who changed what and narrows by person', async () => {
    const load = vi.fn((query: object) =>
      Promise.resolve('cursor' in query ? { events: [], nextCursor: null } : page),
    );
    render(<RecordHistory load={load} what="this grant" />);
    expect(load).not.toHaveBeenCalled();
    expect(screen.getByText('Every change to this grant, who made it and when.')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Show the history' }));
    expect(await screen.findByText(/by Sam Patel/)).toBeTruthy();
    expect(screen.getByText('under_offer')).toBeTruthy();
    expect(screen.getByText(/1 February 2027/)).toBeTruthy();
    expect(load).toHaveBeenLastCalledWith({});

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Who' }), 'Sam Patel');
    expect(load).toHaveBeenLastCalledWith({ by: id(2) });

    await userEvent.click(await screen.findByRole('button', { name: 'Show older changes' }));
    expect(load).toHaveBeenLastCalledWith({ by: id(2), cursor: 'next' });
  });

  it('shows what a field said before when only that is kept', async () => {
    const [event] = page.events;
    if (event === undefined) throw new Error('No event.');
    const changes = { 'governance.risk.title': { before: 'Fire at the hall' } };
    render(
      <RecordHistory
        load={() => Promise.resolve({ events: [{ ...event, changes }], nextCursor: null })}
        what="this risk"
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show the history' }));
    expect((await screen.findByText('Fire at the hall')).parentElement?.textContent).toBe(
      'Title changed. It said: Fire at the hall',
    );
  });

  it('does not say a field changed for an answer from a phone that nobody used', async () => {
    const [event] = page.events;
    if (event === undefined) throw new Error('No event.');
    const unused = {
      ...event,
      action: 'assure.visit.phone_answers_not_used',
      changes: { 'assure.monitoring_visit.findings': { before: 'Open and busy.' } },
    };
    render(
      <RecordHistory
        load={() => Promise.resolve({ events: [unused], nextCursor: null })}
        what="this visit"
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show the history' }));
    expect(await screen.findByText('Visit phone answers not used')).toBeTruthy();
    expect(screen.getByText('Open and busy.').parentElement?.textContent).toBe(
      'Findings: Open and busy.',
    );
  });

  it('shows amounts as money, in the currency of the event or else of the record (#1076)', async () => {
    const [event] = page.events;
    if (event === undefined) throw new Error('No event.');
    const amounts = (currency?: object) => ({
      'grants.budget_line.actual_minor': { before: [241_100], after: [2_193_600] },
      ...currency,
    });
    render(
      <RecordHistory
        load={() =>
          Promise.resolve({
            events: [
              { ...event, changes: amounts() },
              {
                ...event,
                id: id(3),
                changes: amounts({ 'grants.decision.currency': { after: 'EUR' } }),
              },
            ],
            nextCursor: null,
          })
        }
        what="this grant"
        currency="GBP"
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show the history' }));
    expect((await screen.findByText('£2,411')).parentElement?.textContent).toBe(
      'Actual: £2,411 to £21,936',
    );
    expect(screen.getByText('€2,411')).toBeTruthy();
  });

  it('says so when nothing is recorded yet', async () => {
    render(
      <RecordHistory
        load={() => Promise.resolve({ events: [], nextCursor: null })}
        what="this form"
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show the history' }));
    expect(await screen.findByText('Nothing has been recorded about this form yet.')).toBeTruthy();
  });
});

describe('words for what changed', () => {
  it('names a field without the parts only the database needs', () => {
    expect(fieldLabel('finder.bid.stage_id')).toBe('Stage');
    expect(fieldLabel('finder.bid.asked_minor')).toBe('Asked');
    expect(fieldLabel('party.person.id')).toBe('Id');
  });

  it('writes an amount without a sign where the currency is not known', () => {
    expect(valueText(4_500_000, 'dca.contract.value_minor')).toBe('45,000.00');
    expect(valueText(4_500_000, 'dca.contract.value_minor', 'GBP')).toBe('£45,000');
    expect(valueText(12, 'grants.budget_line.year', 'GBP')).toBe('12');
  });

  it('writes a day as people do, and leaves anything else as it was kept', () => {
    expect(valueText('2026-12-01')).toBe('1 December 2026');
    expect(valueText('2026-12-01T12:05:00.000Z')).toMatch(/^1 December 2026, /);
    expect(valueText('2026-13-45')).toBe('2026-13-45');
    expect(valueText('2026-12')).toBe('2026-12');
  });
});
