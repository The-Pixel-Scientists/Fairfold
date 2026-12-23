// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading a SAML provider's metadata document, pasted or chosen by an
// administrator (ADR 0010, SSO), to fill in its settings. It is never
// fetched. A DTD is refused before parsing, and the sign-in address must be
// one the browser may be sent to. The document's own signature, if any, is
// not checked: the administrator vouches for the file, sees what it said
// in the form, and saves that. Nothing here is stored.

import type { XmlElement } from '@xmldom/xmldom';
import { messages } from '@pixel-scientists/domain/platform';

import {
  certificateFacts,
  isAllowedEndpoint,
  refused,
  type CertificateFacts,
} from '../endpoints.ts';
import { guardXml, XmlRefused } from './guard.ts';
import { attribute, childrenNamed, everyElement, isNamed, NS, parseXml, textOf } from './xml.ts';

const REDIRECT = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect';
const MAX_CERTIFICATES = 3;

export interface SamlMetadata {
  readonly entityId: string;
  readonly ssoUrl: string;
  readonly certificates: CertificateFacts[];
  readonly wantsSignedRequests: boolean;
}

const problem = (message: string, reason: string) =>
  refused([{ field: 'body.metadata', message }], reason);

/** The one identity provider in the document, in or out of a list of entities. */
function providerIn(root: XmlElement): { entity: XmlElement; role: XmlElement } {
  const entities = isNamed(root, NS.metadata, 'EntityDescriptor')
    ? [root]
    : isNamed(root, NS.metadata, 'EntitiesDescriptor')
      ? everyElement(root).filter((element) => isNamed(element, NS.metadata, 'EntityDescriptor'))
      : [];
  if (entities.length === 0) throw problem(messages.samlMetadata, 'saml_metadata');
  const found = entities.flatMap((entity) =>
    childrenNamed(entity, NS.metadata, 'IDPSSODescriptor')
      .filter((role) =>
        (attribute(role, 'protocolSupportEnumeration') ?? '').split(/\s+/).includes(NS.protocol),
      )
      .map((role) => ({ entity, role })),
  );
  const [only] = found;
  if (only === undefined || found.length > 1) {
    throw problem(
      only === undefined
        ? 'This document does not describe a SAML 2.0 identity provider. Ask the provider for its identity provider metadata.'
        : 'This document describes more than one identity provider. Ask for the metadata of yours alone.',
      'saml_metadata_provider',
    );
  }
  return only;
}

const pemOf = (text: string): string => {
  const lines = text.replace(/\s/g, '').match(/.{1,64}/g) ?? [];
  return ['-----BEGIN CERTIFICATE-----', ...lines, '-----END CERTIFICATE-----'].join('\n');
};

function certificatesIn(role: XmlElement): string[] {
  const keys = childrenNamed(role, NS.metadata, 'KeyDescriptor').filter(
    // A key with no named use signs too.
    (key) => (attribute(key, 'use') ?? 'signing') === 'signing',
  );
  const found = keys
    .flatMap(everyElement)
    .filter((element) => isNamed(element, NS.signature, 'X509Certificate'))
    .map((element) => pemOf(textOf(element) ?? ''));
  return [...new Set(found)];
}

export function readSamlMetadata(text: string): SamlMetadata {
  let root: XmlElement;
  try {
    root = parseXml(guardXml(Buffer.from(text.trim(), 'utf8')));
  } catch (error) {
    if (!(error instanceof XmlRefused)) throw error;
    throw error.reason === 'dtd'
      ? problem(
          'This document holds a DTD, which this service does not read. Ask the provider for metadata without one.',
          'saml_metadata_dtd',
        )
      : problem(messages.samlMetadata, 'saml_metadata');
  }
  const { entity, role } = providerIn(root);
  const entityId = attribute(entity, 'entityID');
  if (entityId === undefined) throw problem(messages.samlMetadata, 'saml_metadata');

  const address = childrenNamed(role, NS.metadata, 'SingleSignOnService').find(
    (service) => attribute(service, 'Binding') === REDIRECT,
  );
  const ssoUrl = address && attribute(address, 'Location');
  if (ssoUrl === undefined) {
    throw problem(
      'The provider gives no HTTP-Redirect sign-in address, which this service needs. Ask it to turn on the HTTP-Redirect binding.',
      'saml_metadata_binding',
    );
  }
  if (!isAllowedEndpoint(ssoUrl)) {
    throw problem(
      "The provider's sign-in address cannot be used. Ask for an HTTPS address with a domain name and no user name or password.",
      'sso_endpoint',
    );
  }

  const certificates = certificatesIn(role);
  if (certificates.length === 0 || certificates.length > MAX_CERTIFICATES) {
    throw problem(
      certificates.length === 0
        ? 'The provider gives no signing certificate. Ask it for one, then paste it below.'
        : `The provider lists more than ${String(MAX_CERTIFICATES)} signing certificates. Ask which it uses now, then paste those below.`,
      'sso_certificate',
    );
  }
  let facts: CertificateFacts[];
  try {
    facts = certificateFacts(certificates);
  } catch {
    throw problem(
      'A signing certificate in this document cannot be used. It must hold an RSA key of 2,048 bits or more.',
      'sso_certificate',
    );
  }
  return {
    entityId,
    ssoUrl,
    certificates: facts,
    wantsSignedRequests: ['true', '1'].includes(attribute(role, 'WantAuthnRequestsSigned') ?? ''),
  };
}
