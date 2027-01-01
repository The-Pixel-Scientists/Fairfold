// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { candidateNoticeEmail } from './notices.ts';

describe('the email that tells a candidate there is news', () => {
  it('does not call a first interview a changed one (#1151)', () => {
    const { subject, text } = candidateNoticeEmail('interview', {
      organisation: 'Northfield Trust',
      givenName: 'Ada',
      link: 'https://apply.example.org/northfield/jobs/applications',
    });
    // The same email goes for a first booking, a new time and a cancelled one.
    expect(subject).toBe('There is news about your interview: Northfield Trust');
    expect(`${subject} ${text}`).not.toMatch(/changed/);
  });
});
