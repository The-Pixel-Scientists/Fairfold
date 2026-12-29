// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words of an email Outlook kept only as rich text (Microsoft's
// MS-OXRTFCP and MS-OXRTFEX). Outlook compresses it, and where the email was
// written as HTML it hides that HTML inside, which is taken back out here. A
// message saved from Outlook nearly always has its plain text as well, so
// this is only for one that does not.

import { htmlToText } from './mime.ts';

const COMPRESSED = 0x75465a4c;
const NOT_COMPRESSED = 0x414c454d;
const WINDOW = 4096;
/** Two bytes copy 17 at the most, so what comes out is never more than this many times what went in. */
const MOST_FOR_ONE = 9;
const MAX_NESTING = 500;

/** What the compression's window starts with, by its specification. */
const PRELOADED =
  '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern ' +
  '\\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0' +
  '\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx';

/** Undoes the compression, as far as `most` bytes. Null when it is not Outlook's, or is damaged. */
export function expandRichText(bytes: Uint8Array, most: number): string | null {
  const from = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (from.length < 16) return null;
  const size = Math.min(from.readUInt32LE(4), from.length * MOST_FOR_ONE, most);
  const kind = from.readUInt32LE(8);
  if (kind === NOT_COMPRESSED) return from.toString('latin1', 16, 16 + size);
  if (kind !== COMPRESSED) return null;

  const window = Buffer.alloc(WINDOW, ' ');
  window.write(PRELOADED, 'latin1');
  const out = Buffer.alloc(size);
  let written = 0;
  let write = PRELOADED.length;
  const put = (byte: number) => {
    if (written < size) out[written++] = byte;
    window[write] = byte;
    write = (write + 1) % WINDOW;
  };
  let at = 16;
  while (written < size && at < from.length) {
    const flags = from[at++] ?? 0;
    for (let bit = 0; bit < 8 && written < size && at < from.length; bit++) {
      if ((flags & (1 << bit)) === 0) {
        put(from[at++] ?? 0);
        continue;
      }
      if (at + 1 >= from.length) return null;
      const pair = from.readUInt16BE(at);
      at += 2;
      let read = pair >> 4;
      // Pointing at the place being written to is how it says it has finished.
      if (read === write) return out.toString('latin1', 0, written);
      for (let left = (pair & 0xf) + 2; left > 0; left--) {
        put(window[read] ?? 0);
        read = (read + 1) % WINDOW;
      }
    }
  }
  return out.toString('latin1', 0, written);
}

/** Groups that hold settings or pictures, never words. */
const NOT_WORDS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'footer',
  'listtable',
  'listoverridetable',
  'themedata',
  'generator',
]);

const SPOKEN: Readonly<Record<string, string>> = {
  par: '\n',
  line: '\n',
  row: '\n',
  tab: '\t',
  cell: '\t',
  emdash: '\u2014',
  endash: '\u2013',
  lquote: '\u2018',
  rquote: '\u2019',
  ldblquote: '\u201c',
  rdblquote: '\u201d',
  bullet: '\u2022',
};

interface Group {
  /** Inside something that holds no words. */
  skip: boolean;
  /** Inside a piece of the original HTML. */
  tag: boolean;
  /** Inside what stands in for the HTML in a program that reads only rich text. */
  standIn: boolean;
  /** Characters that follow a \u, for a program that cannot read it. */
  after: number;
}

/** The words of a rich text document. */
export function richTextWords(rtf: string): string {
  const codePage = /\\ansicpg(\d{3,5})/.exec(rtf)?.[1] ?? '1252';
  const decoder = decoderFor(Number(codePage));
  const html = /\\fromhtml1?\b/.test(rtf.slice(0, 1000));
  const out: string[] = [];
  let bytes: number[] = [];
  const flush = () => {
    if (bytes.length === 0) return;
    out.push(decoder.decode(Uint8Array.from(bytes)));
    bytes = [];
  };
  const say = (text: string) => {
    flush();
    out.push(text);
  };

  const groups: Group[] = [];
  let group: Group = { skip: false, tag: false, standIn: false, after: 1 };
  let pass = 0;
  const heard = () => !group.skip && (!html || group.tag || !group.standIn);
  const token = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n]+)/gi;
  for (const match of rtf.matchAll(token)) {
    const [, word, number, hex, symbol, brace, text] = match;
    if (brace === '{') {
      if (groups.length >= MAX_NESTING) break;
      groups.push(group);
      group = { ...group };
    } else if (brace === '}') {
      flush();
      group = groups.pop() ?? group;
      pass = 0;
    } else if (word !== undefined) {
      const name = word.toLowerCase();
      if (name === 'htmlrtf') group.standIn = number !== '0';
      else if (name === 'htmltag') {
        group.skip = false;
        group.tag = true;
      } else if (NOT_WORDS.has(name)) group.skip = true;
      else if (name === 'uc') group.after = Math.max(Number(number ?? 1), 0);
      else if (name === 'u' && number !== undefined) {
        if (heard()) say(String.fromCharCode(Number(number) & 0xffff));
        pass = group.after;
      } else if (heard() && SPOKEN[name] !== undefined) say(SPOKEN[name]);
    } else if (hex !== undefined) {
      if (pass > 0) pass--;
      else if (heard()) bytes.push(Number.parseInt(hex, 16));
    } else if (symbol !== undefined) {
      // \* starts a group that a reader who does not know its name passes over.
      if (symbol === '*') group.skip = true;
      else if (heard() && '\\{}'.includes(symbol)) say(symbol);
      else if (heard() && symbol === '~') say('\u00a0');
    } else if (text !== undefined) {
      const passed = Math.min(pass, text.length);
      pass -= passed;
      if (heard()) for (const char of text.slice(passed)) bytes.push(char.charCodeAt(0) & 0xff);
    }
  }
  flush();
  const words = out.join('');
  return html ? htmlToText(words) : words.replace(/\n{3,}/g, '\n\n').trim();
}

/** Windows' numbers for the character sets TextDecoder knows by name. */
const CODE_PAGES: Readonly<Record<number, string>> = {
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  10000: 'macintosh',
  20127: 'windows-1252',
  20866: 'koi8-r',
  21866: 'koi8-u',
  28605: 'iso-8859-15',
  50220: 'iso-2022-jp',
  51932: 'euc-jp',
  51949: 'euc-kr',
  54936: 'gb18030',
  65001: 'utf-8',
};

const decoders = new Map<string, InstanceType<typeof TextDecoder>>();

/** The decoder for one of Windows' code pages; Western European for one it does not know. */
export function decoderFor(codePage: number): InstanceType<typeof TextDecoder> {
  const name =
    CODE_PAGES[codePage] ??
    (codePage >= 1250 && codePage <= 1258
      ? `windows-${codePage}`
      : codePage >= 28591 && codePage <= 28599
        ? `iso-8859-${codePage - 28590}`
        : 'windows-1252');
  const decoder = decoders.get(name) ?? new TextDecoder(name);
  decoders.set(name, decoder);
  return decoder;
}
