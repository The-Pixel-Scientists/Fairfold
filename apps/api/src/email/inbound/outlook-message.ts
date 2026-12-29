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
  forwardedText,
  htmlToText,
  readDate,
  readHeaders,
  readMailboxes,
  UnreadableMessage,
  type Attachment,
  type Header,
  type Mailbox,
  type ParsedMessage,
} from './mime.ts';
import { decoderFor, expandRichText, richTextWords } from './rich-text.ts';

const MAX_DEPTH = 8;
const MAX_ATTACHMENTS = 100;
const MAX_PEOPLE = 2000;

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
  smtp: 0x39fe,
  htmlCodePage: 0x3fde,
  codePage: 0x3ffd,
  senderSmtp: 0x5d01,
  fromSmtp: 0x5d02,
} as const;

const TEXT = 0x001f;
const BYTE_TEXT = 0x001e;
const BINARY = 0x0102;
const FOLDER = 0x000d;
const WHOLE_NUMBER = 0x0003;
const TIME = 0x0040;

/** An attachment that is itself an email, and one that is another program's object. */
const EMBEDDED_MESSAGE = 5;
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

  time(id: number): Date | null {
    const found = this.#fixed.get(id);
    if (found?.type !== TIME) return null;
    const ms = found.value.readBigUInt64LE(0) / 10_000n - EPOCH_1601_MS;
    // The years 1970 to 9999: anything else is a time nobody set.
    return ms > 0n && ms < 253_402_300_800_000n ? new Date(Number(ms)) : null;
  }

  text(id: number): string | undefined {
    const wide = this.#stream(id, TEXT);
    const bytes = wide ?? this.#stream(id, BYTE_TEXT);
    if (bytes === undefined) return undefined;
    const text =
      wide === undefined
        ? decoderFor(this.#codePage).decode(bytes)
        : new TextDecoder('utf-16le').decode(bytes);
    return text.replace(/\0+$/, '');
  }

  /** Text that says something, trimmed. */
  words(id: number): string | undefined {
    const text = this.text(id)?.trim();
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
  attachments: Attachment[];
  attachmentsCut: boolean;
  forwarded: Mailbox[];
}

/** An internet address, or nothing: Exchange's own addresses reach nobody outside it. */
const internetAddress = (value: string | undefined): string | undefined => {
  const address = value?.trim().toLowerCase();
  return address !== undefined && /^[^\s@<>"]+@[^\s@<>"]+$/.test(address) ? address : undefined;
};

/** A person as Outlook names them. With no internet address, their name stands in for it. */
function mailbox(name: string | undefined, ...addresses: (string | undefined)[]): Mailbox | null {
  const address = addresses.map(internetAddress).find((each) => each !== undefined);
  if (address !== undefined) {
    const known = name === undefined || name.toLowerCase() === address ? null : name;
    return { name: known?.replace(/^'(.*)'$/, '$1').slice(0, 200) ?? null, address };
  }
  return name === undefined ? null : { name: null, address: name.slice(0, 320) };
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
    (kind === CC || kind === BCC ? cc : to).push(found);
  }
  return { to, cc };
}

function wordsOf(message: Properties): string {
  const plain = message.words(ID.body);
  if (plain !== undefined) return plain.replace(/\r\n?/g, '\n');
  const html = message.bytes(ID.html);
  if (html !== undefined && html.length > 0) {
    return htmlToText(decoderFor(message.number(ID.htmlCodePage) ?? message.codePage).decode(html));
  }
  const htmlText = message.words(ID.html);
  if (htmlText !== undefined) return htmlToText(htmlText);
  const rich = message.bytes(ID.richText);
  const rtf = rich === undefined ? null : expandRichText(rich);
  return rtf === null ? '' : richTextWords(rtf);
}

function readMessage(
  entry: Entry,
  headerBytes: number,
  depth: number,
  found: Found,
): ParsedMessage {
  if (depth > MAX_DEPTH) throw new UnreadableMessage('it nests too deeply');
  const message = new Properties(entry, headerBytes);
  const headers: Header[] = readHeaders(message.text(ID.headers) ?? '');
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
  const named = readMailboxes(header('from'))[0];
  const whole = [named, from, sender].find((each) => internetAddress(each?.address) !== undefined);
  const inExchange =
    whole === undefined &&
    [ID.fromKind, ID.senderKind].some((id) => message.words(id)?.toUpperCase() === 'EX');

  const quoted: string[] = [];
  const own = wordsOf(message);
  for (const [name, child] of [...entry.children].sort(([a], [b]) => a.localeCompare(b))) {
    if (!name.startsWith('__attach_version1.0_')) continue;
    const attachment = new Properties(child, 8, message.codePage);
    const inner = attachment.folder(ID.content);
    if (inner !== undefined) {
      // Another program's object has no name or words of its own to keep.
      if (attachment.number(ID.method) !== EMBEDDED_MESSAGE) continue;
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
    const found: Found = { attachments: [], attachmentsCut: false, forwarded: [] };
    return { ...readMessage(root, 32, 0, found), ...found };
  } catch (error) {
    if (error instanceof BadCompoundFile) throw new UnreadableMessage('the file is damaged');
    throw error;
  }
}
