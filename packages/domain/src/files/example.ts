// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The stand-in for a document the hosted demo says somebody filed (ADR 0094).
// The demo's seed has no storage to write to, so it records a file with the
// size and hash of these bytes, and the file service makes them again from
// the file's name when somebody opens it. One page, the same every time for
// the same name. It names nobody, and says on its face that it is an example.

/** A4, in points. */
const PAGE = { width: 595, height: 842, left: 64, top: 742 } as const;
const TITLE_SIZE = 24;
const TEXT_SIZE = 12;
/** Characters that fit across the page at each size, in Helvetica. */
const TITLE_WIDTH = 34;
const TEXT_WIDTH = 76;

const WORDS = [
  'This is an example document from the Fairfold demo.',
  'In a real workspace, this is where the file that somebody uploaded would open. The demo has nobody’s real files in it, so each document is a page like this one.',
  'The organisations and people in the demo are made up.',
];

/** The bytes of the characters beyond Latin 1 that a name or these words may have (WinAnsiEncoding). */
const BYTES: Readonly<Record<string, number>> = {
  '€': 0x80,
  '…': 0x85,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
};

/** A character's byte: a question mark for one the font does not have. */
function byteOf(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  const plain = (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff);
  return BYTES[character] ?? (plain ? code : 0x3f);
}

/** A PDF string in hexadecimal, which has no character to escape. */
const hex = (text: string): string =>
  `<${Array.from(text, (character) => byteOf(character).toString(16).padStart(2, '0')).join('')}>`;

/** The words in lines of at most `width` characters. A longer word is cut. */
function lines(text: string, width: number): string[] {
  const found = [''];
  for (const word of text.split(/\s+/u).flatMap((part) => part.match(/.{1,30}/gu) ?? [])) {
    const last = found.at(-1) ?? '';
    if (last === '') found[found.length - 1] = word;
    else if (last.length + 1 + word.length <= width) found[found.length - 1] = `${last} ${word}`;
    else found.push(word);
  }
  return found;
}

/** The page the demo shows for the file called `name`, as a PDF. */
export function exampleDocument(name: string): Uint8Array<ArrayBuffer> {
  const title = name.replace(/\.[a-z0-9]{1,5}$/iu, '');
  const written: string[] = [];
  let y: number = PAGE.top;
  const write = (font: string, size: number, text: string) => {
    written.push(
      `BT /${font} ${String(size)} Tf ${String(PAGE.left)} ${String(y)} Td ${hex(text)} Tj ET`,
    );
    y -= Math.round(size * 1.4);
  };
  for (const line of lines(title, TITLE_WIDTH)) write('Bold', TITLE_SIZE, line);
  for (const paragraph of WORDS) {
    y -= TEXT_SIZE;
    for (const line of lines(paragraph, TEXT_WIDTH)) write('Plain', TEXT_SIZE, line);
  }
  const content = written.join('\n');
  const font = (base: string) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Lang (en-GB) /ViewerPreferences << /DisplayDocTitle true >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(PAGE.width)} ${String(PAGE.height)}] /Contents 4 0 R /Resources << /Font << /Plain 5 0 R /Bold 6 0 R >> >> >>`,
    `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
    font('Helvetica'),
    font('Helvetica-Bold'),
    `<< /Title ${hex(title)} >>`,
  ];
  // Everything written is ASCII, so a character is a byte and the offsets are right.
  let text = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const at = text.length;
    text += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const start = text.length;
  text += [
    'xref',
    `0 ${String(objects.length + 1)}`,
    '0000000000 65535 f ',
    ...offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info 7 0 R >>`,
    'startxref',
    String(start),
    '%%EOF\n',
  ].join('\n');
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}
