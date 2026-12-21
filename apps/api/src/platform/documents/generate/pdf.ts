// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The PDF renderer (ADR 0040): pdfkit, in process and with no network. It
// takes a document model that has passed documentModelSchema and writes a
// tagged PDF in pdfkit's PDF/UA mode: the language and title set and shown,
// one H1, an H2 and bookmark-worthy heading for each section, and each block
// as its structure element (headings, paragraphs, lists, and tables whose
// first row is header cells). Every character is set in the embedded,
// subset Atkinson Hyperlegible Next (ADR 0045), and the model's text is set
// as text, never read as markup or a link. Nothing names an author, a
// tenant or a version. This is the only file that imports pdfkit.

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
 * in fonts/OFL.txt.
 */
const FONTS = {
  body: new URL('fonts/atkinson-hyperlegible-next-regular.ttf', import.meta.url),
  bold: new URL('fonts/atkinson-hyperlegible-next-bold.ttf', import.meta.url),
} as const;

let fonts: Promise<{ body: Uint8Array; bold: Uint8Array }> | undefined;

/** The typeface's bytes, read once. */
const fontBytes = () =>
  (fonts ??= Promise.all([readFile(FONTS.body), readFile(FONTS.bold)]).then(([body, bold]) => ({
    body,
    bold,
  })));

const INK = '#1b1b1f';
const SIZE = { h1: 22, h2: 16, h3: 13, h4: 12, body: 11 } as const;

const headingSize = (level: number) => (level <= 3 ? SIZE.h3 : SIZE.h4);

type Doc = InstanceType<typeof PDFDocument>;
type Parent = ReturnType<Doc['struct']>;

function block(doc: Doc, parent: Parent, item: DocumentBlock) {
  switch (item.type) {
    case 'heading':
      doc.moveDown(0.5).font('bold').fontSize(headingSize(item.level));
      doc.text(item.text, { structParent: parent, structType: `H${String(item.level)}` });
      doc.font('body').fontSize(SIZE.body);
      return;
    case 'paragraph':
      if (item.text === '') return;
      doc.text(item.text, { structParent: parent, structType: 'P', paragraphGap: 6 });
      return;
    case 'list': {
      const list = doc.struct('L');
      parent.add(list);
      doc.list(item.items, {
        structParent: list,
        listType: item.ordered ? 'numbered' : 'bullet',
        paragraphGap: 2,
      });
      list.end();
      doc.moveDown(0.5);
      return;
    }
    case 'table':
      doc.table({
        structParent: parent,
        // A wide table gives its first column, which names the row, more room than
        // the figures beside it, so a name is not broken in the middle of a word.
        ...(item.header.length >= 4
          ? { columnStyles: (column: number) => (column === 0 ? { width: '28%' } : '*') }
          : {}),
        data: [
          item.header.map((text) => ({ text, type: 'TH', scope: 'Column' }) as const),
          ...item.rows,
        ],
      });
      doc.moveDown(0.5);
      return;
  }
}

/** The document as a stream of pieces of its PDF. */
export const renderPdf: DocumentRenderer = (model, createdAt) => {
  const checked: DocumentModel = documentModelSchema.parse(model);
  return (async function* pieces() {
    const doc = new PDFDocument({
      pdfVersion: '1.7',
      subset: 'PDF/UA',
      tagged: true,
      displayTitle: true,
      lang: DOCUMENT_LANGUAGE,
      size: 'A4',
      margin: 56,
      info: {
        Title: checked.title,
        CreationDate: createdAt,
        Producer: 'Fairfold',
        Creator: 'Fairfold',
      },
    });
    const { body, bold } = await fontBytes();
    doc.registerFont('body', body);
    doc.registerFont('bold', bold);
    doc.fillColor(INK);

    const document = doc.struct('Document');
    doc.addStructure(document);
    doc.font('bold').fontSize(SIZE.h1);
    doc.text(checked.title, { structParent: document, structType: 'H1' });
    doc.font('body').fontSize(SIZE.body).moveDown(0.5);
    for (const section of checked.sections) {
      const part = doc.struct('Sect');
      document.add(part);
      doc.moveDown(0.5).font('bold').fontSize(SIZE.h2);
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
export async function renderPdfBytes(model: DocumentModel, createdAt: Date): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  for await (const piece of renderPdf(model, createdAt)) pieces.push(piece);
  return Buffer.concat(pieces);
}
