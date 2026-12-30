// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a SAML provider needs that an OIDC one does not. The provider's own
// metadata document fills in its entity ID, address and certificates, which
// can also be typed; what is in the fields is what is saved. A provider that
// refuses unsigned requests also needs a key and certificate of ours. The
// key lives in the form while it is open and nowhere else.

import type { CallResult } from '@pixel-scientists/domain/api';
import type { readSamlMetadata } from '@pixel-scientists/domain/auth';
import { formatDay } from '@pixel-scientists/domain/platform';
import { Button, FormField, Input, RadioGroup, Textarea, asProblem } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Provider } from './change.ts';
import { TextFile } from './TextFile.tsx';

export type SamlMetadata = CallResult<typeof readSamlMetadata>;
type SamlProvider = Extract<Provider, { kind: 'saml' }>;
type ErrorFor = (field: string) => string | undefined;

const pemsOf = (certificates: readonly { pem: string }[]): string =>
  certificates.map(({ pem }) => pem).join('\n');

function Metadata({
  read,
  onRead,
}: {
  /** Asks the server what a document says. Null when the person cancels confirming it is them. */
  read: (metadata: string) => Promise<SamlMetadata | null>;
  onRead: (found: SamlMetadata) => void;
}) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [done, setDone] = useState('');
  const [reading, setReading] = useState(false);

  async function fillIn() {
    if (reading) return;
    setProblem(undefined);
    setDone('');
    setReading(true);
    try {
      const found = await read(text);
      if (found === null) return;
      onRead(found);
      setDone(
        found.wantsSignedRequests
          ? 'The fields below are filled in. This provider asks for signed requests, so choose to sign them below.'
          : 'The fields below are filled in. Check them before you save.',
      );
    } catch (error) {
      const shown = asProblem(error);
      setProblem(
        shown?.errors[0]?.message ??
          shown?.detail ??
          'The metadata could not be read. Try again in a few minutes.',
      );
    } finally {
      setReading(false);
    }
  }

  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-divider p-3">
      <legend className="px-1 text-body font-semibold text-ink">
        Fill in from the provider's metadata
      </legend>
      <FormField
        label="Provider metadata"
        id="metadata"
        error={problem}
        optional
        hint="The XML document your provider gives you, sometimes called federation metadata."
      >
        <Textarea
          rows={4}
          spellCheck={false}
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value);
          }}
        />
      </FormField>
      <TextFile
        id="metadata-file"
        what="metadata"
        accept={['.xml', '.txt']}
        kilobytes={256}
        onText={setText}
      />
      <div>
        <Button
          aria-disabled={reading || undefined}
          onClick={() => {
            void fillIn();
          }}
        >
          Fill in the fields
        </Button>
      </div>
      <p role="status" className="text-body text-muted">
        {done}
      </p>
    </fieldset>
  );
}

function Signing({ signs, errorFor }: { signs: boolean; errorFor: ErrorFor }) {
  const [choice, setChoice] = useState(signs ? 'keep' : 'none');
  return (
    <>
      <RadioGroup
        legend="Signed requests"
        name="signing"
        id="signing"
        value={choice}
        onValueChange={setChoice}
        hint="Most providers do not ask for these. Sign requests only if yours refuses unsigned ones."
        options={[
          { value: 'none', label: 'Do not sign requests' },
          ...(signs ? [{ value: 'keep', label: 'Sign requests with the saved key' }] : []),
          {
            value: 'sign',
            label: signs ? 'Sign requests with a new key' : 'Sign requests',
            hint: 'Give the certificate to your provider as well. The key stays here, encrypted.',
          },
        ]}
      />
      {choice === 'sign' && (
        <>
          <FormField
            label="Private key"
            id="spKey"
            error={errorFor('spKey')}
            hint="An RSA key in PEM form, from BEGIN PRIVATE KEY to END PRIVATE KEY."
          >
            <Textarea name="spKey" rows={4} spellCheck={false} autoComplete="off" />
          </FormField>
          <FormField
            label="Certificate for that key"
            id="spCertificate"
            error={errorFor('spCertificate')}
          >
            <Textarea name="spCertificate" rows={4} spellCheck={false} autoComplete="off" />
          </FormField>
        </>
      )}
    </>
  );
}

export function SamlFields({
  provider,
  errorFor,
  readMetadata,
}: {
  provider: SamlProvider | null;
  errorFor: ErrorFor;
  readMetadata: (metadata: string) => Promise<SamlMetadata | null>;
}) {
  const [entityId, setEntityId] = useState(provider?.entityId ?? '');
  const [ssoUrl, setSsoUrl] = useState(provider?.ssoUrl ?? '');
  const [certificates, setCertificates] = useState(pemsOf(provider?.certificates ?? []));
  const saved = provider?.certificates ?? [];

  return (
    <>
      <Metadata
        read={readMetadata}
        onRead={(found) => {
          setEntityId(found.entityId);
          setSsoUrl(found.ssoUrl);
          setCertificates(pemsOf(found.certificates));
        }}
      />
      <FormField label="Identity provider entity ID" id="entityId" error={errorFor('entityId')}>
        <Input
          name="entityId"
          autoComplete="off"
          spellCheck={false}
          value={entityId}
          onChange={(event) => {
            setEntityId(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        label="Single sign-on URL"
        id="ssoUrl"
        hint="An https address, for the HTTP-Redirect binding."
        error={errorFor('ssoUrl')}
      >
        <Input
          name="ssoUrl"
          type="url"
          autoComplete="off"
          spellCheck={false}
          value={ssoUrl}
          onChange={(event) => {
            setSsoUrl(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        label="Identity provider signing certificates"
        id="certificates"
        error={errorFor('certificates')}
        hint={
          saved.length > 0
            ? `Saved, ending ${saved.map(({ expiresAt }) => formatDay(expiresAt)).join(' and ')}. When your provider changes its certificate, paste the new one below the old one, and remove the old one after the change.`
            : 'In PEM form, from BEGIN CERTIFICATE to END CERTIFICATE. Up to three, one after another.'
        }
      >
        <Textarea
          name="certificates"
          rows={6}
          spellCheck={false}
          autoComplete="off"
          value={certificates}
          onChange={(event) => {
            setCertificates(event.currentTarget.value);
          }}
        />
      </FormField>
      <TextFile
        id="certificate-file"
        what="certificate"
        accept={['.pem', '.crt', '.cer', '.txt']}
        kilobytes={16}
        onText={(text) => {
          setCertificates((current) => [current.trim(), text.trim()].filter(Boolean).join('\n'));
        }}
      />
      <Signing signs={provider?.sp.signs ?? false} errorFor={errorFor} />
    </>
  );
}
