// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { REPLY_MARKER } from '../../contracts/index.ts';
import { messageEmail } from './email.ts';

const values = {
  givenName: 'Ada',
  portalBase: 'https://portal.example.org/riverside',
  applicationId: '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5',
  conversationId: '6c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5',
  funder: 'Riverside Trust',
  programme: 'Community Grants',
  words: { subject: 'Your start date', body: 'Synthetic words.\n\nMore of them.' },
  takesReplies: true,
};
const link = `${values.portalBase}/applications/${values.applicationId}/messages/${values.conversationId}`;

describe('messageEmail', () => {
  it('carries the message, under the line a reply goes above, and links to the conversation', () => {
    const email = messageEmail(values);

    expect(email.subject).toBe('Your start date');
    expect(email.text.startsWith(`${REPLY_MARKER}\n\nSynthetic words.\n\nMore of them.\n`)).toBe(
      true,
    );
    expect(email.text).toContain('Riverside Trust\nCommunity Grants');
    expect(email.text).toContain('Reply to this email');
    expect(email.text.endsWith(link)).toBe(true);
  });

  it('asks for no reply by email where none would arrive', () => {
    const { text } = messageEmail({ ...values, takesReplies: false });

    expect(text).not.toContain(REPLY_MARKER);
    expect(text).not.toContain('Reply to this email');
    expect(text).toContain('We cannot take replies to this email.');
    expect(text).toContain(link);
  });

  it('links to the agreement where the conversation is about it', () => {
    const { text } = messageEmail({ ...values, aboutAgreement: true });

    expect(text).toContain(
      `The agreement is here:\n${values.portalBase}/applications/${values.applicationId}/agreement`,
    );
    expect(text.endsWith(link)).toBe(true);
  });

  it('says only that a message is waiting where its words were kept out', () => {
    const email = messageEmail({ ...values, words: null, takesReplies: false });

    expect(email.subject).toBe('You have a new message about your application');
    expect(email.text).toContain('Dear Ada,');
    expect(email.text).toContain(link);
    expect(JSON.stringify(email)).not.toMatch(/Synthetic|start date/);
  });

  it('addresses an applicant with no given name as the applicant', () => {
    for (const givenName of [null, '']) {
      const { text } = messageEmail({ ...values, givenName, words: null, takesReplies: false });
      expect(text).toContain('Dear applicant,');
    }
  });
});
