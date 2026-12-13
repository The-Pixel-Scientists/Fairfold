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
  }

  interface ListOptions extends TextOptions {
    readonly listType?: 'bullet' | 'numbered';
    readonly bulletRadius?: number;
    readonly textIndent?: number;
  }

  type TableCell =
    | string
    | { readonly text: string; readonly type?: 'TH' | 'TD'; readonly scope?: 'Column' | 'Row' };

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
      readonly margins: { readonly left: number; readonly right: number };
    };
    registerFont(name: string, source: Uint8Array): this;
    font(name: string): this;
    fontSize(size: number): this;
    fillColor(colour: string): this;
    moveDown(lines?: number): this;
    text(text: string, options?: TextOptions): this;
    list(items: readonly string[], options?: ListOptions): this;
    table(options: TableOptions): unknown;
    struct(type: string, children?: unknown): StructureElement;
    struct(type: string, options: Record<string, unknown>, children?: unknown): StructureElement;
    addStructure(element: StructureElement): this;
    end(): void;
  }

  export default PDFDocument;
}
