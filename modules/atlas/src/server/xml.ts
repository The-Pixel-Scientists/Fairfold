// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reads the XML inside an Excel workbook as it arrives: each tag as it opens
// and closes, and the words between. It knows only what a workbook uses. A
// document type, which could define words that grow without end, is refused.

import { UnreadableFile } from './read-file.ts';

export interface XmlEvents {
  /** Names have no prefix: `x:row` is `row`. */
  open(name: string, attributes: ReadonlyMap<string, string>): void;
  close(name: string): void;
  text(words: string): void;
}

/** Longer than any tag a workbook has, and as much of one as is ever held. */
const MAX_HELD = 256 * 1024;

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

const plain = (words: string): string =>
  words.includes('&')
    ? words.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{1,8}));/gi, (_, hex, decimal, name) => {
        if (typeof name === 'string') return NAMED[name] ?? '';
        const code =
          typeof hex === 'string' ? Number.parseInt(hex, 16) : Number.parseInt(String(decimal), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      })
    : words;

const local = (name: string): string => name.slice(name.indexOf(':') + 1);

const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Where the tag that starts at `from` ends, minding a `>` inside quotes, or -1. */
function tagEnd(held: string, from: number): number {
  let quote = '';
  for (let at = from; at < held.length; at += 1) {
    const letter = held.charAt(at);
    if (quote !== '') {
      if (letter === quote) quote = '';
    } else if (letter === '"' || letter === "'") quote = letter;
    else if (letter === '>') return at;
  }
  return -1;
}

export function xmlReader(events: XmlEvents): { push(text: string): void; end(): void } {
  let held = '';
  let depth = 0;
  let begun = false;

  /** Skips or takes what starts with `opening` and runs to `closing`. False where more is to come. */
  const upTo = (at: number, opening: string, closing: string): number => {
    const end = held.indexOf(closing, at + opening.length);
    return end === -1 ? -1 : end + closing.length;
  };

  function tag(body: string): void {
    if (body.startsWith('/')) {
      depth -= 1;
      if (depth < 0) throw new UnreadableFile();
      events.close(local(body.slice(1).trim()));
      return;
    }
    const alone = body.endsWith('/');
    const name = /^[\w:.-]+/.exec(body)?.[0];
    if (name === undefined) throw new UnreadableFile();
    const attributes = new Map<string, string>();
    for (const [, key = '', double, single] of body.slice(name.length).matchAll(ATTRIBUTE)) {
      attributes.set(local(key), plain(double ?? single ?? ''));
    }
    begun = true;
    events.open(local(name), attributes);
    if (alone) events.close(local(name));
    else depth += 1;
  }

  return {
    push(text) {
      held += text.replaceAll('\uFEFF', '');
      let at = 0;
      while (at < held.length) {
        if (held.charAt(at) !== '<') {
          const next = held.indexOf('<', at);
          // The end of a piece can fall inside `&amp;`, so words wait for the tag after them.
          if (next === -1) break;
          if (depth > 0) events.text(plain(held.slice(at, next)));
          at = next;
          continue;
        }
        let end: number;
        if (held.startsWith('<!--', at)) end = upTo(at, '<!--', '-->');
        else if (held.startsWith('<![CDATA[', at)) {
          end = upTo(at, '<![CDATA[', ']]>');
          if (end !== -1) events.text(held.slice(at + 9, end - 3));
        } else if (held.startsWith('<?', at)) end = upTo(at, '<?', '?>');
        else if (held.startsWith('<!', at)) {
          // It may yet be a comment or CDATA whose start has not all arrived.
          if (held.length - at >= 9) throw new UnreadableFile();
          end = -1;
        } else {
          const close = tagEnd(held, at + 1);
          if (close !== -1) tag(held.slice(at + 1, close));
          end = close === -1 ? -1 : close + 1;
        }
        if (end === -1) break;
        at = end;
      }
      held = held.slice(at);
      if (held.length > MAX_HELD) throw new UnreadableFile();
    },
    end() {
      if (!begun || depth !== 0 || held.trim() !== '') throw new UnreadableFile();
    },
  };
}
