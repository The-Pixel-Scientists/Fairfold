// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A Word document from headings, paragraphs and tables, for something a
// member of staff will read, edit and send on. It uses Word's own heading
// styles and marks each table's first row as its headings, so a screen reader
// can find its way about. Nothing in it runs, links out or loads anything.

import { zip } from './zip.ts';

export type WordBlock =
  | { readonly type: 'heading'; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly type: 'paragraph'; readonly text: string }
  /** `columns` is the row of headings. Every row has as many cells. */
  | {
      readonly type: 'table';
      readonly columns: readonly string[];
      /** How wide each column is beside the others. They are alike where nothing is given. */
      readonly widths?: readonly number[];
      readonly rows: readonly (readonly string[])[];
    };

export interface WordDocument {
  readonly title: string;
  readonly blocks: readonly WordBlock[];
}

export const WORD_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const;

const MAIN = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const PART = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

/** What XML has no way to hold: control characters but for tab and new line, and half a letter. */
const UNPRINTABLE = /[\p{Cs}\uFFFE\uFFFF]|(?![\t\n])\p{Cc}/gu;

const escaped = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(UNPRINTABLE, '')
    .replace(/[&<>"]/g, (character) => ENTITIES[character] ?? '');

/** The text as one run, a new line where it has one. */
const run = (text: string): string =>
  `<w:r>${escaped(text)
    .split('\n')
    .map((line) => `<w:t xml:space="preserve">${line}</w:t>`)
    .join('<w:br/>')}</w:r>`;

const paragraph = (text: string, style?: string): string =>
  `<w:p>${style === undefined ? '' : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`}${run(text)}</w:p>`;

/** An A4 page less its margins, in twentieths of a point. */
const PAGE_WIDTH = 9638;

function table({ columns, widths, rows }: Extract<WordBlock, { type: 'table' }>): string {
  const shares = columns.map((_, index) => widths?.[index] ?? 1);
  const whole = shares.reduce((sum, share) => sum + share, 0);
  const width = shares.map((share) => String(Math.floor((PAGE_WIDTH * share) / whole)));
  const row = (cells: readonly string[], heading: boolean) =>
    `<w:tr><w:trPr><w:cantSplit/>${heading ? '<w:tblHeader/>' : ''}</w:trPr>${cells
      .map(
        (text, index) =>
          `<w:tc><w:tcPr><w:tcW w:w="${width[index] ?? '0'}" w:type="dxa"/></w:tcPr>${paragraph(text, heading ? 'TableHeading' : 'TableText')}</w:tc>`,
      )
      .join('')}</w:tr>`;
  return [
    '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/>',
    `<w:tblW w:w="${String(PAGE_WIDTH)}" w:type="dxa"/>`,
    '<w:tblLook w:val="0020" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>',
    `<w:tblGrid>${width.map((each) => `<w:gridCol w:w="${each}"/>`).join('')}</w:tblGrid>`,
    row(columns, true),
    ...rows.map((cells) => row(cells, false)),
    // Word joins two tables that have nothing between them.
    `</w:tbl>${paragraph('', 'TableText')}`,
  ].join('');
}

const block = (content: WordBlock): string => {
  if (content.type === 'heading') {
    return paragraph(content.text, `Heading${String(content.level)}`);
  }
  return content.type === 'table' ? table(content) : paragraph(content.text);
};

const style = (
  id: string,
  name: string,
  { size, bold, before, after }: Record<'size' | 'before' | 'after', number> & { bold: boolean },
  outline?: number,
): string =>
  [
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>`,
    outline === undefined ? '' : '<w:next w:val="Normal"/>',
    `<w:qFormat/><w:pPr>${outline === undefined ? '' : '<w:keepNext/>'}<w:spacing w:before="${String(before)}" w:after="${String(after)}"/>`,
    outline === undefined ? '' : `<w:outlineLvl w:val="${String(outline)}"/>`,
    `</w:pPr><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${String(size)}"/></w:rPr></w:style>`,
  ].join('');

const BORDERS = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
  .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`)
  .join('');

const styles = (language: string): string =>
  [
    `${XML}<w:styles xmlns:w="${MAIN}"><w:docDefaults><w:rPrDefault><w:rPr>`,
    '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="22"/>',
    `<w:lang w:val="${language}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>`,
    '<w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>',
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>',
    style('Title', 'Title', { size: 40, bold: true, before: 0, after: 240 }),
    style('Heading1', 'heading 1', { size: 32, bold: true, before: 480, after: 120 }, 0),
    style('Heading2', 'heading 2', { size: 26, bold: true, before: 320, after: 120 }, 1),
    style('Heading3', 'heading 3', { size: 22, bold: true, before: 240, after: 80 }, 2),
    style('TableText', 'Table Text', { size: 20, bold: false, before: 40, after: 40 }),
    style('TableHeading', 'Table Heading', { size: 20, bold: true, before: 40, after: 40 }),
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr>',
    '<w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>',
    '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/>',
    `<w:tblPr><w:tblBorders>${BORDERS}</w:tblBorders></w:tblPr></w:style></w:styles>`,
  ].join('');

const field = (code: string): string =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/** The document's bytes. `language` is a tag such as `en-GB`, for spelling and screen readers. */
export function wordDocument(
  { title, blocks }: WordDocument,
  { language, madeAt }: { readonly language: string; readonly madeAt: string },
): Buffer {
  return zip({
    '[Content_Types].xml': `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${PART}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${PART}.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="${PART}.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${PACKAGE}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    'docProps/core.xml': `${XML}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escaped(title)}</dc:title><dc:language>${language}</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${madeAt}</dcterms:created></cp:coreProperties>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELATIONS}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${RELATIONS}/footer" Target="footer1.xml"/></Relationships>`,
    'word/styles.xml': styles(language),
    'word/footer1.xml': `${XML}<w:ftr xmlns:w="${MAIN}"><w:p><w:r><w:t xml:space="preserve">Page </w:t></w:r>${field('PAGE')}<w:r><w:t xml:space="preserve"> of </w:t></w:r>${field('NUMPAGES')}</w:p></w:ftr>`,
    'word/document.xml': [
      `${XML}<w:document xmlns:w="${MAIN}" xmlns:r="${RELATIONS}"><w:body>`,
      paragraph(title, 'Title'),
      ...blocks.map(block),
      '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/>',
      '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/>',
      '</w:sectPr></w:body></w:document>',
    ].join(''),
  });
}
