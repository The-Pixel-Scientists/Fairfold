// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The part of xml-crypto that SAML uses, for the reason xmldom.d.ts gives.

import type { XmlElement } from './xmldom.d.ts';

export class SignedXml {
  constructor(options: {
    readonly publicCert?: string;
    readonly privateKey?: string;
    readonly signatureAlgorithm?: string;
    readonly canonicalizationAlgorithm?: string;
    readonly getCertFromKeyInfo?: () => string | null;
  });
  SignatureAlgorithms: Record<string, unknown>;
  HashAlgorithms: Record<string, unknown>;
  CanonicalizationAlgorithms: Record<string, unknown>;
  loadSignature(signature: XmlElement): void;
  checkSignature(xml: string): boolean;
  getSignedReferences(): string[];
  /** The tests' stand-in provider signs with these. */
  addReference(reference: {
    readonly xpath: string;
    readonly transforms: readonly string[];
    readonly digestAlgorithm: string;
  }): void;
  computeSignature(
    xml: string,
    options?: {
      location?: { reference: string; action: 'append' | 'prepend' | 'before' | 'after' };
    },
  ): void;
  getSignedXml(): string;
}
