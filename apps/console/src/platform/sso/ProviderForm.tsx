// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The form to add or change an OIDC or SAML provider. A client secret or
// private key lives in the form while it is open and nowhere else: not in
// the address, history, storage or an attribute.

import { ProblemError } from '@pixel-scientists/domain/api';
import type { CallInput } from '@pixel-scientists/domain/api';
import type { changeSsoProvider } from '@pixel-scientists/domain/auth';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  RadioGroup,
  Textarea,
  formText,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { certificatesIn, linesOf, onFormFields } from './change.ts';
import type { Provider } from './change.ts';
import { SamlFields, type SamlMetadata } from './SamlFields.tsx';
import { useFocusFirst } from './useFocusFirst.ts';

export type ProviderBody = CallInput<typeof changeSsoProvider>['body'];

export interface ProviderFormProps {
  kind: 'oidc' | 'saml';
  /** The provider being changed, or null when adding one. */
  provider: Provider | null;
  /** Saves it, then the page closes the form. Throws the API's problem. */
  save: (body: ProviderBody, opened: ReturnType<typeof useOpened>) => Promise<void>;
  /** What a SAML provider's metadata document says. */
  readMetadata: (metadata: string) => Promise<SamlMetadata | null>;
  onCancel: () => void;
}

const OIDC_FIELDS = ['name', 'issuer', 'clientId', 'clientSecret', 'amr', 'acr'] as const;
const SAML_FIELDS = [
  'name',
  'entityId',
  'ssoUrl',
  'certificates',
  'spKey',
  'spCertificate',
  'mfaContexts',
] as const;

const noValues = 'Enter at least one value that counts as MFA, or choose to ask for a code here.';

function refuse(field: string, message: string): ProblemError {
  return new ProblemError(400, message, { errors: [{ field: `body.${field}`, message }] });
}

/** The values the provider counts as MFA, by the name of the field that holds them. */
function savedValues(provider: Provider | null): Record<string, readonly string[]> {
  if (provider?.kind === 'oidc') return { amr: provider.mfa.amr, acr: provider.mfa.acr };
  if (provider?.kind === 'saml') return { mfaContexts: provider.mfaContexts };
  return {};
}

function Mfa({
  kind,
  provider,
  errorFor,
}: {
  kind: 'oidc' | 'saml';
  provider: Provider | null;
  errorFor: (field: string) => string | undefined;
}) {
  const saved = savedValues(provider);
  const trusting = Object.values(saved).some((values) => values.length > 0);
  const [choice, setChoice] = useState(provider === null || trusting ? 'trust' : 'local');
  const area = (name: string, label: string, hint: string) => (
    <FormField label={label} hint={hint} id={name} error={errorFor(name)}>
      <Textarea
        name={name}
        rows={3}
        spellCheck={false}
        autoComplete="off"
        defaultValue={(saved[name] ?? []).join('\n')}
      />
    </FormField>
  );

  return (
    <>
      <RadioGroup
        legend="Multi-factor authentication"
        name="mfa"
        id="mfa"
        value={choice}
        onValueChange={setChoice}
        hint="Staff who have MFA from neither this provider nor this service cannot finish signing in."
        options={[
          {
            value: 'trust',
            label: 'Trust MFA reported by this provider',
            hint: 'Staff who used MFA at the provider are not asked for a code here.',
          },
          {
            value: 'local',
            label: 'Ask for a code from this service as well',
            hint: 'Staff always enter a code from their authenticator app after the provider.',
          },
        ]}
      />
      {choice === 'trust' &&
        (kind === 'oidc' ? (
          <>
            {area(
              'amr',
              'Values of amr that count as MFA',
              'One value to a line, for example mfa.',
            )}
            {area(
              'acr',
              'Values of acr that count as MFA',
              'One value to a line. Optional if you set amr.',
            )}
          </>
        ) : (
          area(
            'mfaContexts',
            'AuthnContextClassRef values that count as MFA',
            'One value to a line. Microsoft Entra ID sends http://schemas.microsoft.com/claims/multipleauthn.',
          )
        ))}
    </>
  );
}

export function ProviderForm({ kind, provider, save, readMetadata, onCancel }: ProviderFormProps) {
  const changing = provider !== null;
  const opened = useOpened(provider);
  const oidc = provider?.kind === 'oidc' ? provider : null;
  const saml = provider?.kind === 'saml' ? provider : null;

  const form = useSubmit(kind === 'oidc' ? OIDC_FIELDS : SAML_FIELDS, async (data) => {
    const name = formText(data, 'name');
    const trust = formText(data, 'mfa') !== 'local';
    let body: ProviderBody;
    if (kind === 'oidc') {
      const amr = trust ? linesOf(formText(data, 'amr')) : [];
      const acr = trust ? linesOf(formText(data, 'acr')) : [];
      if (trust && amr.length + acr.length === 0) throw refuse('amr', noValues);
      const secret = formText(data, 'clientSecret');
      body = {
        kind: 'oidc',
        name,
        issuer: formText(data, 'issuer').trim(),
        clientId: formText(data, 'clientId'),
        ...(secret === '' ? {} : { clientSecret: secret }),
        mfa: { amr, acr },
      };
    } else {
      const signing = formText(data, 'signing');
      const mfaContexts = trust ? linesOf(formText(data, 'mfaContexts')) : [];
      if (trust && mfaContexts.length === 0) throw refuse('mfaContexts', noValues);
      body = {
        kind: 'saml',
        name,
        entityId: formText(data, 'entityId'),
        ssoUrl: formText(data, 'ssoUrl').trim(),
        certificates: certificatesIn(formText(data, 'certificates')),
        mfaContexts,
        // Left out, the saved key stays; null stops the signing.
        ...(signing === 'keep'
          ? {}
          : {
              spSigning:
                signing === 'sign'
                  ? {
                      privateKey: formText(data, 'spKey'),
                      certificate: formText(data, 'spCertificate'),
                    }
                  : changing
                    ? null
                    : undefined,
            }),
      };
    }
    try {
      await save(body, opened);
    } catch (error) {
      throw onFormFields(error);
    }
  });

  const label = kind === 'oidc' ? 'OIDC' : 'SAML';
  const first = useFocusFirst();

  return (
    <form
      ref={first}
      noValidate
      onSubmit={form.onSubmit}
      aria-label={`${changing ? 'Change' : 'Add'} ${label} provider`}
      className="flex flex-col gap-4 rounded-lg border border-divider bg-surface p-gutter"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField label="Display name" id="name" error={form.errorFor('name')}>
        <Input name="name" autoComplete="off" defaultValue={provider?.name ?? ''} />
      </FormField>
      {kind === 'oidc' ? (
        <>
          <FormField
            label="Issuer or discovery URL"
            id="issuer"
            hint="An https address, for example https://login.example.org."
            error={form.errorFor('issuer')}
          >
            <Input
              name="issuer"
              type="url"
              autoComplete="off"
              spellCheck={false}
              defaultValue={oidc?.issuer ?? ''}
            />
          </FormField>
          <FormField label="Client ID" id="clientId" error={form.errorFor('clientId')}>
            <Input
              name="clientId"
              autoComplete="off"
              spellCheck={false}
              defaultValue={oidc?.clientId ?? ''}
            />
          </FormField>
          <FormField
            label="Client secret"
            id="clientSecret"
            hint={
              changing
                ? 'A client secret is saved. Leave this blank to keep it, or enter a new one.'
                : undefined
            }
            error={form.errorFor('clientSecret')}
          >
            <Input name="clientSecret" type="password" autoComplete="off" spellCheck={false} />
          </FormField>
        </>
      ) : (
        <SamlFields provider={saml} errorFor={form.errorFor} readMetadata={readMetadata} />
      )}
      <Mfa kind={kind} provider={provider} errorFor={form.errorFor} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {changing ? 'Save provider' : `Add ${label} provider`}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
