// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The email that reminds a client of an appointment (ADR 0099). Somebody
// else may read their email, so it says when and nothing more: not who it is
// from, what the service is, what the appointment is for, who it is with or
// where. It does not use their name either. The settings page shows these
// words before a service is set to send them.

/** The most days before an appointment that its reminder can go. */
export const MAX_REMINDER_DAYS = 7;

export function appointmentReminderEmail(when: { readonly day: string; readonly time: string }): {
  readonly subject: string;
  readonly text: string;
} {
  return {
    subject: 'Appointment reminder',
    text: [
      'Hello,',
      '',
      `You have an appointment on ${when.day} at ${when.time}.`,
      '',
      'To change it, or to stop these reminders, speak to the person you arranged it with.',
      '',
      'This email was sent automatically. Please do not reply to it.',
    ].join('\n'),
  };
}
