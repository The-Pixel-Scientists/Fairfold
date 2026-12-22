// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Checking a SAML response (ADR 0010, SAML rules). In order:
//
// 1. guard.ts refuses a DTD before any parser sees the text, and xml.ts
//    parses it strictly.
// 2. The document's shape is checked: one response holding one assertion as
//    its own child, no encrypted part, no id used twice, and no signature
//    anywhere but on the response or the assertion. A wrapped assertion
//    needs a second assertion or a moved signature, so it stops here.
// 3. The assertion's signature must cover the assertion itself and nothing
//    else, with RSA and SHA-256 or stronger. It is checked with the
//    certificates the funder saved, never a key the document brings. A
//    signature on the response is not enough alone, but must be right.
// 4. The claims are read from the bytes the signature covered, parsed
//    again, and never from the document that arrived.
//
// A refusal carries only a reason code, never a value from the document.

import { X509Certificate } from 'node:crypto';

import { SignedXml } from 'xml-crypto';
import type { XmlElement } from '@xmldom/xmldom';

import { isSigningKey } from '../endpoints.ts';
import { decodeSamlResponse, XmlRefused } from './guard.ts';
import {
  attribute,
  childrenNamed,
  elementsIn,
  everyElement,
  isNamed,
  NS,
  parseXml,
  textOf,
} from './xml.ts';

/** Clock skew allowed between us and the provider, as for an OIDC token. */
export const SKEW_SECONDS = 60;
const MAX_SUBJECT_CHARS = 512;
const MAX_ID_CHARS = 256;

const SUCCESS = 'urn:oasis:names:tc:SAML:2.0:status:Success';
const BEARER = 'urn:oasis:names:tc:SAML:2.0:cm:bearer';
const TRANSIENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient';
/** A name of these formats may be the person's email address. */
const EMAIL_FORMATS: readonly (string | undefined)[] = [
  'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
  undefined,
];
/** What providers call the attribute holding an email address. */
const EMAIL_ATTRIBUTES = new Set([
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
  'urn:oid:0.9.2342.19200300.100.1.3',
  'urn:oid:1.2.840.113549.1.9.1',
  'email',
  'emailaddress',
  'mail',
  'user.email',
]);
const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,253}$/;

const EXCLUSIVE_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const TRANSFORMS = ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', EXCLUSIVE_C14N];
const SIGNATURES = [
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512',
  'http://www.w3.org/2007/05/xmldsig-more#sha256-rsa-MGF1',
];
const DIGESTS = [
  'http://www.w3.org/2001/04/xmlenc#sha256',
  'http://www.w3.org/2001/04/xmlenc#sha512',
];

export type SamlRejection =
  | 'dtd'
  | 'malformed'
  | 'encrypted'
  | 'status_refused'
  | 'assertion_count'
  | 'duplicate_id'
  | 'signature_misplaced'
  | 'unsigned'
  | 'algorithm_refused'
  | 'signature_invalid'
  | 'issuer_mismatch'
  | 'destination_mismatch'
  | 'in_response_to_mismatch'
  | 'audience_mismatch'
  | 'recipient_mismatch'
  | 'condition_unknown'
  | 'timestamps_missing'
  | 'not_yet_valid'
  | 'expired'
  | 'subject_missing'
  | 'subject_transient'
  | 'email_ambiguous'
  | 'auth_time_missing'
  | 'auth_time_stale';

export class SamlRefused extends Error {
  readonly reason: SamlRejection;

  constructor(reason: SamlRejection) {
    super(`The SAML response was refused: ${reason}.`);
    this.reason = reason;
  }
}

const refuse = (reason: SamlRejection): never => {
  throw new SamlRefused(reason);
};

export interface SamlExpectations {
  /** The provider's entity id, which must have issued the assertion. */
  readonly issuer: string;
  /** The provider's saved certificates, in PEM: the only keys that count. */
  readonly certificates: readonly string[];
  /** Our entity id at the provider. */
  readonly audience: string;
  readonly acsUrl: string;
  /** The id of the request this browser's flow sent. */
  readonly requestId: string;
  /** For a step-up: how long ago the person may have signed in there, in seconds. */
  readonly maxAuthAge?: number;
  readonly now: Date;
}

export interface SamlClaims {
  readonly assertionId: string;
  /** When the assertion stops counting, skew included; its id is kept until then. */
  readonly expiresAt: Date;
  /** The `NameID`: who the person is at the provider. */
  readonly subject: string;
  readonly email: string | undefined;
  /** How they signed in there, as the provider names it. */
  readonly authnContext: string | undefined;
}

const one = (found: readonly XmlElement[]): XmlElement | undefined =>
  found.length === 1 ? found[0] : undefined;

const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

/** A SAML time, which is always in UTC, or undefined for anything else. */
function timeIn(element: XmlElement, name: string): number | undefined {
  const value = attribute(element, name);
  if (value === undefined) return undefined;
  const time = DATE.test(value) ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? refuse('malformed') : time;
}

/** Whether a name is of the encrypted kind, whatever namespace it claims. */
const isEncrypted = (element: XmlElement): boolean =>
  /^Encrypted(?:Data|Key|Assertion|ID|Attribute)$/.test(element.localName);

interface Shape {
  readonly response: XmlElement;
  readonly assertion: XmlElement;
  readonly responseSignature: XmlElement | undefined;
  readonly assertionSignature: XmlElement;
}

function shapeOf(root: XmlElement): Shape {
  if (!isNamed(root, NS.protocol, 'Response') || attribute(root, 'Version') !== '2.0') {
    return refuse('malformed');
  }
  const all = everyElement(root);
  if (all.some(isEncrypted)) refuse('encrypted');

  const status = one(childrenNamed(root, NS.protocol, 'Status'));
  const code = status && one(childrenNamed(status, NS.protocol, 'StatusCode'));
  if (code === undefined || attribute(code, 'Value') !== SUCCESS) refuse('status_refused');

  // By local name, so an assertion under another namespace is counted too.
  const assertions = all.filter((element) => element.localName === 'Assertion');
  const assertion = one(assertions);
  if (assertion === undefined || one(childrenNamed(root, NS.assertion, 'Assertion')) !== assertion)
    return refuse('assertion_count');

  const ids = new Set<string>();
  for (const element of all) {
    for (let index = 0; index < element.attributes.length; index += 1) {
      const held = element.attributes.item(index);
      if (held?.localName.toLowerCase() !== 'id') continue;
      if (ids.has(held.value)) refuse('duplicate_id');
      ids.add(held.value);
    }
  }

  const signatures = all.filter((element) => element.localName === 'Signature');
  const onResponse = childrenNamed(root, NS.signature, 'Signature');
  const onAssertion = childrenNamed(assertion, NS.signature, 'Signature');
  if (
    onResponse.length > 1 ||
    onAssertion.length > 1 ||
    signatures.length !== onResponse.length + onAssertion.length
  ) {
    refuse('signature_misplaced');
  }
  const [assertionSignature] = onAssertion;
  if (assertionSignature === undefined) return refuse('unsigned');
  return { response: root, assertion, responseSignature: onResponse[0], assertionSignature };
}

const algorithmOf = (element: XmlElement | undefined): string | undefined =>
  element && attribute(element, 'Algorithm');

/** The signature must be plain: one reference, to `signed` itself, by algorithms we allow. */
function checkSignatureShape(signature: XmlElement, signed: XmlElement): void {
  const info = one(childrenNamed(signature, NS.signature, 'SignedInfo'));
  const reference = info && one(childrenNamed(info, NS.signature, 'Reference'));
  if (
    info === undefined ||
    reference === undefined ||
    childrenNamed(signature, NS.signature, 'SignatureValue').length !== 1 ||
    childrenNamed(signature, NS.signature, 'Object').length > 0
  ) {
    return refuse('signature_misplaced');
  }
  const id = attribute(signed, 'ID');
  if (id === undefined || !/^[\w.-]{1,256}$/.test(id)) return refuse('malformed');
  if (attribute(reference, 'URI') !== `#${id}`) refuse('signature_misplaced');

  const method = algorithmOf(one(childrenNamed(info, NS.signature, 'SignatureMethod')));
  const canonical = algorithmOf(one(childrenNamed(info, NS.signature, 'CanonicalizationMethod')));
  const digest = algorithmOf(one(childrenNamed(reference, NS.signature, 'DigestMethod')));
  const transforms = one(childrenNamed(reference, NS.signature, 'Transforms'));
  const steps = transforms === undefined ? [] : elementsIn(transforms).map(algorithmOf);
  if (
    !SIGNATURES.some((allowed) => allowed === method) ||
    !DIGESTS.some((allowed) => allowed === digest) ||
    canonical !== EXCLUSIVE_C14N ||
    steps.length !== TRANSFORMS.length ||
    steps.some((step, index) => step !== TRANSFORMS[index])
  ) {
    refuse('algorithm_refused');
  }
}

const only = (algorithms: Record<string, unknown>, allowed: readonly string[]) =>
  Object.fromEntries(Object.entries(algorithms).filter(([name]) => allowed.includes(name)));

/** The bytes `signature` covers, proven by one of the saved certificates. */
function verified(text: string, signature: XmlElement, certificates: readonly string[]): string {
  for (const pem of certificates) {
    try {
      const certificate = new X509Certificate(pem);
      if (!isSigningKey(certificate)) continue;
      const check = new SignedXml({
        publicCert: certificate.publicKey.export({ type: 'spki', format: 'pem' }),
        getCertFromKeyInfo: () => null,
      });
      check.SignatureAlgorithms = only(check.SignatureAlgorithms, SIGNATURES);
      check.HashAlgorithms = only(check.HashAlgorithms, DIGESTS);
      check.CanonicalizationAlgorithms = only(check.CanonicalizationAlgorithms, TRANSFORMS);
      check.loadSignature(signature);
      if (!check.checkSignature(text)) continue;
      const covered = check.getSignedReferences();
      if (covered.length === 1 && covered[0] !== undefined) return covered[0];
    } catch {
      // The library throws for a wrong signature as well as answering false: try the next key.
    }
  }
  return refuse('signature_invalid');
}

/** The signed element, read again from the bytes its signature covers. */
function signedCopy(
  text: string,
  signature: XmlElement,
  element: XmlElement,
  certificates: readonly string[],
): XmlElement {
  checkSignatureShape(signature, element);
  const copy = parseXml(verified(text, signature, certificates));
  const same =
    isNamed(copy, element.namespaceURI ?? '', element.localName) &&
    attribute(copy, 'ID') === attribute(element, 'ID');
  return same ? copy : refuse('signature_invalid');
}

/** The `Conditions`, all of which must be ones we understand. Answers when they end. */
function checkConditions(assertion: XmlElement, expected: SamlExpectations): number {
  const conditions = one(childrenNamed(assertion, NS.assertion, 'Conditions'));
  if (conditions === undefined) return refuse('timestamps_missing');
  const from = timeIn(conditions, 'NotBefore');
  const until = timeIn(conditions, 'NotOnOrAfter');
  if (from === undefined || until === undefined) return refuse('timestamps_missing');
  const now = expected.now.getTime();
  if (now < from - SKEW_SECONDS * 1000) refuse('not_yet_valid');
  if (now >= until + SKEW_SECONDS * 1000) refuse('expired');

  const known = ['AudienceRestriction', 'OneTimeUse', 'ProxyRestriction'];
  if (
    elementsIn(conditions).some(
      (condition) => !known.some((name) => isNamed(condition, NS.assertion, name)),
    )
  ) {
    refuse('condition_unknown');
  }
  const restrictions = childrenNamed(conditions, NS.assertion, 'AudienceRestriction');
  const named = restrictions.every((restriction) =>
    childrenNamed(restriction, NS.assertion, 'Audience').some(
      (audience) => textOf(audience) === expected.audience,
    ),
  );
  if (restrictions.length === 0 || !named) refuse('audience_mismatch');
  return until;
}

/** The bearer confirmation for this request at this address. Answers when it ends. */
function checkConfirmation(subject: XmlElement, expected: SamlExpectations): number {
  const confirmation = one(childrenNamed(subject, NS.assertion, 'SubjectConfirmation'));
  if (confirmation === undefined || attribute(confirmation, 'Method') !== BEARER) {
    return refuse('recipient_mismatch');
  }
  const data = one(childrenNamed(confirmation, NS.assertion, 'SubjectConfirmationData'));
  if (data === undefined || attribute(data, 'Recipient') !== expected.acsUrl) {
    return refuse('recipient_mismatch');
  }
  if (attribute(data, 'InResponseTo') !== expected.requestId) refuse('in_response_to_mismatch');
  const until = timeIn(data, 'NotOnOrAfter');
  if (until === undefined) return refuse('timestamps_missing');
  const from = timeIn(data, 'NotBefore');
  const now = expected.now.getTime();
  if (from !== undefined && now < from - SKEW_SECONDS * 1000) refuse('not_yet_valid');
  if (now >= until + SKEW_SECONDS * 1000) refuse('expired');
  return until;
}

function checkStatement(
  assertion: XmlElement,
  expected: SamlExpectations,
): Pick<SamlClaims, 'authnContext'> {
  const statement = one(childrenNamed(assertion, NS.assertion, 'AuthnStatement'));
  const instant = statement && timeIn(statement, 'AuthnInstant');
  if (statement === undefined || instant === undefined) return refuse('auth_time_missing');
  const now = expected.now.getTime();
  const age = (now - instant) / 1000;
  if (age < -SKEW_SECONDS) refuse('auth_time_stale');
  if (expected.maxAuthAge !== undefined && age > expected.maxAuthAge) refuse('auth_time_stale');
  const ends = timeIn(statement, 'SessionNotOnOrAfter');
  if (ends !== undefined && now >= ends + SKEW_SECONDS * 1000) refuse('expired');
  const context = one(childrenNamed(statement, NS.assertion, 'AuthnContext'));
  return {
    authnContext:
      context && textOf(one(childrenNamed(context, NS.assertion, 'AuthnContextClassRef'))),
  };
}

/** The person's address, from an attribute that holds one or else from the name itself. */
function emailOf(assertion: XmlElement, name: XmlElement, subject: string): string | undefined {
  const found = new Set<string>();
  for (const statement of childrenNamed(assertion, NS.assertion, 'AttributeStatement')) {
    for (const held of childrenNamed(statement, NS.assertion, 'Attribute')) {
      if (!EMAIL_ATTRIBUTES.has(attribute(held, 'Name')?.toLowerCase() ?? '')) continue;
      for (const value of childrenNamed(held, NS.assertion, 'AttributeValue')) {
        const text = textOf(value)?.toLowerCase();
        if (text !== undefined && EMAIL.test(text)) found.add(text);
      }
    }
  }
  if (found.size > 1) refuse('email_ambiguous');
  const [email] = found;
  if (email !== undefined) return email;
  return EMAIL_FORMATS.includes(attribute(name, 'Format')) && EMAIL.test(subject)
    ? subject.toLowerCase()
    : undefined;
}

/** Check the posted `SAMLResponse`, or throw SamlRefused. */
export function verifySamlResponse(posted: string, expected: SamlExpectations): SamlClaims {
  try {
    const text = decodeSamlResponse(posted).replace(/^\uFEFF/, '');
    const shape = shapeOf(parseXml(text));
    const { responseSignature } = shape;
    if (responseSignature !== undefined) {
      signedCopy(text, responseSignature, shape.response, expected.certificates);
    }
    const assertion = signedCopy(
      text,
      shape.assertionSignature,
      shape.assertion,
      expected.certificates,
    );

    if (attribute(shape.response, 'Destination') !== expected.acsUrl) {
      refuse('destination_mismatch');
    }
    if (attribute(shape.response, 'InResponseTo') !== expected.requestId) {
      refuse('in_response_to_mismatch');
    }
    const issuers = childrenNamed(shape.response, NS.assertion, 'Issuer');
    if (issuers.some((issuer) => textOf(issuer) !== expected.issuer)) refuse('issuer_mismatch');

    if (attribute(assertion, 'Version') !== '2.0') refuse('malformed');
    if (textOf(one(childrenNamed(assertion, NS.assertion, 'Issuer'))) !== expected.issuer) {
      refuse('issuer_mismatch');
    }
    const assertionId = attribute(assertion, 'ID') ?? '';
    if (assertionId === '' || assertionId.length > MAX_ID_CHARS) refuse('malformed');

    const conditionsEnd = checkConditions(assertion, expected);
    const subject = one(childrenNamed(assertion, NS.assertion, 'Subject'));
    const name = subject && one(childrenNamed(subject, NS.assertion, 'NameID'));
    const value = textOf(name);
    if (subject === undefined || name === undefined || value === undefined) {
      return refuse('subject_missing');
    }
    if (value.length > MAX_SUBJECT_CHARS || /\p{Cc}/u.test(value)) refuse('subject_missing');
    // A name made afresh for each sign-in can never be linked to a person.
    if (attribute(name, 'Format') === TRANSIENT) refuse('subject_transient');
    const confirmationEnd = checkConfirmation(subject, expected);

    return {
      assertionId,
      expiresAt: new Date(Math.min(conditionsEnd, confirmationEnd) + SKEW_SECONDS * 1000),
      subject: value,
      email: emailOf(assertion, name, value),
      ...checkStatement(assertion, expected),
    };
  } catch (error) {
    if (error instanceof XmlRefused) throw new SamlRefused(error.reason);
    throw error;
  }
}
