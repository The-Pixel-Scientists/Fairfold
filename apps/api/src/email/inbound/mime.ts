// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reads an email as it arrived (RFC 5322, with MIME: RFC 2045, 2046, 2047
// and 2231) for the mail log (ADR 0062): its headers, who it is from and to,
// its text and its attachments. A message forwarded as an attachment
// (message/rfc822) is read too: its text follows the outer text, and its
// people and attachments count as the outer message's.
//
// The bytes are handled as latin1 text, one character per byte, so binary
// parts come back unchanged. Character sets are decoded with the runtime's
// TextDecoder; a label it does not know is read as UTF-8, and a malformed
// sequence becomes U+FFFD, never an error. Text that names no character set,
// in a body or a header, is read as UTF-8 where it is UTF-8 and as
// Windows-1252 where it is not, which is what the mail programs that leave
// the label out write. Limits on depth, parts and attachments keep a hostile
// message from costing more than a large one.

import { isUtf8 } from 'node:buffer';

const MAX_DEPTH = 8;
const MAX_PARTS = 300;
const MAX_ATTACHMENTS = 100;
/** The most characters in the headers of one part, and of a whole email: mail servers pass on far fewer. */
export const MAX_HEADERS = 256 * 1024;
export const MAX_ALL_HEADERS = 1024 * 1024;
/** The most read of an email's words, and of the HTML they are in: many times what is kept. */
export const MAX_WORDS = 1024 * 1024;
export const MAX_HTML = 1.5 * 1024 * 1024;
/** The most read of a subject or a file's name. */
const MAX_LINE = 10_000;
/** The most character sets one line is written in. */
const MAX_CHARSETS = 10;
/** The longest line between parts. The standard allows 70 characters. */
const MAX_BOUNDARY = 200;
/** The most read of a list of addresses, and of one of them. */
const MAX_ADDRESS_LIST = 200_000;
/** As it was sent, where an encoded name is up to four times as long as it reads. */
const MAX_ADDRESS_ENTRY = 4000;

export interface Header {
  /** Lower case. */
  readonly name: string;
  /** Unfolded, as it was sent: encoded words are not decoded. */
  readonly value: string;
}

export interface Mailbox {
  readonly name: string | null;
  /** Lower case. */
  readonly address: string;
}

export interface Attachment {
  readonly name: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

export interface ParsedMessage {
  readonly headers: readonly Header[];
  readonly messageId: string | null;
  readonly subject: string;
  readonly date: Date | null;
  readonly from: Mailbox | null;
  /**
   * Set when Outlook says the sender is in the same organisation as whoever saved the message, and
   * gives no internet address for them. Their name then stands in for the address.
   */
  readonly fromInside?: true;
  readonly to: readonly Mailbox[];
  readonly cc: readonly Mailbox[];
  /** The people of any message forwarded as an attachment. */
  readonly forwarded: readonly Mailbox[];
  readonly text: string;
  readonly attachments: readonly Attachment[];
  /** More attachments than Fairfold reads: the rest were left out. */
  readonly attachmentsCut: boolean;
}

export class UnreadableMessage extends Error {
  constructor(reason: string) {
    super(`The message could not be read: ${reason}.`);
    this.name = 'UnreadableMessage';
  }
}

/** Bytes as text, one character for each, read where they are and not copied first. */
const latin1 = (bytes: Uint8Array, most = bytes.byteLength) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1', 0, most);

/** The headers and body of an entity, both as latin1 text. */
function split(raw: string): { head: string; body: string } {
  // A part may have no headers at all, and then starts with the empty line (RFC 2046, 5.1).
  const bare = /^\r?\n/.exec(raw);
  if (bare !== null) return { head: '', body: raw.slice(bare[0].length) };
  const match = /\r?\n\r?\n/.exec(raw);
  if (match === null) return { head: raw, body: '' };
  return { head: raw.slice(0, match.index), body: raw.slice(match.index + match[0].length) };
}

/** Unfolds a header block into its fields (RFC 5322, 2.2.3). */
export function readHeaders(head: string): Header[] {
  const headers: Header[] = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length > 0) {
      const last = headers.pop() as Header;
      headers.push({ name: last.name, value: `${last.value} ${line.trim()}` });
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    headers.push({
      name: line.slice(0, colon).trim().toLowerCase(),
      value: line.slice(colon + 1).trim(),
    });
  }
  return headers;
}

/** The headers of a whole message, read without its body. */
export function messageHeaders(bytes: Uint8Array): Header[] {
  const { head } = split(latin1(bytes, MAX_HEADERS + 4));
  if (head.length > MAX_HEADERS) throw new UnreadableMessage('its headers are too long');
  return readHeaders(head);
}

const header = (headers: readonly Header[], name: string) =>
  headers.find((field) => field.name === name)?.value;

type Decoder = InstanceType<typeof TextDecoder>;

const UTF_8 = new TextDecoder('utf-8');
const WINDOWS_1252 = new TextDecoder('windows-1252');
/** The character sets met so far, by the names an email gives them. The runtime knows about 200. */
const decoders = new Map([['utf-8', UTF_8]]);

/** The decoder for a character set, or undefined where the email names none or one nobody knows. */
function decoderFor(charset: string | undefined): Decoder | undefined {
  const label = (charset ?? '').trim().toLowerCase();
  if (label === '' || label === 'us-ascii') return undefined;
  const known = decoders.get(label);
  if (known !== undefined) return known;
  try {
    const decoder = new TextDecoder(label);
    decoders.set(label, decoder);
    return decoder;
  } catch {
    return undefined;
  }
}

/** Bytes as text: by the decoder given, or else as UTF-8 where they are that and Windows-1252 where not. */
const decode = (bytes: Uint8Array, decoder: Decoder | undefined): string =>
  (decoder ?? (isUtf8(bytes) ? UTF_8 : WINDOWS_1252)).decode(bytes);

/** Header text outside any encoded word: bytes above ASCII are UTF-8 (RFC 6532), or Windows-1252. */
const rawWords = (text: string): string =>
  /[\x80-\xff]/.test(text) ? decode(Buffer.from(text, 'latin1'), undefined) : text;

/** The number a hex digit stands for, or -1. */
const hexDigit = (code: number) =>
  code >= 48 && code <= 57
    ? code - 48
    : (code | 32) >= 97 && (code | 32) <= 102
      ? (code | 32) - 87
      : -1;

/** Undoes quoted-printable, or in a header its Q encoding, where "_" is a space. */
function decodeQuotedPrintable(text: string, inHeader: boolean): Buffer {
  const out = Buffer.allocUnsafe(text.length);
  let length = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 61) {
      const high = hexDigit(text.charCodeAt(at + 1));
      const low = hexDigit(text.charCodeAt(at + 2));
      if (high >= 0 && low >= 0) {
        out[length++] = high * 16 + low;
        at += 2;
        continue;
      }
      // A line that ends in "=" goes on on the next.
      const after = text.charCodeAt(at + 1);
      const ends = after === 10 ? 1 : after === 13 && text.charCodeAt(at + 2) === 10 ? 2 : 0;
      if (ends > 0 && !inHeader) {
        at += ends;
        continue;
      }
    }
    out[length++] = inHeader && code === 95 ? 32 : code;
  }
  return out.subarray(0, length);
}

/**
 * Decodes RFC 2047 encoded words; whitespace between two of them goes. With `sent`, the value is
 * a header's bytes as they arrived, and what is outside the encoded words is read as text too.
 */
function words(value: string, sent: boolean): string {
  const outside = sent ? rawWords : (text: string) => text;
  const word = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;
  const joined = value.replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?)/g, '$1');
  const met = new Map<string, Decoder | undefined>();
  const out: string[] = [];
  let at = 0;
  // Words side by side in one character set are one run of bytes: some programs cut a character in two.
  let run: Buffer[] = [];
  let runIn = '';
  const endRun = () => {
    if (run.length === 0) return;
    if (!met.has(runIn) && met.size < MAX_CHARSETS) met.set(runIn, decoderFor(runIn));
    out.push(decode(Buffer.concat(run), met.get(runIn)));
    run = [];
  };
  for (const match of joined.matchAll(word)) {
    const [whole, named = '', encoding = '', text = ''] = match;
    // RFC 2231 lets a language follow the charset: utf-8*en.
    const charset = (named.split('*', 1)[0] ?? '').toLowerCase();
    if (match.index > at || charset !== runIn) endRun();
    if (match.index > at) out.push(outside(joined.slice(at, match.index)));
    runIn = charset;
    run.push(
      encoding.toUpperCase() === 'B'
        ? Buffer.from(text, 'base64')
        : decodeQuotedPrintable(text, true),
    );
    at = match.index + whole.length;
  }
  endRun();
  out.push(outside(joined.slice(at)));
  return out.join('');
}

/** Decodes the encoded words in text that has been read already. */
export const decodeWords = (value: string): string => words(value, false);

/** A header's value as it was sent, as text: its encoded words, and any bytes above ASCII beside them. */
const headerText = (value: string): string => words(value, true);

interface MediaType {
  readonly type: string;
  readonly params: ReadonlyMap<string, string>;
}

/** A Content-Type or Content-Disposition value: its type and parameters, RFC 2231 joined. */
export function readMediaType(value: string | undefined): MediaType {
  const text = value ?? '';
  const semicolon = text.indexOf(';');
  const type = (semicolon < 0 ? text : text.slice(0, semicolon)).trim().toLowerCase();
  const raw = new Map<string, string>();
  const param = /;\s*([^=\s;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]*))/g;
  for (const match of text.matchAll(param)) {
    const name = (match[1] ?? '').toLowerCase();
    const quoted = match[2];
    raw.set(name, quoted === undefined ? (match[3] ?? '') : quoted.replace(/\\(.)/g, '$1'));
  }
  const params = new Map<string, string>();
  const continued = new Map<string, { index: number; value: string; encoded: boolean }[]>();
  for (const [name, value] of raw) {
    const parts = /^([^*]+)\*(?:(\d+)\*?|)$/.exec(name);
    if (parts === null) {
      params.set(name, rawWords(value));
      continue;
    }
    const base = parts[1] ?? name;
    const list = continued.get(base) ?? [];
    list.push({ index: Number(parts[2] ?? 0), value, encoded: name.endsWith('*') });
    continued.set(base, list);
  }
  for (const [base, list] of continued) {
    list.sort((a, b) => a.index - b.index);
    let charset: string | undefined;
    const pieces = list.map(({ index, value, encoded }) => {
      if (!encoded) return value;
      let text = value;
      if (index === 0) {
        const quote = /^([^']*)'[^']*'/.exec(value);
        if (quote !== null) {
          charset = quote[1] === '' ? undefined : quote[1];
          text = value.slice(quote[0].length);
        }
      }
      return text.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
    });
    params.set(base, decode(Buffer.from(pieces.join(''), 'latin1'), decoderFor(charset)));
  }
  return { type, params };
}

const ONE_AT = /^[^\s@<>"\p{Cc}\p{Cf}]+@[^\s@<>"\p{Cc}\p{Cf}]+$/u;

/** Whether this is an internet address, with a full stop inside the part after the "@". */
const isAddress = (value: string) =>
  ONE_AT.test(value) && value.slice(value.indexOf('@') + 2, -1).includes('.');

/** An address without its comments, which are in brackets. */
function withoutComments(entry: string): string {
  let kept = '';
  let at = 0;
  for (let open = entry.indexOf('('); open !== -1; open = entry.indexOf('(', at)) {
    const close = entry.indexOf(')', open);
    if (close === -1) break;
    kept += `${entry.slice(at, open)} `;
    at = close + 1;
  }
  return kept + entry.slice(at);
}

/** One address list (RFC 5322, 3.4), leniently: groups, quoted names and bare addresses. */
export function readMailboxes(value: string | undefined, sent = true): Mailbox[] {
  if (value === undefined) return [];
  // Split as it was sent: a comma inside an encoded name is part of the name.
  const text = value.slice(0, MAX_ADDRESS_LIST);
  const entries: string[] = [];
  let start = 0;
  let quoted = false;
  let angle = false;
  /** Whether what has been read since `start` has an "@" in it. */
  let named = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '\\' && quoted) {
      i++;
      named ||= text[i] === '@';
      continue;
    }
    if (char === '"') quoted = !quoted;
    else if (char === '@') named = true;
    if (quoted) continue;
    if (char === '<') angle = true;
    else if (char === '>') angle = false;
    if (angle) continue;
    if (char === ',' || char === ';') entries.push(text.slice(start, i));
    // A group's name ends at its colon, outside quotes and angle brackets.
    else if (char !== ':' || named) continue;
    start = i + 1;
    named = false;
  }
  entries.push(text.slice(start));
  const mailboxes: Mailbox[] = [];
  for (const entry of entries) {
    if (entry.length > MAX_ADDRESS_ENTRY) continue;
    const trimmed = withoutComments(entry).trim();
    if (trimmed === '') continue;
    const angled = /^(.*)<([^<>]+)>\s*$/s.exec(trimmed);
    const address = words(angled?.[2] ?? trimmed, sent)
      .trim()
      .toLowerCase();
    if (!isAddress(address)) continue;
    const name = words(angled?.[1] ?? '', sent)
      // An encoded name may hold a line break, which is no part of anybody's name.
      .replace(/\p{Cc}+/gu, ' ')
      .trim()
      .replace(/^"(.*)"$/, '$1')
      .replace(/\\(.)/g, '$1');
    mailboxes.push({ name: name === '' ? null : name.slice(0, 200), address });
  }
  return mailboxes;
}

/** The named characters of U+00A0 to U+00FF, in order (HTML 4's Latin-1 set). */
const LATIN1_NAMES =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';

/** The named characters mail programs write most: the Latin-1 set, and the marks of ordinary writing. */
const ENTITIES: ReadonlyMap<string, string> = new Map<string, string>([
  ...LATIN1_NAMES.split(' ').map((name, index): [string, string] => [
    name,
    String.fromCodePoint(0xa0 + index),
  ]),
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['ensp', ' '],
  ['emsp', ' '],
  ['thinsp', ' '],
  ['shy', ''],
  ['zwnj', ''],
  ['zwj', ''],
  ['OElig', '\u0152'],
  ['oelig', '\u0153'],
  ['Scaron', '\u0160'],
  ['scaron', '\u0161'],
  ['Yuml', '\u0178'],
  ['ndash', '\u2013'],
  ['mdash', '\u2014'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['sbquo', '\u201a'],
  ['ldquo', '\u201c'],
  ['rdquo', '\u201d'],
  ['bdquo', '\u201e'],
  ['dagger', '\u2020'],
  ['bull', '\u2022'],
  ['hellip', '\u2026'],
  ['prime', '\u2032'],
  ['euro', '\u20ac'],
  ['trade', '\u2122'],
  ['larr', '\u2190'],
  ['rarr', '\u2192'],
  ['minus', '\u2212'],
  ['ne', '\u2260'],
  ['le', '\u2264'],
  ['ge', '\u2265'],
]);

/** Tags whose insides are never words, and what closes each. */
const NO_WORDS_IN = new Map([
  ['script', /<\/script[\s>]/gi],
  ['style', /<\/style[\s>]/gi],
  ['head', /<\/head[\s>]/gi],
  ['title', /<\/title[\s>]/gi],
]);
const ENDS_LINE = /^(?:p|div|li|tr|h[1-6]|blockquote)$/;
const LONGEST_TAG_NAME = 12;
/** How much of a tag is read for its link, and the longest link shown: longer ones only track a click. */
const MAX_TAG = 4000;
const MAX_LINK = 300;

/** The web address a tag links to, as it is written there. */
function linkIn(tag: string): string | undefined {
  const [, double, single, bare] =
    /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag.slice(0, MAX_TAG)) ?? [];
  const link = (double ?? single ?? bare ?? '').trim();
  return link.length <= MAX_LINK && /^https?:\/\/[^\s<>]+$/i.test(link) ? link : undefined;
}

/** Whether a link's own words give its address already. */
const showsLink = (said: string, link: string): boolean =>
  said.toLowerCase().includes(
    link
      .toLowerCase()
      .replace(/^https?:\/\/(?:www\.)?/, '')
      .replace(/\/$/, ''),
  );

/** The character with this number, or U+FFFD where there is none. */
const character = (code: number): string =>
  code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
    ? String.fromCodePoint(code)
    : '\ufffd';

/**
 * HTML as plain text: tags gone, blocks on lines of their own, a table's cells
 * apart, a link's address after its words, common entities read. It goes through the text once, looking for each
 * thing no further than needed: a pattern that starts again at every "<" can
 * take minutes over a file made for it.
 */
export function htmlToText(html: string): string {
  const out: string[] = [];
  /** Tags that are opened and never closed, which are then only tags. */
  const neverClosed = new Set<string>();
  /** Whether there are words on it yet: the line, or the cell, being written. */
  const now = { begun: false };
  const say = (text: string) => {
    out.push(text);
    const line = text.lastIndexOf('\n');
    now.begun = (line === -1 && now.begun) || /\S/.test(text.slice(line + 1));
  };
  /** The link being read, and where its words start in `out`. */
  let link: { readonly to: string; readonly from: number } | undefined;
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open === -1) break;
    say(html.slice(at, open));
    const comment = html.startsWith('<!--', open);
    const close =
      comment && !neverClosed.has('!--') ? html.indexOf('-->', open) : html.indexOf('>', open);
    if (close === -1) {
      if (comment && !neverClosed.has('!--')) {
        neverClosed.add('!--');
        at = open;
        continue;
      }
      at = open;
      break;
    }
    at = close + (html.startsWith('-->', close) ? 3 : 1);
    if (comment) continue;
    const [, ending, name = ''] =
      /^<(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(open, open + LONGEST_TAG_NAME)) ?? [];
    const tag = name.toLowerCase();
    if (tag === 'br' || (ENDS_LINE.test(tag) && (ending === '/' || now.begun))) say('\n');
    else if (tag === 'td' || tag === 'th') {
      if (ending === '/') out.push('  ');
      now.begun = false;
    } else if (tag === 'a') {
      if (link !== undefined) {
        const said = out.slice(link.from).join('');
        if (/\S/.test(said) && !showsLink(said, link.to)) say(` <${link.to}>`);
      }
      const to = ending === '/' ? undefined : linkIn(html.slice(open, close));
      link = to === undefined ? undefined : { to, from: out.length };
    }
    const end = ending === '/' ? undefined : NO_WORDS_IN.get(tag);
    if (end === undefined || neverClosed.has(tag)) continue;
    end.lastIndex = at;
    const found = end.exec(html);
    if (found === null) neverClosed.add(tag);
    else at = found.index;
  }
  out.push(html.slice(at));
  return out
    .join('')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]{1,9});/gi, (whole, code: string) => {
      if (/^#x/i.test(code)) return character(Number.parseInt(code.slice(2), 16));
      if (code.startsWith('#')) return character(Number(code.slice(1)));
      // As written first: `&Eacute;` and `&eacute;` are two letters. Then `&NBSP;`, as some write it.
      return ENTITIES.get(code) ?? ENTITIES.get(code.toLowerCase()) ?? whole;
    })
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The most pictures looked for among an email's words. */
const MAX_PICTURES = 1000;

/** Adds the content ids of the pictures an email's HTML shows among its words. */
export function findPictures(html: string, found: Set<string>): void {
  for (const [, id = ''] of html.matchAll(/\bcid:([^"'\s<>)]{1,250})/gi)) {
    if (found.size >= MAX_PICTURES) return;
    found.add(id);
  }
}

/** A signature's logo is smaller than this, and a photograph somebody pasted in is larger. */
const MAX_DECORATION_BYTES = 20 * 1024;

/** The attachments, less the small pictures the words show, such as a signature's logo. */
export const withoutDecoration = (
  attachments: readonly (Attachment & { readonly inWords: boolean })[],
): Attachment[] =>
  attachments
    .filter(
      ({ inWords, contentType, name, bytes }) =>
        !(
          inWords &&
          bytes.length <= MAX_DECORATION_BYTES &&
          (contentType.startsWith('image/') || /\.(?:png|jpe?g|gif|bmp|svg)$/i.test(name))
        ),
    )
    .map(({ name, contentType, bytes }) => ({ name, contentType, bytes }));

interface Walk {
  /** What has been read of the whole email, and what may still be. */
  readonly count: { parts: number; headers: number; words: number; html: number };
  plain: string[];
  html: string[];
  /** The content ids of the pictures the words show. */
  pictures: Set<string>;
  attachments: (Attachment & { readonly contentId: string | undefined })[];
  attachmentsCut: boolean;
  forwarded: Mailbox[];
}

/** What a part holds, once what it was wrapped in to travel is undone. */
function bodyBytes(body: string, encoding: string | undefined): Buffer {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'base64':
      return Buffer.from(body, 'base64');
    case 'quoted-printable':
      return decodeQuotedPrintable(body, false);
    default:
      return Buffer.from(body, 'latin1');
  }
}

/** The same as text, one character for each byte. What travelled as it is stays the same text. */
const bodyText = (body: string, encoding: string | undefined): string =>
  /^\s*(?:base64|quoted-printable)\s*$/i.test(encoding ?? '')
    ? bodyBytes(body, encoding).toString('latin1')
    : body;

function attachmentName(headers: readonly Header[], type: MediaType): string | null {
  const disposition = readMediaType(header(headers, 'content-disposition'));
  const name = disposition.params.get('filename') ?? type.params.get('name');
  if (name === undefined) return null;
  const decoded = decodeWords(name.slice(0, MAX_LINE)).trim();
  return decoded === '' ? null : decoded;
}

interface Entity {
  readonly headers: readonly Header[];
  readonly body: string;
}

/** One entity's headers read, with the limits on how much of them there may be. */
function readEntity(raw: string, depth: number, { count }: Walk): Entity {
  if (depth > MAX_DEPTH) throw new UnreadableMessage('it nests too deeply');
  count.parts++;
  if (count.parts > MAX_PARTS) throw new UnreadableMessage('it has too many parts');
  const { head, body } = split(raw);
  count.headers += head.length;
  if (head.length > MAX_HEADERS || count.headers > MAX_ALL_HEADERS) {
    throw new UnreadableMessage('its headers are too long');
  }
  return { headers: readHeaders(head), body };
}

/**
 * What is between the boundary lines of a multipart entity. Each is a piece of the
 * text it is in, so parts inside parts are not copied. One cut short ends where the text does.
 */
function* partsOf(body: string, boundary: string): Generator<string> {
  const delimiter = `--${boundary}`;
  const next = (from: number) => {
    // Looked for without its line break first: a text may be little else but line breaks.
    const found = body.indexOf(delimiter, from + 1);
    if (found === -1 || body[found - 1] === '\n') return found;
    const line = body.indexOf(`\n${delimiter}`, found);
    return line === -1 ? -1 : line + 1;
  };
  let start = -1;
  for (
    let found = body.startsWith(delimiter) ? 0 : next(0);
    found !== -1;
    found = next(start - 1)
  ) {
    if (start !== -1) {
      const end = found - (body[found - 2] === '\r' ? 2 : 1);
      yield body.slice(start, Math.max(start, end));
    }
    if (body.startsWith('--', found + delimiter.length)) return;
    const line = body.indexOf('\n', found + delimiter.length);
    if (line === -1) {
      yield '';
      return;
    }
    start = line + 1;
  }
  if (start !== -1) yield body.slice(start);
}

/** The words of a part, as far as they are read. */
function wordsOf(body: string, encoding: string | undefined, type: MediaType, most: number) {
  // Quoted-printable is three characters for one at the most.
  let read = body.slice(0, most * 3);
  if (read.length < body.length) {
    const code = read.indexOf('=', read.length - 2);
    if (code !== -1) read = read.slice(0, code);
  }
  const all = bodyBytes(read, encoding);
  let end = Math.min(all.length, most);
  if (read.length < body.length || end < all.length) {
    // Not part of a character, which would make UTF-8 look like something else.
    for (let back = 0; back < 3 && ((all[end - 1] ?? 0) & 0xc0) === 0x80; back++) end--;
    if ((all[end - 1] ?? 0) >= 0xc0) end--;
  }
  const bytes = all.subarray(0, Math.max(end, 0));
  return { bytes: bytes.length, text: decode(bytes, decoderFor(type.params.get('charset'))) };
}

function walk({ headers, body }: Entity, depth: number, state: Walk): void {
  const type = readMediaType(header(headers, 'content-type') ?? 'text/plain');
  const mediaType = type.type === '' ? 'text/plain' : type.type;

  if (mediaType.startsWith('multipart/')) {
    const boundary = type.params.get('boundary');
    if (boundary === undefined || boundary === '') {
      throw new UnreadableMessage('a multipart part has no boundary');
    }
    if (boundary.length > MAX_BOUNDARY) throw new UnreadableMessage('a boundary is too long');
    for (const part of partsOf(body, boundary)) {
      walk(readEntity(part, depth + 1, state), depth + 1, state);
    }
    return;
  }

  const disposition = readMediaType(header(headers, 'content-disposition')).type;
  const encoding = header(headers, 'content-transfer-encoding');

  if (mediaType === 'message/rfc822') {
    const inner = parseEntity(bodyText(body, encoding), depth + 1, state);
    state.forwarded.push(...[inner.from, ...inner.to, ...inner.cc].filter((m) => m !== null));
    state.plain.push(forwardedText(inner));
    return;
  }

  const name = attachmentName(headers, type);
  const isText = mediaType === 'text/plain' || mediaType === 'text/html';
  if (disposition === 'attachment' || !isText) {
    // A part that is not text, named or not, such as an inline image, is kept as an attachment.
    if (state.attachments.length >= MAX_ATTACHMENTS) {
      state.attachmentsCut = true;
      return;
    }
    state.attachments.push({
      name: name ?? 'attachment',
      contentType: mediaType,
      bytes: new Uint8Array(bodyBytes(body, encoding)),
      contentId: header(headers, 'content-id')?.replace(/^<|>$/g, ''),
    });
    return;
  }
  const { count } = state;
  if (mediaType === 'text/html') {
    const { bytes, text } = wordsOf(body, encoding, type, MAX_HTML - count.html);
    count.html += bytes;
    state.html.push(htmlToText(text));
    findPictures(text, state.pictures);
  } else {
    const { bytes, text } = wordsOf(body, encoding, type, MAX_WORDS - count.words);
    count.words += bytes;
    state.plain.push(text.replace(/\r\n/g, '\n'));
  }
}

const show = (mailbox: Mailbox) =>
  mailbox.name === null ? mailbox.address : `${mailbox.name} <${mailbox.address}>`;

/** An email that came attached to another, as text under the outer one's. */
export const forwardedText = (inner: ParsedMessage): string =>
  [
    '---------- Forwarded message ----------',
    ...(inner.from === null ? [] : [`From: ${show(inner.from)}`]),
    ...(inner.date === null ? [] : [`Date: ${inner.date.toUTCString()}`]),
    `Subject: ${inner.subject}`,
    ...(inner.to.length === 0 ? [] : [`To: ${inner.to.map(show).join(', ')}`]),
    '',
    inner.text,
  ].join('\n');

export function readDate(value: string | undefined): Date | null {
  if (value === undefined) return null;
  const time = Date.parse(value.slice(0, 200).replace(/\s*\([^)]*\)\s*$/, ''));
  return Number.isNaN(time) ? null : new Date(time);
}

function parseEntity(raw: string, depth: number, state: Walk): ParsedMessage {
  const entity = readEntity(raw, depth, state);
  const { headers } = entity;
  const own: Walk = {
    count: state.count,
    plain: [],
    html: [],
    pictures: state.pictures,
    attachments: state.attachments,
    attachmentsCut: false,
    forwarded: state.forwarded,
  };
  walk(entity, depth, own);
  state.attachmentsCut ||= own.attachmentsCut;
  const messageId = header(headers, 'message-id')?.trim();
  return {
    headers,
    messageId: messageId === undefined || messageId === '' ? null : messageId.slice(0, 998).trim(),
    subject: headerText((header(headers, 'subject') ?? '').slice(0, MAX_LINE)).trim(),
    date: readDate(header(headers, 'date')),
    from: readMailboxes(header(headers, 'from'))[0] ?? null,
    to: readMailboxes(header(headers, 'to')),
    cc: readMailboxes(header(headers, 'cc')),
    forwarded: [],
    // Text parts are read as text; an HTML part only where the plain text says nothing.
    text: (own.plain.some((part) => part.trim() !== '') ? own.plain : own.html).join('\n\n').trim(),
    attachments: [],
    attachmentsCut: false,
  };
}

/** Reads a whole message. Throws UnreadableMessage when it is not one. */
export function parseMessage(bytes: Uint8Array): ParsedMessage {
  const raw = latin1(bytes);
  if (!/^[\x21-\x39\x3b-\x7e]+:/.test(raw)) throw new UnreadableMessage('it has no headers');
  const state: Walk = {
    count: { parts: 0, headers: 0, words: 0, html: 0 },
    plain: [],
    html: [],
    pictures: new Set(),
    attachments: [],
    attachmentsCut: false,
    forwarded: [],
  };
  const message = parseEntity(raw, 0, state);
  return {
    ...message,
    forwarded: state.forwarded,
    attachments: withoutDecoration(
      state.attachments.map(({ contentId, ...attachment }) => ({
        ...attachment,
        inWords: contentId !== undefined && state.pictures.has(contentId),
      })),
    ),
    attachmentsCut: state.attachmentsCut,
  };
}
