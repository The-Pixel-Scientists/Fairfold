// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading guarded XML (ADR 0010, SAML rules). guard.ts has already refused a
// DTD and any encoding trick; this parses the text strictly, so a warning is
// a refusal too, and refuses comments and processing instructions, which no
// provider needs and which have split names and digests in other libraries.
// Elements are found by namespace and name, never by prefix.

import { DOMParser, type XmlDocument, type XmlElement, type XmlNode } from '@xmldom/xmldom';

import { XmlRefused } from './guard.ts';

export const NS = {
  protocol: 'urn:oasis:names:tc:SAML:2.0:protocol',
  assertion: 'urn:oasis:names:tc:SAML:2.0:assertion',
  metadata: 'urn:oasis:names:tc:SAML:2.0:metadata',
  signature: 'http://www.w3.org/2000/09/xmldsig#',
} as const;

const ELEMENT = 1;
const TEXT = 3;
const CDATA = 4;
const PROCESSING_INSTRUCTION = 7;

/** An assertion nests a few levels; a parser's own stack is not where to find out. */
const MAX_DEPTH = 40;

const refuse = (): never => {
  throw new XmlRefused('malformed');
};

export function elementsIn(node: XmlNode): XmlElement[] {
  const found: XmlElement[] = [];
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (child.nodeType === ELEMENT) found.push(child as XmlElement);
  }
  return found;
}

/** `root` and every element under it, in document order. */
export function everyElement(root: XmlElement): XmlElement[] {
  const found: XmlElement[] = [];
  const visit = (element: XmlElement, depth: number): void => {
    if (depth > MAX_DEPTH) refuse();
    found.push(element);
    for (const child of elementsIn(element)) visit(child, depth + 1);
  };
  visit(root, 1);
  return found;
}

export const isNamed = (element: XmlElement, namespace: string, name: string): boolean =>
  element.namespaceURI === namespace && element.localName === name;

export const childrenNamed = (element: XmlElement, namespace: string, name: string): XmlElement[] =>
  elementsIn(element).filter((child) => isNamed(child, namespace, name));

/** An attribute with no namespace, or undefined when it is missing or empty. */
export function attribute(element: XmlElement, name: string): string | undefined {
  const value = element.hasAttribute(name) ? element.getAttribute(name) : null;
  return value === null || value === '' ? undefined : value;
}

/** The text of an element that holds text alone, trimmed; undefined for any other. */
export function textOf(element: XmlElement | undefined): string | undefined {
  if (element === undefined || elementsIn(element).length > 0) return undefined;
  const text = element.textContent?.trim() ?? '';
  return text === '' ? undefined : text;
}

function checkNodes(node: XmlNode, depth: number): void {
  if (depth > MAX_DEPTH) refuse();
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (child.nodeType === ELEMENT) checkNodes(child, depth + 1);
    else if (child.nodeType !== TEXT && child.nodeType !== CDATA) refuse();
  }
}

/** The root element of `text`, which guardXml returned. */
export function parseXml(text: string): XmlElement {
  let document: XmlDocument;
  try {
    document = new DOMParser({
      errorHandler: { warning: refuse, error: refuse, fatalError: refuse },
    }).parseFromString(text.replace(/^\uFEFF/, ''), 'text/xml');
  } catch {
    return refuse();
  }
  const root = document.documentElement;
  if (root === null) return refuse();
  for (let node = document.firstChild; node !== null; node = node.nextSibling) {
    const allowed =
      node === root ||
      (node.nodeType === PROCESSING_INSTRUCTION && node.nodeName === 'xml') ||
      (node.nodeType === TEXT && (node.nodeValue ?? '').trim() === '');
    if (!allowed) refuse();
  }
  checkNodes(root, 1);
  return root;
}
