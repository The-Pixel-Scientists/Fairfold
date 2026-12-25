// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words and the timing of the emails about a breach's 72 hours and about
// reviews. What they never say is tested with the send.

import { describe, expect, it } from 'vitest';

import { breachReminderKind, deadlineReminderEmail } from './reminders.ts';

const HOUR = 3_600_000;
const deadline = new Date('2026-12-24T13:20:00Z');
const at = (hours: number) => new Date(deadline.getTime() - hours * HOUR);
const link = 'https://console.example.org/funder/privacy?view=breach&id=1';

const email = (change: Partial<Parameters<typeof deadlineReminderEmail>[0]> = {}) =>
  deadlineReminderEmail({
    subject: 'breach',
    kind: 'due_soon',
    dueOn: '2026-12-24',
    deadline,
    late: false,
    timeZone: 'Europe/London',
    title: null,
    givenName: 'Ada',
    regulator: 'ICO',
    link,
    ...change,
  });

describe('breachReminderKind', () => {
  it('waits for the last 36 hours, then says it is late', () => {
    expect(breachReminderKind(at(72), deadline)).toBeNull();
    expect(breachReminderKind(at(36.01), deadline)).toBeNull();
    expect(breachReminderKind(at(36), deadline)).toBe('due_soon');
    expect(breachReminderKind(at(0), deadline)).toBe('due_soon');
    expect(breachReminderKind(at(-0.01), deadline)).toBe('overdue');
  });

  it('gives 12 hours or more whatever time of day the clock started', () => {
    // A scan every 24 hours meets the last 36 before 12 are left.
    for (let start = 0; start < 24; start += 1) {
      const left = Array.from({ length: 4 }, (_, day) => 72 - start - day * 24);
      const first = left.find((hours) => breachReminderKind(at(hours), deadline) === 'due_soon');
      expect(first).toBeGreaterThan(12);
    }
  });
});

describe('deadlineReminderEmail', () => {
  it('gives a breach its hour and day, and what to do', () => {
    const soon = email();
    expect(soon.subject).toBe('Data breach: tell the ICO by 1:20pm on Thursday 24 December 2026');
    expect(soon.text).toContain('Hello Ada,');
    expect(soon.text).toContain('nobody has recorded telling them');
    expect(soon.text).toContain(`Open it here: ${link}`);
    expect(email({ kind: 'overdue', late: true }).text).toContain(
      'ended at 1:20pm on Thursday 24 December 2026',
    );
  });

  it('tells colleagues of a new breach, and does not promise time that has gone', () => {
    const recorded = email({ kind: 'recorded' });
    expect(recorded.subject).toBe('A personal data breach has been recorded');
    expect(recorded.text).toContain('must be told within 72 hours, by 1:20pm');
    expect(email({ kind: 'recorded', late: true }).text).toContain('had to be told');
  });

  it('names an impact assessment, and never says whose records a hold is about', () => {
    const dpia = email({ subject: 'dpia', title: 'Grant scoring', deadline: null });
    expect(dpia.subject).toBe('Impact assessment due for review on Thursday 24 December 2026');
    expect(dpia.text).toContain('The impact assessment “Grant scoring” is due for review');
    const hold = email({
      subject: 'hold',
      kind: 'overdue',
      deadline: null,
      givenName: null,
      link: null,
    });
    expect(hold.subject).toBe('Legal hold review overdue since Thursday 24 December 2026');
    expect(hold.text).toContain('Hello there,');
    expect(hold.text).toContain('open it from Data Protection, under Legal holds.');
    expect(hold.text).toContain('It does not say whose records are held');
  });

  it('calls the regulator what the organisation does', () => {
    const { subject, text } = email({ regulator: 'Data Protection Commission' });
    expect(subject).toContain('tell the Data Protection Commission by');
    expect(text).toContain('you told the Data Protection Commission');
    expect(`${subject} ${text}`).not.toContain('ICO');
  });
});
