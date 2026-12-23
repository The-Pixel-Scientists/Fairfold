// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every refusal ADR 0010 asks of a SAML response, and the ways round a
// signature check that other products have fallen for.

import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  EMAIL_FORMAT,
  ENVELOPED,
  EXCLUSIVE_C14N,
  MFA_CONTEXT,
  posted,
  responseXml,
  signed,
  signingKey,
  type ResponseParts,
  type SignOptions,
} from '../../../../test/saml-provider.ts';
import { SamlRefused, verifySamlResponse, type SamlExpectations } from './response.ts';

const ISSUER = 'https://idp.example/saml';
const AUDIENCE = 'https://console.example.org/api/auth/tenants/northfield/sso/saml/1';
const ACS = `${AUDIENCE}/acs`;
const REQUEST = `_${'ab'.repeat(32)}`;
const NOW = new Date('2026-12-22T10:00:00Z');

const provider = signingKey();
const stranger = signingKey();

const parts: ResponseParts = {
  issuer: ISSUER,
  audience: AUDIENCE,
  acsUrl: ACS,
  requestId: REQUEST,
  subject: 'subject-ada',
  email: 'Ada@Funder.example',
  now: NOW,
};
const expected: SamlExpectations = {
  issuer: ISSUER,
  certificates: [provider.certificate],
  audience: AUDIENCE,
  acsUrl: ACS,
  requestId: REQUEST,
  now: NOW,
};

const response = (
  more: Partial<ResponseParts> = {},
  change: (xml: string) => string = (xml) => xml,
  options: SignOptions = {},
) => signed(change(responseXml({ ...parts, ...more })), 'Assertion', provider, options);

const check = (xml: string, more: Partial<SamlExpectations> = {}) =>
  verifySamlResponse(posted(xml), { ...expected, ...more });

function refusal(xml: string, more: Partial<SamlExpectations> = {}): string {
  try {
    check(xml, more);
  } catch (error) {
    if (error instanceof SamlRefused) return error.reason;
    throw error;
  }
  throw new Error('not refused');
}

/** The value in place of the first match, which must be there. */
function swap(xml: string, from: string | RegExp, to: string): string {
  const swapped = xml.replace(from, () => to);
  if (swapped === xml) throw new Error('nothing to change');
  return swapped;
}
const assertionIn = (xml: string) =>
  /<saml:Assertion[\s\S]*<\/saml:Assertion>/.exec(xml)?.[0] ?? '';

describe('a good response', () => {
  it('answers who signed in, from the signed assertion', () => {
    expect(check(response())).toEqual({
      assertionId: expect.stringMatching(/^_a/) as string,
      // Five minutes, and the 60 seconds clocks may differ by.
      expiresAt: new Date('2026-12-22T10:06:00Z'),
      subject: 'subject-ada',
      email: 'ada@funder.example',
      authnContext: 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport',
    });
    expect(check(response({ context: MFA_CONTEXT })).authnContext).toBe(MFA_CONTEXT);
  });

  it('takes a response that is signed as well as its assertion', () => {
    expect(check(signed(response(), 'Response', provider)).subject).toBe('subject-ada');
  });

  it('takes stronger signatures, and any of the saved certificates', () => {
    for (const signature of [
      'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512',
      'http://www.w3.org/2007/05/xmldsig-more#sha256-rsa-MGF1',
    ]) {
      expect(check(response({}, undefined, { signature })).subject).toBe('subject-ada');
    }
    expect(
      check(response({}, undefined, { digest: 'http://www.w3.org/2001/04/xmlenc#sha512' })).subject,
    ).toBe('subject-ada');
    const certificates = [stranger.certificate, provider.certificate];
    expect(check(response(), { certificates }).subject).toBe('subject-ada');
  });

  it('reads the address from the name when no attribute holds one', () => {
    const named = { subject: 'Grace@Funder.example', nameFormat: EMAIL_FORMAT };
    const xml = response(named, (text) =>
      swap(text, /<saml:AttributeStatement>.*<\/saml:AttributeStatement>/, ''),
    );
    expect(check(xml)).toMatchObject({
      subject: 'Grace@Funder.example',
      email: 'grace@funder.example',
    });
    // A name that is not an address is not taken for one.
    const none = response({}, (text) =>
      swap(text, /<saml:AttributeStatement>.*<\/saml:AttributeStatement>/, ''),
    );
    expect(check(none).email).toBeUndefined();
  });
});

describe('the signature', () => {
  it('refuses an unsigned assertion, even inside a signed response', () => {
    const plain = responseXml(parts);
    expect(refusal(plain)).toBe('unsigned');
    expect(refusal(signed(plain, 'Response', provider))).toBe('unsigned');
  });

  it('refuses a key that is not saved, whatever KeyInfo says', () => {
    const forged = signed(responseXml(parts), 'Assertion', stranger, {
      keyInfo: stranger.certificate,
    });
    expect(forged).toContain('X509Certificate');
    expect(refusal(forged)).toBe('signature_invalid');
    expect(refusal(signed(response(), 'Response', stranger))).toBe('signature_invalid');
  });

  it('refuses SHA-1 signatures and digests, and HMAC keyed with the public certificate', () => {
    expect(
      refusal(response({}, undefined, { signature: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1' })),
    ).toBe('algorithm_refused');
    expect(
      refusal(response({}, undefined, { digest: 'http://www.w3.org/2000/09/xmldsig#sha1' })),
    ).toBe('algorithm_refused');
    const hmac = swap(
      response(),
      'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
      'http://www.w3.org/2000/09/xmldsig#hmac-sha1',
    );
    expect(refusal(hmac)).toBe('algorithm_refused');
  });

  it('refuses any transform but the two SAML allows', () => {
    const withComments = `${EXCLUSIVE_C14N}WithComments`;
    expect(refusal(response({}, undefined, { transforms: [ENVELOPED, withComments] }))).toBe(
      'algorithm_refused',
    );
    expect(refusal(response({}, undefined, { transforms: [ENVELOPED] }))).toBe('algorithm_refused');
    expect(refusal(response({}, undefined, { canonical: withComments }))).toBe('algorithm_refused');
    const xslt = swap(response(), ENVELOPED, 'http://www.w3.org/TR/1999/REC-xslt-19991116');
    expect(refusal(xslt)).toBe('algorithm_refused');
  });

  it('refuses a short key and one that is not RSA, saved or not', () => {
    const short = signingKey(1024);
    expect(
      refusal(signed(responseXml(parts), 'Assertion', short), {
        certificates: [short.certificate],
      }),
    ).toBe('signature_invalid');
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const notACertificate = publicKey.export({ type: 'spki', format: 'pem' });
    expect(refusal(response(), { certificates: [notACertificate] })).toBe('signature_invalid');
  });

  it('refuses anything changed after signing', () => {
    expect(refusal(swap(response(), 'subject-ada', 'subject-eve'))).toBe('signature_invalid');
    expect(refusal(swap(response(), 'Ada@Funder', 'Eve@Funder'))).toBe('signature_invalid');
  });
});

describe('ways round a signature', () => {
  const evil = () =>
    assertionIn(responseXml({ ...parts, subject: 'subject-eve', assertionId: '_evil' }));

  it('refuses a second assertion, wherever the signed one is moved to', () => {
    const good = response();
    const wrapped = [
      // Before and after the signed one.
      swap(good, '<saml:Assertion ', `${evil()}<saml:Assertion `),
      swap(good, '</samlp:Response>', `${evil()}</samlp:Response>`),
      // The signed one kept out of the way, in an extension or inside the new one.
      swap(
        swap(good, assertionIn(good), evil()),
        '<samlp:Status>',
        `<samlp:Extensions>${assertionIn(good)}</samlp:Extensions><samlp:Status>`,
      ),
      swap(
        good,
        assertionIn(good),
        swap(evil(), '</saml:Assertion>', `${assertionIn(good)}</saml:Assertion>`),
      ),
      swap(
        good,
        assertionIn(good),
        swap(
          evil(),
          '<saml:Subject>',
          `<saml:Advice>${assertionIn(good)}</saml:Advice><saml:Subject>`,
        ),
      ),
    ];
    for (const xml of wrapped) expect(refusal(xml)).toBe('assertion_count');
  });

  it('refuses the signed assertion hidden in the signature itself', () => {
    const good = response();
    const signature = /<Signature[\s\S]*<\/Signature>/.exec(good)?.[0] ?? '';
    const held = swap(assertionIn(good), signature, '');
    const xml = swap(
      good,
      assertionIn(good),
      swap(
        evil(),
        '<saml:Subject>',
        `${swap(signature, '</Signature>', `<Object>${held}</Object></Signature>`)}<saml:Subject>`,
      ),
    );
    expect(refusal(xml)).toBe('assertion_count');
  });

  it('refuses an assertion under another namespace beside the signed one', () => {
    const other = evil().replaceAll('urn:oasis:names:tc:SAML:2.0:assertion', 'urn:example:other');
    expect(refusal(swap(response(), '<saml:Assertion ', `${other}<saml:Assertion `))).toBe(
      'assertion_count',
    );
  });

  it('refuses a signature that covers something else, or an id used twice', () => {
    const good = response();
    const signature = /<Signature[\s\S]*<\/Signature>/.exec(good)?.[0] ?? '';
    const moved = swap(swap(good, signature, ''), '<samlp:Status>', `${signature}<samlp:Status>`);
    expect(refusal(moved)).toBe('unsigned');
    const borrowed = swap(
      swap(good, assertionIn(good), evil()),
      '<saml:Subject>',
      `${signature}<saml:Subject>`,
    );
    expect(refusal(borrowed)).toBe('signature_misplaced');
    const id = /<saml:Assertion [^>]*ID="([^"]+)"/.exec(good)?.[1] ?? '';
    for (const name of ['ID', 'Id', 'id', 'xml:id']) {
      expect(refusal(swap(good, '<samlp:Status>', `<samlp:Status ${name}="${id}">`))).toBe(
        'duplicate_id',
      );
    }
  });

  it('refuses a second SignedInfo or a second reference', () => {
    const good = response();
    const info = /<SignedInfo>[\s\S]*<\/SignedInfo>/.exec(good)?.[0] ?? '';
    expect(refusal(swap(good, info, `${info}${info}`))).toBe('signature_misplaced');
    const reference = /<Reference [\s\S]*<\/Reference>/.exec(good)?.[0] ?? '';
    expect(refusal(swap(good, reference, `${reference}${reference}`))).toBe('signature_misplaced');
  });

  it('refuses a comment in a name or a digest, which can split either', () => {
    const named = response({
      subject: 'ada@funder.example.evil.example',
      nameFormat: EMAIL_FORMAT,
    });
    expect(refusal(swap(named, 'ada@funder.example.evil', 'ada@funder.example<!---->.evil'))).toBe(
      'malformed',
    );
    expect(refusal(swap(response(), '<DigestValue>', '<DigestValue><!--x-->'))).toBe('malformed');
    expect(refusal(swap(response(), '<samlp:Status>', '<?x y?><samlp:Status>'))).toBe('malformed');
  });

  it('reads markup written as text in a value as that text, never as elements', () => {
    const claims = check(response({ subject: 'eve&lt;/saml:NameID&gt;&lt;saml:NameID&gt;ada' }));
    expect(claims.subject).toBe('eve</saml:NameID><saml:NameID>ada');
    expect(
      check(response({ email: 'eve@funder.example&quot;&gt;ada@funder.example' })).email,
    ).toBeUndefined();
  });
});

describe('what the document may be', () => {
  it('refuses a DTD, an encrypted part, and anything but one whole response', () => {
    expect(refusal(`<!DOCTYPE r [<!ENTITY e "x">]>${response()}`)).toBe('dtd');
    const encrypted =
      '<saml:EncryptedAssertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"><xenc:EncryptedData xmlns:xenc="http://www.w3.org/2001/04/xmlenc#"/></saml:EncryptedAssertion>';
    const good = response();
    expect(refusal(swap(good, assertionIn(good), encrypted))).toBe('encrypted');
    expect(
      refusal(
        response({}, (xml) =>
          swap(xml, /<saml:NameID[\s\S]*<\/saml:NameID>/, '<saml:EncryptedID/>'),
        ),
      ),
    ).toBe('encrypted');
    expect(refusal('<samlp:Response')).toBe('malformed');
    expect(refusal(`${good}<x/>`)).toBe('malformed');
    expect(refusal(assertionIn(good))).toBe('malformed');
    expect(refusal(swap(good, 'Version="2.0"', 'Version="1.1"'))).toBe('malformed');
    expect(refusal(`${'<a>'.repeat(5000)}${'</a>'.repeat(5000)}`)).toBe('malformed');
  });

  it('refuses a response that says the sign-in failed', () => {
    const failed = swap(response(), 'status:Success', 'status:Responder');
    expect(refusal(failed)).toBe('status_refused');
  });
});

describe('who and what it is for', () => {
  it('refuses another issuer, audience, address or request', () => {
    expect(refusal(response({ issuer: 'https://other.example/saml' }))).toBe('issuer_mismatch');
    expect(refusal(response({ audience: 'https://other.example' }))).toBe('audience_mismatch');
    const noAudience = response({}, (xml) =>
      swap(xml, /<saml:AudienceRestriction>.*<\/saml:AudienceRestriction>/, ''),
    );
    expect(refusal(noAudience)).toBe('audience_mismatch');
    expect(refusal(response({ requestId: `_${'cd'.repeat(32)}` }))).toBe('in_response_to_mismatch');

    const elsewhere = 'https://console.example.org/api/auth/tenants/other/sso/saml/1/acs';
    expect(refusal(response({ acsUrl: elsewhere }))).toBe('destination_mismatch');
    const recipient = response({}, (xml) =>
      swap(xml, `Recipient="${ACS}"`, `Recipient="${elsewhere}"`),
    );
    expect(refusal(recipient)).toBe('recipient_mismatch');
  });

  it('refuses a response nobody asked for', () => {
    expect(refusal(response({ requestId: undefined }))).toBe('in_response_to_mismatch');
    // One whose envelope claims our request while the signed part does not.
    const claimed = swap(
      response({ requestId: undefined }),
      `Destination="${ACS}"`,
      `Destination="${ACS}" InResponseTo="${REQUEST}"`,
    );
    expect(refusal(claimed)).toBe('in_response_to_mismatch');
  });

  it('refuses one too old, too new, or with no times, allowing 60 seconds', () => {
    const at = (seconds: number) => ({ now: new Date(NOW.getTime() + seconds * 1000) });
    expect(check(response(), at(359)).subject).toBe('subject-ada');
    expect(refusal(response(), at(360))).toBe('expired');
    expect(refusal(response(), at(-91))).toBe('not_yet_valid');
    for (const [pattern, reason] of [
      [/ NotBefore="[^"]*"/, 'timestamps_missing'],
      [/(?<=<saml:Conditions [^>]*) NotOnOrAfter="[^"]*"/, 'timestamps_missing'],
      [/(?<=<saml:SubjectConfirmationData[^>]*) NotOnOrAfter="[^"]*"/, 'timestamps_missing'],
      [/<saml:Conditions .*<\/saml:Conditions>/, 'timestamps_missing'],
      [/ AuthnInstant="[^"]*"/, 'auth_time_missing'],
    ] as const) {
      expect(refusal(response({}, (xml) => swap(xml, pattern, '')))).toBe(reason);
    }
    const local = response({}, (xml) =>
      swap(xml, /AuthnInstant="[^"]*"/, 'AuthnInstant="2026-12-22T10:00:00"'),
    );
    expect(refusal(local)).toBe('malformed');
  });

  it('refuses a condition it does not know', () => {
    const more = response({}, (xml) =>
      swap(xml, '</saml:Conditions>', '<x:Only xmlns:x="urn:example"/></saml:Conditions>'),
    );
    expect(refusal(more)).toBe('condition_unknown');
    const once = response({}, (xml) =>
      swap(xml, '</saml:Conditions>', '<saml:OneTimeUse/></saml:Conditions>'),
    );
    expect(check(once).subject).toBe('subject-ada');
  });

  it('refuses a name that changes each time, no name, or two addresses', () => {
    expect(
      refusal(response({ nameFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient' })),
    ).toBe('subject_transient');
    expect(refusal(response({ subject: '' }))).toBe('subject_missing');
    const two = response({}, (xml) =>
      swap(
        xml,
        '</saml:AttributeValue>',
        '</saml:AttributeValue><saml:AttributeValue>eve@funder.example</saml:AttributeValue>',
      ),
    );
    expect(refusal(two)).toBe('email_ambiguous');
  });

  it('refuses a step-up the provider did not ask for again', () => {
    expect(check(response({ signedInAgo: 299 }), { maxAuthAge: 300 }).subject).toBe('subject-ada');
    expect(refusal(response({ signedInAgo: 301 }), { maxAuthAge: 300 })).toBe('auth_time_stale');
    expect(refusal(response({ signedInAgo: -61 }))).toBe('auth_time_stale');
    // An ordinary sign-in may rest on one from this morning.
    expect(check(response({ signedInAgo: 7200 })).subject).toBe('subject-ada');
  });
});
