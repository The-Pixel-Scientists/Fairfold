// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The PDF renderer (ADR 0040): pdfkit, in process and with no network. It
// takes a document model that has passed documentModelSchema and writes a
// tagged PDF in pdfkit's PDF/UA mode: the language and title set and shown,
// one H1, an H2 and bookmark-worthy heading for each section, and each block
// as its structure element (headings, paragraphs, lists, and tables whose
// first row is header cells). Every character is set in the embedded,
// subset Atkinson Hyperlegible Next (ADR 0045), or in Noto Sans where that
// lacks a letter of the text, and the model's text is set as text, never read
// as markup or a link. Nothing names an author, a tenant or a version. This is
// the only file that imports pdfkit.

import { readFile } from 'node:fs/promises';

import PDFDocument from 'pdfkit';

import {
  DOCUMENT_LANGUAGE,
  documentModelSchema,
  type DocumentBlock,
  type DocumentModel,
  type DocumentRenderer,
} from './model.ts';

/**
 * The static regular and bold cuts of the console's typeface, in full (the
 * console's file is a Latin subset without Welsh letters such as ŵ, and a
 * variable font pdfkit cannot subset). From Google Fonts, v7, under the OFL
 * in fonts/OFL.txt. It lacks letters that many names are written with: Yoruba,
 * Igbo and Vietnamese ones, and all of Greek and Cyrillic. Text with one of
 * those is set in Noto Sans, from the Noto Project under the OFL in
 * fonts/OFL-noto-sans.txt.
 */
const FONTS = {
  body: new URL('fonts/atkinson-hyperlegible-next-regular.ttf', import.meta.url),
  bold: new URL('fonts/atkinson-hyperlegible-next-bold.ttf', import.meta.url),
  bodyWide: new URL('fonts/noto-sans-regular.ttf', import.meta.url),
  boldWide: new URL('fonts/noto-sans-bold.ttf', import.meta.url),
} as const;

type Face = keyof typeof FONTS;

let fonts: Promise<[Face, Uint8Array][]> | undefined;

/** Each typeface's bytes, read once. */
const fontBytes = () =>
  (fonts ??= Promise.all(
    Object.entries(FONTS).map(async ([face, at]): Promise<[Face, Uint8Array]> => [
      face as Face,
      await readFile(at),
    ]),
  ));

const INK = '#1b1b1f';
const SIZE = { h1: 22, h2: 16, h3: 13, h4: 12, body: 11 } as const;

const headingSize = (level: number) => (level <= 3 ? SIZE.h3 : SIZE.h4);

type Doc = InstanceType<typeof PDFDocument>;
type Parent = ReturnType<Doc['struct']>;

/** How many letters of the text a face has no shape for. Spaces and line breaks need none. */
function lacks(doc: Doc, face: Face, text: string): number {
  const { font } = doc.font(face)._font;
  return Array.from(text).filter(
    (letter) => /\S/u.test(letter) && !font.hasGlyphForCodePoint(letter.codePointAt(0) ?? 0),
  ).length;
}

/** The face to set the text in: the console's own, unless Noto Sans has a letter of it that lacks. */
function faceOf(doc: Doc, weight: 'body' | 'bold', text: string): Face {
  const lacking = lacks(doc, weight, text);
  if (lacking === 0) return weight;
  const wide = `${weight}Wide` as const;
  return lacks(doc, wide, text) < lacking ? wide : weight;
}

/**
 * Noto Sans draws a few letters as a plain letter and a mark: ị, ọ, ẹ, ụ and ṣ
 * among them. pdfkit keeps what a shape says from the first time it is used,
 * so after one of those the plain letter would be read back as the marked one
 * for the rest of the file ("Mixed" as "Mịxed") by a screen reader, a search
 * or a copy. Setting each part once on its own first gives every shape its own
 * letter. Nothing on the page changes.
 */
function ownLetters(doc: Doc, face: Face, text: string): void {
  const embedded = doc.font(face)._font;
  for (const letter of new Set(text)) {
    const parts = letter.normalize('NFD');
    if (parts === letter || embedded.layout(letter).glyphs.length < 2) continue;
    for (const part of parts) embedded.encode(part);
  }
}

/** The face to set the text in, ready for it. */
function faceFor(doc: Doc, weight: 'body' | 'bold', text: string): Face {
  const face = faceOf(doc, weight, text);
  ownLetters(doc, face, text);
  return face;
}

const setFace = (doc: Doc, weight: 'body' | 'bold', text: string): Doc =>
  doc.font(faceFor(doc, weight, text));

function block(doc: Doc, parent: Parent, item: DocumentBlock) {
  switch (item.type) {
    case 'heading':
      doc.moveDown(0.5);
      setFace(doc, 'bold', item.text).fontSize(headingSize(item.level));
      doc.text(item.text, { structParent: parent, structType: `H${String(item.level)}` });
      doc.font('body').fontSize(SIZE.body);
      return;
    case 'paragraph':
      if (item.text === '') return;
      setFace(doc, 'body', item.text);
      doc.text(item.text, { structParent: parent, structType: 'P', paragraphGap: 6 });
      doc.font('body');
      return;
    case 'list': {
      const list = doc.struct('L');
      parent.add(list);
      setFace(doc, 'body', item.items.join(''));
      doc.list(item.items, {
        structParent: list,
        listType: item.ordered ? 'numbered' : 'bullet',
        paragraphGap: 2,
      });
      list.end();
      doc.font('body').moveDown(0.5);
      return;
    }
    case 'table': {
      const cell = (text: string) => {
        const src = faceFor(doc, 'body', text);
        return src === 'body' ? { text } : { text, font: { src } };
      };
      const data = [
        item.header.map((text) => ({ ...cell(text), type: 'TH', scope: 'Column' }) as const),
        ...item.rows.map((row) => row.map(cell)),
      ];
      doc.font('body');
      doc.table({
        structParent: parent,
        // A wide table gives its first column, which names the row, more room than
        // the figures beside it, so a name is not broken in the middle of a word.
        ...(item.header.length >= 4
          ? { columnStyles: (column: number) => (column === 0 ? { width: '28%' } : '*') }
          : {}),
        data,
      });
      doc.moveDown(0.5);
      return;
    }
  }
}

/** A tagged PDF with its title, language and typefaces, and nothing on its first page yet. */
async function openDocument(
  title: string,
  createdAt: Date,
  layout: 'portrait' | 'landscape' = 'portrait',
): Promise<Doc> {
  const doc = new PDFDocument({
    pdfVersion: '1.7',
    subset: 'PDF/UA',
    tagged: true,
    displayTitle: true,
    lang: DOCUMENT_LANGUAGE,
    size: 'A4',
    layout,
    margin: 56,
    info: {
      Title: title,
      CreationDate: createdAt,
      Producer: 'Fairfold',
      Creator: 'Fairfold',
    },
  });
  for (const [face, bytes] of await fontBytes()) doc.registerFont(face, bytes);
  doc.fillColor(INK);
  return doc;
}

/** The document as a stream of pieces of its PDF. */
export const renderPdf: DocumentRenderer = (model, createdAt) => {
  const checked: DocumentModel = documentModelSchema.parse(model);
  return (async function* pieces() {
    const doc = await openDocument(checked.title, createdAt);

    const document = doc.struct('Document');
    doc.addStructure(document);
    setFace(doc, 'bold', checked.title).fontSize(SIZE.h1);
    doc.text(checked.title, { structParent: document, structType: 'H1' });
    doc.font('body').fontSize(SIZE.body).moveDown(0.5);
    for (const section of checked.sections) {
      const part = doc.struct('Sect');
      document.add(part);
      doc.moveDown(0.5);
      setFace(doc, 'bold', section.heading).fontSize(SIZE.h2);
      doc.text(section.heading, { structParent: part, structType: 'H2' });
      doc.font('body').fontSize(SIZE.body).moveDown(0.25);
      for (const item of section.blocks) block(doc, part, item);
      part.end();
    }
    document.end();
    doc.end();
    for await (const piece of doc) yield piece as Uint8Array;
  })();
};

/** The whole PDF in one piece, for a response small enough to hold. */
export const renderPdfBytes = (model: DocumentModel, createdAt: Date): Promise<Uint8Array> =>
  whole(renderPdf(model, createdAt));

/** One landscape page that says something about somebody, set in the middle under a frame. */
export interface CertificatePage {
  /** The PDF's title, and the first line of the page. */
  readonly title: string;
  /** Whose logo it is, for somebody who cannot see it. */
  readonly organisation: string;
  /** The organisation's logo as a PNG, at the top. */
  readonly logo: Uint8Array | null;
  readonly name: string;
  /** The sentence under the name. */
  readonly statement: string;
  readonly words: string;
  readonly facts: readonly { readonly term: string; readonly value: string }[];
  /** The last lines: who it is from, and the day it was made. */
  readonly signer: string;
  readonly made: string;
}

const PALE = '#5c5a55';
const FRAME = '#8a877f';

/** The largest of these sizes that sets the text in so many lines, or the smallest. */
function fitting(doc: Doc, text: string, sizes: readonly number[], width: number, lines: number) {
  const fits = (size: number) =>
    doc.fontSize(size).heightOfString(text, { width }) <= doc.currentLineHeight(true) * lines + 1;
  return sizes.find(fits) ?? sizes.at(-1) ?? SIZE.body;
}

/**
 * The page as a PDF, or null when no typeface here has a letter of what it
 * says: a name with a box in it is worse than no certificate.
 */
export async function renderCertificate(
  page: CertificatePage,
  createdAt: Date,
): Promise<Uint8Array | null> {
  const doc = await openDocument(page.title, createdAt, 'landscape');
  const all = [page.name, page.statement, page.words, page.signer, page.made];
  for (const text of [...all, ...page.facts.map(({ value }) => value)]) {
    if (lacks(doc, faceFor(doc, 'body', text), text) > 0) return null;
  }
  const { width, height } = doc.page;
  // The frame is decoration, so a screen reader is not told of it.
  doc.markContent('Artifact', { type: 'Layout' });
  doc.lineWidth(1.5).strokeColor(FRAME);
  doc.rect(26, 26, width - 52, height - 52).stroke();
  doc
    .lineWidth(0.5)
    .rect(32, 32, width - 64, height - 64)
    .stroke();
  doc.endMarkedContent();

  const document = doc.struct('Document');
  doc.addStructure(document);
  const left = 90;
  const across = width - left * 2;
  const line = (
    text: string,
    structType: string,
    { sizes, bold = false, colour = INK, gap, lines = 1 }: LineLook,
  ) => {
    if (text === '') return;
    setFace(doc, bold ? 'bold' : 'body', text).fillColor(colour);
    doc.fontSize(fitting(doc, text, sizes, across, lines));
    doc.text(text, left, doc.y, {
      width: across,
      align: 'center',
      structParent: document,
      structType,
    });
    doc.y += gap;
  };

  doc.y = 110;
  if (page.logo !== null) {
    const { logo } = page;
    const box = { width: 200, height: 62 };
    document.add(
      doc.struct('Figure', { alt: `${page.organisation} logo` }, () => {
        doc.image(logo, (width - box.width) / 2, 58, {
          fit: [box.width, box.height],
          align: 'center',
          valign: 'center',
        });
      }),
    );
    doc.y = 58 + box.height + 26;
  }
  line(page.title, 'H1', { sizes: [17], colour: PALE, gap: 14 });
  line(page.name, 'P', { sizes: [34, 28, 22, 17, 13], bold: true, gap: 8, lines: 2 });
  line(page.statement, 'P', { sizes: [15, 13, 11], gap: 12, lines: 2 });
  line(page.words, 'P', { sizes: [12, 11, 10], colour: PALE, gap: 0, lines: 4 });

  const list = doc.struct('L');
  document.add(list);
  const column = across / Math.max(page.facts.length, 1);
  for (const [index, { term, value }] of page.facts.entries()) {
    const at = left + column * index;
    const set = { width: column - 12, align: 'center', structType: 'LBody' } as const;
    const item = doc.struct('LI');
    list.add(item);
    doc.font('body').fillColor(PALE).fontSize(10);
    doc.text(term, at + 6, height - 172, { ...set, structParent: item, structType: 'Lbl' });
    setFace(doc, 'bold', value).fillColor(INK);
    doc.fontSize(fitting(doc, value, [13, 11, 9], column - 12, 2));
    doc.text(value, at + 6, height - 156, { ...set, structParent: item });
    item.end();
  }
  list.end();
  doc.y = height - 112;
  line(page.signer, 'P', { sizes: [12, 11, 10], gap: 2 });
  line(page.made, 'P', { sizes: [10], colour: PALE, gap: 0 });
  document.end();
  doc.end();
  return whole(doc);
}

interface LineLook {
  readonly sizes: readonly number[];
  readonly bold?: boolean;
  readonly colour?: string;
  readonly gap: number;
  readonly lines?: number;
}

async function whole(source: AsyncIterable<unknown>): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  for await (const piece of source) pieces.push(piece as Uint8Array);
  return Buffer.concat(pieces);
}
