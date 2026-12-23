// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { signingKey } from '../../../../test/saml-provider.ts';
import { ApiError } from '../../../problems.ts';
import { readSamlMetadata } from './metadata.ts';

const key = signingKey();
const next = signingKey();
const bare = (pem: string) => pem.replace(/-----[A-Z ]+-----|\s/g, '');

const keyDescriptor = (pem: string, use = ' use="signing"') =>
  `<md:KeyDescriptor${use}><ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:X509Data>` +
  `<ds:X509Certificate>\n${bare(pem)}\n</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>`;
const service = (binding: string, location: string) =>
  `<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:${binding}" Location="${location}"/>`;

interface Parts {
  readonly keys?: string;
  readonly services?: string;
  readonly attributes?: string;
  readonly entityId?: string;
}
const entity = ({
  keys,
  services,
  attributes = '',
  entityId = 'https://idp.example/saml',
}: Parts = {}) =>
  `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entityId}">` +
  `<md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"${attributes}>` +
  (keys ?? keyDescriptor(key.certificate)) +
  (services ??
    service('HTTP-POST', 'https://idp.example/post') +
      service('HTTP-Redirect', 'https://idp.example/sso')) +
  '</md:IDPSSODescriptor></md:EntityDescriptor>';

function refusal(text: string): string {
  try {
    readSamlMetadata(text);
  } catch (error) {
    if (error instanceof ApiError) return JSON.stringify(error);
    throw error;
  }
  throw new Error('not refused');
}
const reason = (text: string): unknown => {
  try {
    readSamlMetadata(text);
  } catch (error) {
    if (error instanceof ApiError) return error.reason;
    throw error;
  }
  throw new Error('not refused');
};

describe('readSamlMetadata', () => {
  it('answers the settings a provider needs, with its certificates in PEM form', () => {
    const read = readSamlMetadata(`\n<?xml version="1.0" encoding="UTF-8"?>${entity()}\n`);
    expect(read).toMatchObject({
      entityId: 'https://idp.example/saml',
      ssoUrl: 'https://idp.example/sso',
      wantsSignedRequests: false,
    });
    expect(read.certificates.map(({ pem }) => pem)).toEqual([key.certificate]);
  });

  it('takes both certificates while a provider changes over, once each, and no encryption key', () => {
    const keys = [
      keyDescriptor(key.certificate),
      keyDescriptor(next.certificate, ''),
      keyDescriptor(key.certificate),
      keyDescriptor(signingKey().certificate, ' use="encryption"'),
    ].join('');
    const read = readSamlMetadata(entity({ keys, attributes: ' WantAuthnRequestsSigned="true"' }));
    expect(read.certificates.map(({ pem }) => pem)).toEqual([key.certificate, next.certificate]);
    expect(read.wantsSignedRequests).toBe(true);
  });

  it('finds the one provider in a list, and refuses to choose between two', () => {
    const list = (...entities: string[]) =>
      `<md:EntitiesDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata">${entities.join('')}</md:EntitiesDescriptor>`;
    const serviceProvider =
      '<md:EntityDescriptor entityID="https://sp.example"><md:SPSSODescriptor/></md:EntityDescriptor>';
    expect(readSamlMetadata(list(serviceProvider, entity())).entityId).toBe(
      'https://idp.example/saml',
    );
    expect(reason(list(entity(), entity({ entityId: 'https://two.example' })))).toBe(
      'saml_metadata_provider',
    );
    expect(reason(list(serviceProvider))).toBe('saml_metadata_provider');
  });

  it('refuses a DTD, and anything that is not metadata', () => {
    expect(reason(`<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]>${entity()}`)).toBe(
      'saml_metadata_dtd',
    );
    for (const text of ['hello', '<a/>', '{"issuer":"https://idp.example"}', '   ']) {
      expect(reason(text)).toBe('saml_metadata');
    }
  });

  it('refuses an address that is private, plain HTTP or carries a password', () => {
    for (const location of [
      'https://169.254.169.254/sso',
      'https://127.0.0.1/sso',
      'https://[::1]/sso',
      'http://idp.example/sso',
      'https://ada:secret@idp.example/sso',
    ]) {
      const text = entity({ services: service('HTTP-Redirect', location) });
      expect(reason(text)).toBe('sso_endpoint');
      expect(refusal(text)).not.toContain('secret');
    }
    expect(reason(entity({ services: service('HTTP-POST', 'https://idp.example/post') }))).toBe(
      'saml_metadata_binding',
    );
  });

  it('refuses no certificate, too many, or one with a short key', () => {
    expect(reason(entity({ keys: '' }))).toBe('sso_certificate');
    const four = Array.from({ length: 4 }, () => keyDescriptor(signingKey().certificate)).join('');
    expect(reason(entity({ keys: four }))).toBe('sso_certificate');
    expect(reason(entity({ keys: keyDescriptor(signingKey(1024).certificate) }))).toBe(
      'sso_certificate',
    );
    expect(reason(entity({ keys: keyDescriptor('bm90IGEgY2VydGlmaWNhdGU=') }))).toBe(
      'sso_certificate',
    );
  });
});
