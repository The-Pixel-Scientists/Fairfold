// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What somebody wrote in a reply, without the email it answers (ADR 0096).
// Every email that takes replies starts with REPLY_MARKER, so a reply that
// quotes it ends above that line. Mail programs put a line or two of their
// own between the two, such as "On 3 March, Riverside Fund wrote:", which go
// as well. Where nothing is left above the marker the person wrote below or
// between the quoted lines, so the whole email is kept rather than guessed at.

import { REPLY_MARKER } from '@pixel-scientists/grants/contracts';
import { MAX_STORED_MESSAGE_LENGTH, storedBody } from '@pixel-scientists/domain/notes';

import type { Header } from './mime.ts';

/** The marker's words, found through whatever a mail program put around or between them. */
const MARKER_WORDS = REPLY_MARKER.replaceAll('-', '').trim().toLowerCase().split(' ');

const CUT = '\n\n(The rest of this email was too long to keep.)';

/** What a message says when its email said nothing. */
export const NO_WORDS = 'This email had no words.';
export const ONLY_FILES = 'This email had no words, only what is attached.';

/** Lines that only separate a reply from what it quotes. */
const isRule = (line: string) =>
  /^[\s>*_-]*$/.test(line) || /^[\s>*_-]*original message[\s*_-]*$/i.test(line);

/** "On 3 March 2027 at 10:12, Riverside Fund <grants@example.org> wrote:" and its translations. */
const isAttribution = (paragraph: string) =>
  /:[\s>*]*$/.test(paragraph) && (paragraph.includes('@') || /\bwrote:[\s>*]*$/i.test(paragraph));

/** Outlook's "From: ... Sent: ... To: ... Subject: ..." above the email it quotes. */
const isHeaderBlock = (lines: readonly string[]) =>
  lines.length >= 3 &&
  /^[\s>*]*(?:from|de|von|van|da|från|fra|od)\s*\*?\s*:/i.test(lines[0] ?? '') &&
  lines.every((line) => /^[\s>*]*\p{L}[\p{L} .-]{0,20}\*?\s*:/u.test(line));

/** The index of the line the marker starts on, or -1. A quoting program may wrap it over two. */
function markerLine(lines: readonly string[]): number {
  const words = (text: string) =>
    text
      .toLowerCase()
      .split(/[\s>*-]+/)
      .filter(Boolean);
  return lines.findIndex((line, index) => {
    const found = words(`${line}\n${lines[index + 1] ?? ''}`);
    const from = found.indexOf(MARKER_WORDS[0] ?? '');
    return (
      from >= 0 &&
      words(line).includes(MARKER_WORDS[0] ?? '') &&
      MARKER_WORDS.every((word, at) => found[from + at] === word)
    );
  });
}

/** What the person wrote, as the conversation keeps it, or null when they wrote nothing. */
export function replyText(text: string): string | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const marker = markerLine(lines);
  if (marker === -1) return wholeText(text);
  const above = lines.slice(0, marker);
  const drop = () => {
    while (above.length > 0 && isRule(above.at(-1) ?? '')) above.pop();
  };
  drop();
  // The last paragraph, less a line some programs draw above what they quote.
  let start = above.findLastIndex((line) => line.trim() === '') + 1;
  while (start < above.length && isRule(above[start] ?? '')) start += 1;
  const last = above.slice(start);
  if (isAttribution(last.join('\n')) || isHeaderBlock(last)) {
    above.length = start;
    drop();
  }
  const written = wholeText(above.join('\n'));
  if (written !== null) return written;
  // Only unquoted lines below the marker can be the person's own.
  const quotes = lines.some((line) => /^\s*>/.test(line));
  const below = lines.slice(marker + 1).filter((line) => !/^\s*>/.test(line));
  return quotes && wholeText(below.join('\n')) !== null ? wholeText(text) : null;
}

/** All an email says, as a conversation keeps it, or null when it says nothing. */
export function wholeText(text: string): string | null {
  const stored = storedBody(text);
  if (stored === null) return null;
  return stored.cut
    ? `${Array.from(stored.body)
        .slice(0, MAX_STORED_MESSAGE_LENGTH - CUT.length)
        .join('')}${CUT}`
    : stored.body;
}

/** Whether a program sent it, such as an out-of-office reply (RFC 3834). */
export function isAutomaticReply(headers: readonly Header[]): boolean {
  return headers.some(
    ({ name, value }) =>
      (name === 'auto-submitted' && !/^no\b/i.test(value)) ||
      name === 'x-autoreply' ||
      name === 'x-autorespond' ||
      (name === 'precedence' && /^auto_reply$/i.test(value)),
  );
}
