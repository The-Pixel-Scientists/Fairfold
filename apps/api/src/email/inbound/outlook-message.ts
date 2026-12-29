// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reads a message saved from Outlook (.msg: Microsoft's MS-OXMSG in a
// compound file), which is what Outlook for Windows hands a web page when
// somebody drags an email onto it. It answers what parseMessage() answers
// for a message in the internet's own form, so everything after it is the
// same for both.
//
// A message that came from outside still carries its internet headers, and
// its Message-ID, date and people are read from those. One written in Outlook
// has none, so the same are read from Outlook's own properties.

import { BadCompoundFile, readCompoundFile, type Entry } from './compound-file.ts';
import {
  findPictures,
  forwardedText,
  htmlToText,
  MAX_ALL_HEADERS,
  MAX_HEADERS,
  MAX_HTML,
  MAX_WORDS,
  readDate,
  readHeaders,
  readMailboxes,
  UnreadableMessage,
  withoutDecoration,
  type Attachment,
  type Header,
  type Mailbox,
  type ParsedMessage,
} from './mime.ts';
import { decoderFor, expandRichText, richTextWords } from './rich-text.ts';

const MAX_DEPTH = 8;
const MAX_ATTACHMENTS = 100;
const MAX_PEOPLE = 2000;
/** The most read of a property that is a line of text, such as a subject or a name. */
const MAX_LINE_BYTES = 16 * 1024;
/** The most emails read inside one. */
const MAX_MESSAGES = 50;

/** The properties read, by Microsoft's number for each. */
const ID = {
  subject: 0x0037,
  sentAt: 0x0039,
  fromName: 0x0042,
  fromKind: 0x0064,
  fromAddress: 0x0065,
  headers: 0x007d,
  arrivedAt: 0x0e06,
  senderName: 0x0c1a,
  senderKind: 0x0c1e,
  senderAddress: 0x0c1f,
  recipientKind: 0x0c15,
  body: 0x1000,
  richText: 0x1009,
  html: 0x1013,
  messageId: 0x1035,
  name: 0x3001,
  address: 0x3003,
  content: 0x3701,
  fileName: 0x3704,
  method: 0x3705,
  longFileName: 0x3707,
  mimeType: 0x370e,
  contentId: 0x3712,
  flags: 0x3714,
  smtp: 0x39fe,
  htmlCodePage: 0x3fde,
  codePage: 0x3ffd,
  senderSmtp: 0x5d01,
  fromSmtp: 0x5d02,
  hidden: 0x7ffe,
} as const;

const TEXT = 0x001f;
const BYTE_TEXT = 0x001e;
const BINARY = 0x0102;
const FOLDER = 0x000d;
const WHOLE_NUMBER = 0x0003;
const YES_OR_NO = 0x000b;
const TIME = 0x0040;

/** An attachment that is itself an email, and one that is another program's object. */
const EMBEDDED_MESSAGE = 5;
/** Drawn in the email's words, as a signature's logo is. */
const SHOWN_IN_WORDS = 4;
const CC = 2;
const BCC = 3;

const EPOCH_1601_MS = 11_644_473_600_000n;

const hex = (value: number) => value.toString(16).padStart(4, '0');

/** One message's, recipient's or attachment's properties. */
class Properties {
  readonly #entry: Entry;
  readonly #fixed = new Map<number, { readonly type: number; readonly value: Buffer }>();
  readonly #codePage: number;

  constructor(entry: Entry, headerBytes: number, codePage?: number) {
    this.#entry = entry;
    const stream = entry.children.get('__properties_version1.0')?.read() ?? new Uint8Array();
    const list = Buffer.from(stream.buffer, stream.byteOffset, stream.byteLength);
    for (let at = headerBytes; at + 16 <= list.length; at += 16) {
      this.#fixed.set(list.readUInt16LE(at + 2), {
        type: list.readUInt16LE(at),
        value: list.subarray(at + 8, at + 16),
      });
    }
    this.#codePage = codePage ?? this.number(ID.codePage) ?? 1252;
  }

  get codePage(): number {
    return this.#codePage;
  }

  #stream(id: number, type: number): Uint8Array | undefined {
    return this.#entry.children.get(`__substg1.0_${hex(id)}${hex(type)}`)?.read();
  }

  number(id: number): number | undefined {
    const found = this.#fixed.get(id);
    return found?.type === WHOLE_NUMBER ? found.value.readInt32LE(0) : undefined;
  }

  yes(id: number): boolean {
    const found = this.#fixed.get(id);
    return found?.type === YES_OR_NO && found.value.readUInt16LE(0) !== 0;
  }

  time(id: number): Date | null {
    const found = this.#fixed.get(id);
    if (found?.type !== TIME) return null;
    const ms = found.value.readBigUInt64LE(0) / 10_000n - EPOCH_1601_MS;
    // The years 1970 to 9999: anything else is a time nobody set.
    return ms > 0n && ms < 253_402_300_800_000n ? new Date(Number(ms)) : null;
  }

  /** Text cut to `most` bytes: whatever is not the email's words is a line or so. */
  text(id: number, most = MAX_LINE_BYTES): string | undefined {
    const wide = this.#stream(id, TEXT);
    const bytes = (wide ?? this.#stream(id, BYTE_TEXT))?.subarray(0, most);
    if (bytes === undefined) return undefined;
    const text =
      wide === undefined
        ? decoderFor(this.#codePage).decode(bytes)
        : new TextDecoder('utf-16le').decode(bytes);
    // Not a pattern: one that looks for these at the end tries again from each of them.
    let end = text.length;
    while (end > 0 && text.charCodeAt(end - 1) === 0) end--;
    return text.slice(0, end);
  }

  /** Text that says something, trimmed. */
  words(id: number, most?: number): string | undefined {
    const text = this.text(id, most)?.trim();
    return text === '' ? undefined : text;
  }

  bytes(id: number): Uint8Array | undefined {
    return this.#stream(id, BINARY);
  }

  folder(id: number): Entry | undefined {
    return this.#entry.children.get(`__substg1.0_${hex(id)}${hex(FOLDER)}`);
  }
}

interface Found {
  /** The content ids of the pictures the words show. */
  pictures: Set<string>;
  /** What may still be read of the whole file: emails, characters of headers and of words, and bytes of HTML. */
  readonly left: { messages: number; headers: number; words: number; html: number };
  attachments: (Attachment & { readonly inWords: boolean })[];
  attachmentsCut: boolean;
  forwarded: Mailbox[];
}

/** An internet address, or nothing: Exchange's own addresses reach nobody outside it. */
const internetAddress = (value: string | undefined): string | undefined => {
  const address = value?.trim().toLowerCase();
  return address !== undefined && /^[^\s@<>"\p{Cc}\p{Cf}]+@[^\s@<>"\p{Cc}\p{Cf}]+$/u.test(address)
    ? address
    : undefined;
};

/** A person as Outlook names them. With no internet address, their name stands in for it. */
function mailbox(name: string | undefined, ...addresses: (string | undefined)[]): Mailbox | null {
  const address = addresses.map(internetAddress).find((each) => each !== undefined);
  if (address !== undefined) {
    const known = name === undefined || name.toLowerCase() === address ? null : name;
    return { name: known?.replace(/^'(.*)'$/, '$1').slice(0, 200) ?? null, address };
  }
  // It is looked up like any address, so it holds nothing the database refuses.
  const shown =
    name
      ?.replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
      .trim()
      .slice(0, 320) ?? '';
  return shown === '' ? null : { name: null, address: shown };
}

function peopleOn(entry: Entry, codePage: number): { to: Mailbox[]; cc: Mailbox[] } {
  const to: Mailbox[] = [];
  const cc: Mailbox[] = [];
  let read = 0;
  for (const [name, child] of [...entry.children].sort(([a], [b]) => a.localeCompare(b))) {
    if (!name.startsWith('__recip_version1.0_') || read >= MAX_PEOPLE) continue;
    read++;
    const person = new Properties(child, 8, codePage);
    const found = mailbox(person.words(ID.name), person.words(ID.smtp), person.words(ID.address));
    if (found === null) continue;
    const kind = person.number(ID.recipientKind);
    // Outlook keeps whom an email was copied to in secret with whoever sent it. It stays between them.
    if (kind !== BCC) (kind === CC ? cc : to).push(found);
  }
  return { to, cc };
}

function wordsOf(message: Properties, { pictures, left }: Found): string {
  // Two bytes a character, or one where Outlook kept them in a code page.
  const plain = message.words(ID.body, left.words * 2)?.slice(0, left.words);
  const bytes = message.bytes(ID.html)?.subarray(0, left.html);
  left.html -= bytes?.length ?? 0;
  const html =
    bytes === undefined
      ? ''
      : decoderFor(message.number(ID.htmlCodePage) ?? message.codePage).decode(bytes);
  findPictures(html, pictures);
  if (plain !== undefined) {
    left.words -= plain.length;
    return plain.replace(/\r\n?/g, '\n');
  }
  if (html !== '') return htmlToText(html);
  const htmlText = message.words(ID.html, left.html);
  if (htmlText !== undefined) {
    left.html -= Math.min(htmlText.length * 2, left.html);
    return htmlToText(htmlText);
  }
  const rich = message.bytes(ID.richText);
  const rtf = rich === undefined ? null : expandRichText(rich, left.html);
  if (rtf === null) return '';
  left.html -= rtf.length;
  return richTextWords(rtf);
}

function readMessage(
  entry: Entry,
  headerBytes: number,
  depth: number,
  found: Found,
): ParsedMessage {
  if (depth > MAX_DEPTH) throw new UnreadableMessage('it nests too deeply');
  const message = new Properties(entry, headerBytes);
  // Two bytes a character. What is cut is far past the last header anybody sends.
  const head = message.text(ID.headers, Math.min(MAX_HEADERS, found.left.headers) * 2) ?? '';
  found.left.headers -= Math.min(head.length, found.left.headers);
  const headers: Header[] = readHeaders(head);
  const header = (name: string) => headers.find((field) => field.name === name)?.value;

  const people = peopleOn(entry, message.codePage);
  const from =
    // Whom it is from comes first, and who sent it for them only when that is not known.
    mailbox(message.words(ID.fromName), message.words(ID.fromSmtp), message.words(ID.fromAddress));
  const sender = mailbox(
    message.words(ID.senderName),
    message.words(ID.senderSmtp),
    message.words(ID.senderAddress),
  );
  // Outlook has read the headers' bytes as text already.
  const named = readMailboxes(header('from'), false)[0];
  const whole = [named, from, sender].find((each) => internetAddress(each?.address) !== undefined);
  const inExchange =
    whole === undefined &&
    [ID.fromKind, ID.senderKind].some((id) => message.words(id)?.toUpperCase() === 'EX');

  const quoted: string[] = [];
  const own = wordsOf(message, found);
  for (const [name, child] of [...entry.children].sort(([a], [b]) => a.localeCompare(b))) {
    if (!name.startsWith('__attach_version1.0_')) continue;
    const attachment = new Properties(child, 8, message.codePage);
    const inner = attachment.folder(ID.content);
    if (inner !== undefined) {
      // Another program's object has no name or words of its own to keep.
      if (attachment.number(ID.method) !== EMBEDDED_MESSAGE) continue;
      if (found.left.messages === 0) {
        found.attachmentsCut = true;
        continue;
      }
      found.left.messages--;
      const passedOn = readMessage(inner, 24, depth + 1, found);
      found.forwarded.push(
        ...[passedOn.from, ...passedOn.to, ...passedOn.cc].filter((each) => each !== null),
      );
      quoted.push(forwardedText(passedOn));
      continue;
    }
    const bytes = attachment.bytes(ID.content);
    if (bytes === undefined) continue;
    if (found.attachments.length >= MAX_ATTACHMENTS) {
      found.attachmentsCut = true;
      break;
    }
    found.attachments.push({
      name:
        attachment.words(ID.longFileName) ??
        attachment.words(ID.fileName) ??
        attachment.words(ID.name) ??
        'attachment',
      contentType: attachment.words(ID.mimeType)?.toLowerCase() ?? 'application/octet-stream',
      bytes,
      inWords:
        attachment.yes(ID.hidden) ||
        ((attachment.number(ID.flags) ?? 0) & SHOWN_IN_WORDS) !== 0 ||
        found.pictures.has(attachment.words(ID.contentId) ?? ''),
    });
  }

  const messageId = message.words(ID.messageId) ?? header('message-id')?.trim();
  return {
    headers,
    messageId: messageId === undefined || messageId === '' ? null : messageId.slice(0, 998).trim(),
    subject: message.words(ID.subject) ?? '',
    date: readDate(header('date')) ?? message.time(ID.sentAt) ?? message.time(ID.arrivedAt),
    from: whole ?? from ?? sender,
    ...(inExchange && { fromInside: true }),
    ...people,
    forwarded: [],
    text: [own, ...quoted]
      .filter((part) => part !== '')
      .join('\n\n')
      .trim(),
    attachments: [],
    attachmentsCut: false,
  };
}

/** Reads a whole message saved from Outlook. Throws UnreadableMessage when it is not one. */
export function parseOutlookMessage(bytes: Uint8Array): ParsedMessage {
  try {
    const root = readCompoundFile(bytes);
    // A Word document is a compound file too, and has none of these.
    if (!root.children.has('__properties_version1.0')) {
      throw new UnreadableMessage('it is not a message from Outlook');
    }
    const found: Found = {
      pictures: new Set(),
      left: {
        messages: MAX_MESSAGES,
        headers: MAX_ALL_HEADERS,
        words: MAX_WORDS,
        html: MAX_HTML,
      },
      attachments: [],
      attachmentsCut: false,
      forwarded: [],
    };
    return {
      ...readMessage(root, 32, 0, found),
      attachments: withoutDecoration(found.attachments),
      attachmentsCut: found.attachmentsCut,
      forwarded: found.forwarded,
    };
  } catch (error) {
    if (error instanceof BadCompoundFile) throw new UnreadableMessage('the file is damaged');
    throw error;
  }
}
