// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The part of pdfkit (0.21, which ships no types) that the renderer uses.

declare module 'pdfkit' {
  import type { Readable } from 'node:stream';

  interface StructureElement {
    add(child: StructureElement | (() => void)): StructureElement;
    end(): void;
  }

  interface TextOptions {
    readonly structParent?: StructureElement;
    readonly structType?: string;
    readonly width?: number;
    readonly paragraphGap?: number;
    readonly lineGap?: number;
    readonly align?: 'left' | 'center' | 'right';
  }

  interface ListOptions extends TextOptions {
    readonly listType?: 'bullet' | 'numbered';
    readonly bulletRadius?: number;
    readonly textIndent?: number;
  }

  type TableCell =
    | string
    | {
        readonly text: string;
        readonly type?: 'TH' | 'TD';
        readonly scope?: 'Column' | 'Row';
        readonly font?: { readonly src: string };
      };

  interface TableOptions {
    readonly structParent?: StructureElement;
    readonly data: readonly (readonly TableCell[])[];
    readonly columnStyles?: unknown;
    readonly rowStyles?: unknown;
    readonly defaultStyle?: unknown;
  }

  interface DocumentOptions {
    readonly pdfVersion?: string;
    readonly subset?: 'PDF/UA';
    readonly tagged?: boolean;
    readonly displayTitle?: boolean;
    readonly lang?: string;
    readonly size?: string;
    readonly layout?: 'portrait' | 'landscape';
    readonly margin?: number;
    readonly autoFirstPage?: boolean;
    readonly bufferPages?: boolean;
    readonly info?: {
      readonly Title?: string;
      readonly CreationDate?: Date;
      readonly Producer?: string;
      readonly Creator?: string;
    };
  }

  class PDFDocument extends Readable {
    constructor(options?: DocumentOptions);
    readonly page: {
      readonly width: number;
      readonly height: number;
      readonly margins: { readonly left: number; readonly right: number };
    };
    registerFont(name: string, source: Uint8Array): this;
    font(name: string): this;
    fontSize(size: number): this;
    fillColor(colour: string): this;
    moveDown(lines?: number): this;
    text(text: string, options?: TextOptions): this;
    text(text: string, x: number, y: number, options?: TextOptions): this;
    x: number;
    y: number;
    heightOfString(text: string, options?: TextOptions): number;
    currentLineHeight(includeGap?: boolean): number;
    lineWidth(width: number): this;
    strokeColor(colour: string): this;
    rect(x: number, y: number, width: number, height: number): this;
    stroke(): this;
    image(
      source: Uint8Array,
      x: number,
      y: number,
      options?: {
        readonly fit?: readonly [number, number];
        readonly align?: 'center';
        readonly valign?: 'center';
      },
    ): this;
    markContent(tag: string, options?: Record<string, unknown>): this;
    endMarkedContent(): this;
    /** The embedded face in use, as fontkit opened it. pdfkit has no other way to ask what it holds. */
    readonly _font: {
      readonly font: { hasGlyphForCodePoint(code: number): boolean };
      /** The shapes the text is set with. */
      layout(text: string): { readonly glyphs: readonly unknown[] };
      /** Puts the text's shapes in the file, and records what each says the first time it is used. */
      encode(text: string): unknown;
    };
    list(items: readonly string[], options?: ListOptions): this;
    table(options: TableOptions): unknown;
    struct(type: string, children?: unknown): StructureElement;
    struct(type: string, options: Record<string, unknown>, children?: unknown): StructureElement;
    addStructure(element: StructureElement): this;
    end(): void;
  }

  export default PDFDocument;
}
