// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { appointmentReminderEmail, caseMessages, clientInputSchema } from './index.ts';

const someone = {
  givenName: 'Synthetic',
  familyName: '',
  knownAs: '',
  pronouns: '',
  bornOn: null,
  email: '',
  emailReminders: false,
  phone: '',
  address: '',
  language: '',
  contactAdvice: '',
  emergencyContact: '',
};

describe('a reminder of an appointment', () => {
  // Somebody else may read it (ADR 0099): a word added here has to be safe in their hands.
  it('is told the day and the time, and nothing else it could give away', () => {
    expect(appointmentReminderEmail({ day: 'Thursday 4 March 2027', time: '2:30pm' })).toEqual({
      subject: 'Appointment reminder',
      text: `Hello,

You have an appointment on Thursday 4 March 2027 at 2:30pm.

To change it, or to stop these reminders, speak to the person you arranged it with.

This email was sent automatically. Please do not reply to it.`,
    });
  });

  it('needs an address to go to, and says so beside it', () => {
    expect(clientInputSchema.safeParse(someone).success).toBe(true);
    const agreed = { ...someone, emailReminders: true };
    expect(clientInputSchema.safeParse({ ...agreed, email: 'a@example.org' }).success).toBe(true);
    expect(clientInputSchema.safeParse(agreed).error?.issues).toEqual([
      expect.objectContaining({ path: ['email'], message: caseMessages.remindersEmail }),
    ]);
  });
});
