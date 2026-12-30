// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { fillTemplate, shippedOwedTemplates, withoutLate } from './owed.ts';

const values = {
  payer: 'Mill Lane Arts',
  amount: '£450',
  late: '£0',
  due: '14 January 2027',
  reference: 'OWED-12',
  organisation: 'Northfield Foundation',
};

describe('a reminder for money that is not late yet', () => {
  it('never says that nothing is late, whichever wording is chosen', () => {
    for (const { subject, body } of shippedOwedTemplates) {
      const words = fillTemplate(withoutLate(`${subject}\n${body}`), values);
      expect(words).not.toContain('£0');
      expect(words).not.toContain('{{');
    }
  });

  it('leaves out the sentence that says how much is late, and nothing else', () => {
    const [, first] = shippedOwedTemplates;
    expect(
      fillTemplate(withoutLate(first?.body ?? ''), values)
        .split('\n')
        .slice(0, 5),
    ).toEqual([
      'Dear Mill Lane Arts,',
      '',
      'We expected a payment by 14 January 2027 and have not had it yet.',
      '',
      'If you have already paid, thank you, and please ignore this. If not, please pay it as soon as you can and quote OWED-12.',
    ]);
    expect(withoutLate('Hello.\n\n{{ late }} is late\n\nPlease pay {{amount}}.')).toBe(
      'Hello.\n\nPlease pay {{amount}}.',
    );
    expect(withoutLate('Please pay {{amount}} by {{due}}.')).toBe(
      'Please pay {{amount}} by {{due}}.',
    );
  });

  it('keeps words that say nothing else, so a subject is never empty', () => {
    expect(withoutLate('{{late}} is late')).toBe('{{late}} is late');
  });
});

describe('the reminders that ship', () => {
  it('never ask the payer to reply to the email, which has no address a reply reaches', () => {
    for (const { key, body } of shippedOwedTemplates) {
      expect(body, key).not.toMatch(/reply to this (email|message)/i);
    }
    expect(shippedOwedTemplates.filter(({ body }) => body.includes('get in touch'))).toHaveLength(
      3,
    );
  });
});
