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
// sequence becomes U+FFFD, never an error. Limits on depth, parts and
// attachments keep a hostile message from costing more than a large one.

const MAX_DEPTH = 8;
const MAX_PARTS = 300;
const MAX_ATTACHMENTS = 100;
/** The most read of a list of addresses, and of one of them. */
const MAX_ADDRESS_LIST = 200_000;
const MAX_ADDRESS_ENTRY = 1000;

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

/** The headers and body of an entity, both as latin1 text. */
function split(raw: string): { head: string; body: string } {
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
  const label = (charset ?? 'utf-8').trim().toLowerCase();
  try {
    return new TextDecoder(label === 'us-ascii' ? 'utf-8' : label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function decodeQuotedPrintable(text: string, inHeader: boolean): string {
  const source = inHeader ? text.replace(/_/g, ' ') : text.replace(/=\r?\n/g, '');
  return source.replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

const decodeBase64 = (text: string) =>
  Buffer.from(text.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('latin1');

/** Decodes RFC 2047 encoded words; whitespace between two of them goes. */
export function decodeWords(value: string): string {
  const word = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;
  const joined = value.replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?)/g, '$1');
  return joined.replace(word, (_, charset: string, encoding: string, text: string) => {
    const bytes =
      encoding.toUpperCase() === 'B' ? decodeBase64(text) : decodeQuotedPrintable(text, true);
    // RFC 2231 lets a language follow the charset: utf-8*en.
    return decodeCharset(bytes, charset.split('*')[0]);
  });
}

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
      params.set(name, value);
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
const ADDRESS = /^[^\s@<>"\p{Cc}\p{Cf}]+@[^\s@<>"\p{Cc}\p{Cf}]+\.[^\s@<>"\p{Cc}\p{Cf}]+$/u;

export function readMailboxes(value: string | undefined): Mailbox[] {
  if (value === undefined) return [];
  const text = decodeWords(value.slice(0, MAX_ADDRESS_LIST));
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
    if (entry.length > MAX_ADDRESS_ENTRY) continue;
    const trimmed = entry.replace(/\([^)]*\)/g, ' ').trim();
    if (trimmed === '') continue;
    const angled = /^(.*)<([^<>]+)>\s*$/.exec(trimmed);
    const address = (angled?.[2] ?? trimmed).trim().toLowerCase();
    if (!ADDRESS.test(address)) continue;
    const name = (angled?.[1] ?? '')
      .trim()
      .replace(/^"(.*)"$/, '$1')
      .replace(/\\(.)/g, '$1');
    mailboxes.push({ name: name === '' ? null : name.slice(0, 200), address });
  }
  return mailboxes;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Tags whose insides are never words. */
const NO_WORDS_IN = new Map(
  ['script', 'style', 'head', 'title'].map((name) => [name, new RegExp(`</${name}[\\s>]`, 'gi')]),
);
const ENDS_LINE = /^(?:p|div|li|tr|h[1-6]|blockquote)$/;
const LONGEST_TAG_NAME = 12;

/** The character with this number, or U+FFFD where there is none. */
const character = (code: number): string =>
  code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
    ? String.fromCodePoint(code)
    : '\ufffd';

/**
 * HTML as plain text: tags gone, blocks on lines of their own, a table's cells
 * apart, common entities read. It goes through the text once, looking for each
 * thing no further than needed: a pattern that starts again at every "<" can
 * take minutes over a file made for it.
 */
export function htmlToText(html: string): string {
  const out: string[] = [];
  /** Tags that are opened and never closed, which are then only tags. */
  const neverClosed = new Set<string>();
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open === -1) break;
    out.push(html.slice(at, open));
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
    if (tag === 'br' || (ending === '/' && ENDS_LINE.test(tag))) out.push('\n');
    else if (ending === '/' && (tag === 'td' || tag === 'th')) out.push('  ');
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
    .replace(/&(#x[0-9a-f]{1,8}|#\d{1,10}|[a-z]{1,10});/gi, (whole, code: string) => {
      if (/^#x/i.test(code)) return character(Number.parseInt(code.slice(2), 16));
      if (code.startsWith('#')) return character(Number(code.slice(1)));
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The content ids of the pictures an email's HTML shows among its words. */
export const picturesIn = (html: string): string[] =>
  [...html.matchAll(/\bcid:([^"'\s<>)]{1,250})/gi)].map(([, id = '']) => id);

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
  parts: number;
  plain: string[];
  html: string[];
  /** The content ids of the pictures the words show. */
  pictures: Set<string>;
  attachments: (Attachment & { readonly contentId: string | undefined })[];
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
      bytes: new Uint8Array(Buffer.from(bodyBytes(body, encoding), 'latin1')),
      contentId: header(headers, 'content-id')?.replace(/^<|>$/g, ''),
    });
    return;
  }
  const text = decodeCharset(bodyBytes(body, encoding), type.params.get('charset'));
  if (mediaType === 'text/html') {
    state.html.push(htmlToText(text));
    for (const id of picturesIn(text)) state.pictures.add(id);
  } else state.plain.push(text.replace(/\r\n/g, '\n'));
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
  const { head } = split(raw);
  const headers = readHeaders(head);
  const own: Walk = {
    parts: state.parts,
    plain: [],
    html: [],
    pictures: state.pictures,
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
    subject: decodeWords(header(headers, 'subject') ?? '').trim(),
    date: readDate(header(headers, 'date')),
    from: readMailboxes(header(headers, 'from'))[0] ?? null,
    to: readMailboxes(header(headers, 'to')),
    cc: readMailboxes(header(headers, 'cc')),
    forwarded: [],
    // Text parts are read as text; an HTML part only where the message has no plain text.
    text: (own.plain.length > 0 ? own.plain : own.html).join('\n\n').trim(),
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
