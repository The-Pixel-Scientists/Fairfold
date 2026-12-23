// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A stand-in SAML identity provider for the tests: it signs responses the way
// real ones do, and lets a test change any part of one, before or after it
// is signed. Its keys are made for the run by the `openssl` command line
// tool, so no private key is kept in the repository.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SignedXml } from 'xml-crypto';

export interface SigningKey {
  readonly key: string;
  readonly certificate: string;
}

/** A new key and its self-signed certificate; `bits` is for a test of a short one. */
export function signingKey(bits = 2048): SigningKey {
  const directory = mkdtempSync(join(tmpdir(), 'tps-saml-'));
  const [key, certificate] = [join(directory, 'key.pem'), join(directory, 'certificate.pem')];
  try {
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', `rsa:${String(bits)}`, '-nodes', '-sha256', '-days', '30'],
        ...['-subj', '/CN=idp.example', '-keyout', key, '-out', certificate],
      ],
      { stdio: 'ignore' },
    );
    // On Windows, openssl ends its lines with a carriage return as well.
    const pem = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim();
    return { key: pem(key), certificate: pem(certificate) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
export const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
export const EXCLUSIVE_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';
export const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
export const EMAIL_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
export const MFA_CONTEXT = 'http://schemas.microsoft.com/claims/multipleauthn';
const PASSWORD_CONTEXT = 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport';

export interface SignOptions {
  readonly signature?: string;
  readonly digest?: string;
  readonly canonical?: string;
  readonly transforms?: readonly string[];
  /** Put this certificate in the signature's `KeyInfo`. */
  readonly keyInfo?: string;
}

/** `xml` with the element named `name` signed by `key`, the signature after its `Issuer`. */
export function signed(
  xml: string,
  name: 'Assertion' | 'Response',
  { key }: SigningKey,
  options: SignOptions = {},
): string {
  const signer = new SignedXml({
    privateKey: key,
    signatureAlgorithm: options.signature ?? RSA_SHA256,
    canonicalizationAlgorithm: options.canonical ?? EXCLUSIVE_C14N,
    ...(options.keyInfo === undefined ? {} : { publicCert: options.keyInfo }),
  });
  const xpath = `//*[local-name(.)='${name}']`;
  signer.addReference({
    xpath,
    transforms: options.transforms ?? [ENVELOPED, EXCLUSIVE_C14N],
    digestAlgorithm: options.digest ?? SHA256,
  });
  signer.computeSignature(xml, {
    location: { reference: `${xpath}/*[local-name(.)='Issuer']`, action: 'after' },
  });
  return signer.getSignedXml();
}

export interface ResponseParts {
  readonly issuer: string;
  readonly audience: string;
  readonly acsUrl: string;
  /** Left out for a response no request asked for. */
  readonly requestId: string | undefined;
  readonly subject: string;
  readonly nameFormat?: string;
  readonly email?: string;
  readonly context?: string;
  readonly now?: Date;
  /** Seconds before now that the person signed in at the provider. */
  readonly signedInAgo?: number;
  readonly assertionId?: string;
}

const at = (from: Date, seconds: number) => new Date(from.getTime() + seconds * 1000).toISOString();

/** A response as a provider would write it, not yet signed. */
export function responseXml(parts: ResponseParts): string {
  const now = parts.now ?? new Date();
  const id = parts.assertionId ?? `_a${randomBytes(16).toString('hex')}`;
  const inResponseTo = parts.requestId === undefined ? '' : ` InResponseTo="${parts.requestId}"`;
  return (
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_r${randomBytes(16).toString('hex')}"` +
    ` Version="2.0" IssueInstant="${at(now, 0)}" Destination="${parts.acsUrl}"${inResponseTo}>` +
    `<saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">${parts.issuer}</saml:Issuer>` +
    '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>' +
    `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id}" Version="2.0" IssueInstant="${at(now, 0)}">` +
    `<saml:Issuer>${parts.issuer}</saml:Issuer>` +
    `<saml:Subject><saml:NameID Format="${parts.nameFormat ?? 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent'}">${parts.subject}</saml:NameID>` +
    '<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">' +
    `<saml:SubjectConfirmationData${inResponseTo} NotOnOrAfter="${at(now, 300)}" Recipient="${parts.acsUrl}"/>` +
    '</saml:SubjectConfirmation></saml:Subject>' +
    `<saml:Conditions NotBefore="${at(now, -30)}" NotOnOrAfter="${at(now, 300)}">` +
    `<saml:AudienceRestriction><saml:Audience>${parts.audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
    `<saml:AuthnStatement AuthnInstant="${at(now, -(parts.signedInAgo ?? 5))}"><saml:AuthnContext>` +
    `<saml:AuthnContextClassRef>${parts.context ?? PASSWORD_CONTEXT}</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>` +
    (parts.email === undefined
      ? ''
      : '<saml:AttributeStatement><saml:Attribute Name="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress">' +
        `<saml:AttributeValue>${parts.email}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>`) +
    '</saml:Assertion></samlp:Response>'
  );
}

/** What the browser posts as `SAMLResponse`. */
export const posted = (xml: string): string => Buffer.from(xml, 'utf8').toString('base64');
