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

const MAX_DEPTH = 8;
const MAX_PARTS = 300;
const MAX_ATTACHMENTS = 100;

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
  return readHeaders(split(Buffer.from(bytes).toString('latin1')).head);
}

const header = (headers: readonly Header[], name: string) =>
  headers.find((field) => field.name === name)?.value;

/** Bytes (latin1 text) in a character set, as text. */
function decodeCharset(latin1: string, charset: string | undefined): string {
  const bytes = Buffer.from(latin1, 'latin1');
  const label = (charset ?? '').trim().toLowerCase();
  const named = label !== '' && label !== 'us-ascii';
  if (named) {
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // A label this runtime does not know: read as one that named none.
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Header text outside any encoded word: bytes above ASCII are UTF-8 (RFC 6532), or Windows-1252. */
const rawWords = (text: string): string =>
  /[\x80-\xff]/.test(text) && !/[\u0100-\uffff]/.test(text) ? decodeCharset(text, undefined) : text;

function decodeQuotedPrintable(text: string, inHeader: boolean): string {
  const source = inHeader ? text.replace(/_/g, ' ') : text.replace(/=\r?\n/g, '');
  return source.replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

const decodeBase64 = (text: string) =>
  Buffer.from(text.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('latin1');

/**
 * Decodes RFC 2047 encoded words; whitespace between two of them goes. With `sent`, the value is
 * a header's bytes as they arrived, and what is outside the encoded words is read as text too.
 */
function words(value: string, sent: boolean): string {
  const outside = sent ? rawWords : (text: string) => text;
  const word = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;
  const joined = value.replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?)/g, '$1');
  let decoded = '';
  let at = 0;
  // Words side by side in one character set are one run of bytes: some programs cut a character in two.
  let run: { charset: string; bytes: string } | null = null;
  const endRun = () => {
    if (run !== null) decoded += decodeCharset(run.bytes, run.charset);
    run = null;
  };
  for (const match of joined.matchAll(word)) {
    const [whole, named = '', encoding = '', text = ''] = match;
    if (match.index > at) {
      endRun();
      decoded += outside(joined.slice(at, match.index));
    }
    // RFC 2231 lets a language follow the charset: utf-8*en.
    const charset = (named.split('*')[0] ?? '').toLowerCase();
    const bytes =
      encoding.toUpperCase() === 'B' ? decodeBase64(text) : decodeQuotedPrintable(text, true);
    if (run !== null && run.charset === charset) run.bytes += bytes;
    else {
      endRun();
      run = { charset, bytes };
    }
    at = match.index + whole.length;
  }
  endRun();
  return decoded + outside(joined.slice(at));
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
    params.set(base, decodeCharset(pieces.join(''), charset));
  }
  return { type, params };
}

/** One address list (RFC 5322, 3.4), leniently: groups, quoted names and bare addresses. */
export function readMailboxes(value: string | undefined, sent = true): Mailbox[] {
  if (value === undefined) return [];
  const text = words(value, sent);
  const entries: string[] = [];
  let current = '';
  let quoted = false;
  let angle = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i] ?? '';
    if (char === '\\' && quoted) {
      current += char + (text[i + 1] ?? '');
      i++;
      continue;
    }
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === '<') angle = true;
    else if (!quoted && char === '>') angle = false;
    if (!quoted && !angle && (char === ',' || char === ';')) {
      entries.push(current);
      current = '';
      continue;
    }
    // A group's name ends at its colon, outside quotes and angle brackets.
    if (!quoted && !angle && char === ':' && !current.includes('@')) {
      current = '';
      continue;
    }
    current += char;
  }
  entries.push(current);
  const mailboxes: Mailbox[] = [];
  for (const entry of entries) {
    const trimmed = entry.replace(/\([^)]*\)/g, ' ').trim();
    if (trimmed === '') continue;
    const angled = /^(.*)<([^<>]+)>\s*$/.exec(trimmed);
    const address = (angled?.[2] ?? trimmed).trim().toLowerCase();
    if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(address)) continue;
    const name = (angled?.[1] ?? '')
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

/** The character a numbered reference names, or U+FFFD where it names none. */
const numbered = (code: number): string =>
  Number.isInteger(code) && code > 0 && code <= 0x10_ffff && !(code >= 0xd800 && code <= 0xdfff)
    ? String.fromCodePoint(code)
    : '\ufffd';

/** HTML as plain text: tags gone, blocks on lines of their own, common entities read. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code.startsWith('#x') || code.startsWith('#X')) {
        return numbered(Number.parseInt(code.slice(2), 16));
      }
      if (code.startsWith('#')) return numbered(Number(code.slice(1)));
      // As written first: `&Eacute;` and `&eacute;` are two letters. Then `&NBSP;`, as some write it.
      return ENTITIES.get(code) ?? ENTITIES.get(code.toLowerCase()) ?? whole;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface Walk {
  parts: number;
  plain: string[];
  html: string[];
  attachments: Attachment[];
  attachmentsCut: boolean;
  forwarded: Mailbox[];
}

function bodyBytes(body: string, encoding: string | undefined): string {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'base64':
      return decodeBase64(body);
    case 'quoted-printable':
      return decodeQuotedPrintable(body, false);
    default:
      return body;
  }
}

function attachmentName(headers: readonly Header[], type: MediaType): string | null {
  const disposition = readMediaType(header(headers, 'content-disposition'));
  const name = disposition.params.get('filename') ?? type.params.get('name');
  if (name === undefined) return null;
  const decoded = decodeWords(name).trim();
  return decoded === '' ? null : decoded;
}

function walk(raw: string, depth: number, state: Walk): void {
  if (depth > MAX_DEPTH) throw new UnreadableMessage('it nests too deeply');
  state.parts++;
  if (state.parts > MAX_PARTS) throw new UnreadableMessage('it has too many parts');
  const { head, body } = split(raw);
  const headers = readHeaders(head);
  const type = readMediaType(header(headers, 'content-type') ?? 'text/plain');
  const mediaType = type.type === '' ? 'text/plain' : type.type;

  if (mediaType.startsWith('multipart/')) {
    const boundary = type.params.get('boundary');
    if (boundary === undefined || boundary === '') {
      throw new UnreadableMessage('a multipart part has no boundary');
    }
    const delimiter = `--${boundary}`;
    const lines = body.split(/\r?\n/);
    let part: string[] | null = null;
    for (const line of lines) {
      if (line.startsWith(delimiter)) {
        if (part !== null) walk(part.join('\r\n'), depth + 1, state);
        if (line.slice(delimiter.length).startsWith('--')) {
          part = null;
          break;
        }
        part = [];
        continue;
      }
      part?.push(line);
    }
    // A message cut short ends its last part where the bytes end.
    if (part !== null) walk(part.join('\r\n'), depth + 1, state);
    return;
  }

  const disposition = readMediaType(header(headers, 'content-disposition')).type;
  const encoding = header(headers, 'content-transfer-encoding');

  if (mediaType === 'message/rfc822') {
    const inner = parseEntity(bodyBytes(body, encoding), depth + 1, state);
    state.forwarded.push(...[inner.from, ...inner.to, ...inner.cc].filter((m) => m !== null));
    const lines = [
      '---------- Forwarded message ----------',
      ...(inner.from === null ? [] : [`From: ${show(inner.from)}`]),
      ...(inner.date === null ? [] : [`Date: ${inner.date.toUTCString()}`]),
      `Subject: ${inner.subject}`,
      ...(inner.to.length === 0 ? [] : [`To: ${inner.to.map(show).join(', ')}`]),
      '',
      inner.text,
    ];
    state.plain.push(lines.join('\n'));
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
      bytes: new Uint8Array(Buffer.from(bodyBytes(body, encoding), 'latin1')),
    });
    return;
  }
  const text = decodeCharset(bodyBytes(body, encoding), type.params.get('charset'));
  if (mediaType === 'text/html') state.html.push(htmlToText(text));
  else state.plain.push(text.replace(/\r\n/g, '\n'));
}

const show = (mailbox: Mailbox) =>
  mailbox.name === null ? mailbox.address : `${mailbox.name} <${mailbox.address}>`;

function readDate(value: string | undefined): Date | null {
  if (value === undefined) return null;
  const time = Date.parse(value.replace(/\s*\([^)]*\)\s*$/, ''));
  return Number.isNaN(time) ? null : new Date(time);
}

function parseEntity(raw: string, depth: number, state: Walk): ParsedMessage {
  const { head } = split(raw);
  const headers = readHeaders(head);
  const own: Walk = {
    parts: state.parts,
    plain: [],
    html: [],
    attachments: state.attachments,
    attachmentsCut: false,
    forwarded: state.forwarded,
  };
  walk(raw, depth, own);
  state.parts = own.parts;
  state.attachmentsCut ||= own.attachmentsCut;
  const messageId = header(headers, 'message-id')?.trim();
  return {
    headers,
    messageId: messageId === undefined || messageId === '' ? null : messageId.slice(0, 998).trim(),
    subject: headerText(header(headers, 'subject') ?? '').trim(),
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
  const raw = Buffer.from(bytes).toString('latin1');
  if (!/^[\x21-\x39\x3b-\x7e]+:/.test(raw)) throw new UnreadableMessage('it has no headers');
  const state: Walk = {
    parts: 0,
    plain: [],
    html: [],
    attachments: [],
    attachmentsCut: false,
    forwarded: [],
  };
  const message = parseEntity(raw, 0, state);
  return {
    ...message,
    forwarded: state.forwarded,
    attachments: state.attachments,
    attachmentsCut: state.attachmentsCut,
  };
}
