// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An email pasted in as words, made into the file a mail program would have
// saved, so it is read, checked and filed the same way as one. Everything
// typed goes in encoded, so no line of it can pass for a header.

/** What a member types of an email they cannot save. The addresses are checked already. */
export interface PastedEmail {
  readonly from: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly sentAt: Date;
  readonly body: string;
}

function base64(text: string): string {
  let bytes = '';
  for (const byte of new TextEncoder().encode(text)) bytes += String.fromCharCode(byte);
  return btoa(bytes);
}

/** Words for a header, in pieces short enough for one line each. */
function headerWords(text: string): string {
  const letters = Array.from(text);
  const pieces: string[] = [];
  for (let at = 0; at < letters.length; at += 12) {
    pieces.push(`=?UTF-8?B?${base64(letters.slice(at, at + 12).join(''))}?=`);
  }
  return pieces.join('\r\n ');
}

/** The email as an .eml file. It has no Message-ID, since only the mail program knows it. */
export function pastedEmail({ from, to, subject, sentAt, body }: PastedEmail): File {
  const lines = base64(body).match(/.{1,76}/g) ?? [];
  const text = [
    `From: <${from}>`,
    ...(to.length === 0 ? [] : [`To: ${to.map((address) => `<${address}>`).join(',\r\n ')}`]),
    `Subject: ${headerWords(subject)}`,
    `Date: ${sentAt.toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...lines,
    '',
  ].join('\r\n');
  return new File([text], 'email.eml', { type: 'message/rfc822' });
}
