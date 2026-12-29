// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words of the emails a conversation sends (ADR 0033, ADR 0096). One
// carries the message itself, with who it is from, what it is about and a
// link to the conversation. Where a member kept the words out, it says only
// that a message is waiting: its subject and text are then fixed, and the
// person's given name and the link are the only values. No email names a
// member.

import { REPLY_MARKER } from '../../contracts/index.ts';

export interface MessageEmail {
  readonly subject: string;
  readonly text: string;
}

export function messageEmail(values: {
  readonly givenName: string | null;
  /** The funder's own portal: the origin and the funder's address, with no slash at the end. */
  readonly portalBase: string;
  readonly applicationId: string;
  readonly conversationId: string;
  readonly funder: string;
  readonly programme: string;
  /** The conversation's subject and the message, or null where a member kept them out. */
  readonly words: { readonly subject: string; readonly body: string } | null;
  /** Whether an email back reaches the conversation. */
  readonly takesReplies: boolean;
  /** Whether the conversation is about the grant agreement, which the email then links to. */
  readonly aboutAgreement?: boolean;
}): MessageEmail {
  const { applicationId, conversationId, words } = values;
  const application = `${values.portalBase}/applications/${encodeURIComponent(applicationId)}`;
  const link = `${application}/messages/${encodeURIComponent(conversationId)}`;
  if (words === null) {
    const name =
      values.givenName === null || values.givenName === '' ? 'applicant' : values.givenName;
    return {
      subject: 'You have a new message about your application',
      text: [
        `Dear ${name},`,
        '',
        `${values.funder} has sent you a message about your application.`,
        '',
        'Sign in to read it and reply:',
        link,
        '',
        'They chose not to put the message in this email, to keep it private.',
      ].join('\n'),
    };
  }
  return {
    subject: words.subject,
    text: marked(
      [
        words.body,
        ...(values.aboutAgreement === true
          ? ['', 'The agreement is here:', `${application}/agreement`]
          : []),
        '',
        '--',
        values.funder,
        values.programme,
        '',
        values.takesReplies
          ? 'Reply to this email, or read the whole conversation and reply there:'
          : 'We cannot take replies to this email. Sign in to read the whole conversation and reply:',
        link,
      ].join('\n'),
      values.takesReplies,
    ),
  };
}

/** The text with the line a reply is written above, where an email back reaches the conversation. */
export const marked = (text: string, takesReplies: boolean): string =>
  takesReplies ? `${REPLY_MARKER}\n\n${text}` : text;
