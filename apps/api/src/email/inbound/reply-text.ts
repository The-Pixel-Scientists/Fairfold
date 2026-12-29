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

/**
 * "On 3 March 2027 at 10:12, Riverside Fund <grants@example.org> wrote:" and
 * its translations: a paragraph that ends in a colon and says "wrote", or
 * names an address the way a mail program does, in angle brackets or beside
 * a time of day or a year. A person's own sentence that ends in a colon and
 * gives an address, such as "Please write to me at jo@example.org or my
 * colleague:", has none of those and is kept as theirs.
 */
const isAttribution = (paragraph: string) =>
  /:[\s>*]*$/.test(paragraph) &&
  (/\bwrote:[\s>*]*$/i.test(paragraph) ||
    /<[^<>\s]+@[^<>\s]+>/.test(paragraph) ||
    (paragraph.includes('@') && /\b\d{1,2}[:.h]\d{2}\b|\b(?:19|20)\d{2}\b/.test(paragraph)));

/** Outlook's "From: ... Sent: ... To: ... Subject: ..." above the email it quotes. */
const isHeaderBlock = (lines: readonly string[]) =>
  lines.length >= 3 &&
  /^[\s>*]*(?:from|de|von|van|da|från|fra|od|oddi wrth)\s*\*?\s*:/i.test(lines[0] ?? '') &&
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

/** The lines looked at for a quoted email's start: far more than anybody writes above one. */
const MAX_LINES_READ = 5000;
/** The most lines a mail program's "On ... wrote:" is wrapped over. */
const MAX_ATTRIBUTION_LINES = 4;

const isMarked = (line: string) => /^\s*>/.test(line);

/** The time of day, which a program gives with the date of the email it quotes. */
const TIME = /\b\d{1,2}[:.h]\d{2}\b/;
/** When it was sent or what it was about, which "From: 1 March, To: 5 March" does not say. */
const SENT_OR_ABOUT =
  /^[\s>*]*(?:sent|date|subject|gesendet|datum|betreff|envoyé|objet|enviad[oa]|fecha|asunto|assunto|inviato|data|oggetto|verzonden|onderwerp|sendt|skickat|dato|emne|ämne|anfonwyd|dyddiad|pwnc)\s*\*?\s*:/i;

/** Where the earlier email under somebody's words begins, or -1. */
function quoteStart(lines: readonly string[]): number {
  return lines.findIndex((line, index) => {
    if (/^[\s>*_-]*(?:original|forwarded) message[\s*_-]*$/i.test(line)) return true;
    const block = lines.slice(index, index + 3);
    if (isHeaderBlock(block) && block.some((each) => SENT_OR_ABOUT.test(each))) return true;
    // It ends in a colon, and is followed by a quote or has a time in it. A sentence that leads into
    // a list, such as "send these to a@example.org by 3 March:", is the person's own.
    if (line.trim() === '' || !isRule(lines[index - 1] ?? '')) return false;
    const paragraph: string[] = [];
    for (const next of lines.slice(index, index + MAX_ATTRIBUTION_LINES)) {
      // Apple Mail marks its own line as it does what it quotes.
      if (next.trim() === '' || isMarked(next) !== isMarked(line)) break;
      paragraph.push(next);
      if (/:\s*$/.test(next)) break;
    }
    const joined = paragraph.join('\n');
    const under = lines.slice(index + paragraph.length).find((next) => next.trim() !== '');
    return (
      isAttribution(joined) &&
      /\d/.test(joined) &&
      (TIME.test(joined) || (under !== undefined && !isMarked(line) && isMarked(under)))
    );
  });
}

/**
 * What the person wrote themselves in an email that does not answer one of Fairfold's: the words
 * above the earlier emails quoted under them. Null where nothing is quoted, or where they may have
 * written under or among it, so the whole email is all there is to offer.
 */
export function newWords(text: string): string | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').slice(0, MAX_LINES_READ);
  const start = quoteStart(lines);
  if (start === -1) return null;
  const above = lines.slice(0, start);
  while (above.length > 0 && isRule(above.at(-1) ?? '')) above.pop();
  const quoted = lines.slice(start);
  const marks = quoted.findIndex(isMarked);
  // Words with no quote mark after ones that have it are the person's own.
  const among =
    marks !== -1 && quoted.slice(marks).some((line) => line.trim() !== '' && !isMarked(line));
  return among ? null : wholeText(above.join('\n'));
}

/** All an email says, as a conversation keeps it, or null when it says nothing. */
export function wholeText(text: string): string | null {
  // Cut to well past the longest kept before it is taken apart, one character at a time.
  const stored = storedBody(text.slice(0, MAX_STORED_MESSAGE_LENGTH * 4));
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
