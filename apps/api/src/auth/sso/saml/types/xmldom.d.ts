// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The part of @xmldom/xmldom that SAML uses. The package's own types load
// TypeScript's browser library, which would change what `fetch` and
// `ReadableStream` mean across the whole API, so tsconfig.json's `paths`
// reads these instead.

export interface XmlNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly textContent: string | null;
  readonly firstChild: XmlNode | null;
  readonly nextSibling: XmlNode | null;
}

export interface XmlElement extends XmlNode {
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly attributes: {
    readonly length: number;
    item(index: number): { readonly localName: string; readonly value: string } | null;
  };
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
}

export interface XmlDocument extends XmlNode {
  readonly documentElement: XmlElement | null;
}

export class DOMParser {
  constructor(options: {
    errorHandler: Record<'warning' | 'error' | 'fatalError', (message: string) => void>;
  });
  parseFromString(text: string, type: 'text/xml'): XmlDocument;
}
