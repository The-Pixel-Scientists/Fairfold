// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, administrator, heading, ok } from '../settings/testing.ts';

setUpConsoleTests();

describe('the single sign-on page, as the operator set the service up', () => {
  const open = async (saml: boolean) => {
    stubApi({
      [SESSION]: ok(administrator()),
      'GET /console/sso/providers': ok({ saml, providers: [] }),
    });
    openConsole('/northfield/settings/sso');
    await heading('Single sign-on');
    expect(await screen.findByRole('button', { name: 'Add OIDC provider' })).toBeTruthy();
  };

  it('offers OIDC providers only while SAML is switched off', async () => {
    await open(false);
    expect(screen.queryByRole('button', { name: 'Add SAML provider' })).toBeNull();
    expect(screen.getByText(/Add an OIDC provider, such as Microsoft Entra ID/)).toBeTruthy();
  });

  it('offers SAML providers too once it is on', async () => {
    await open(true);
    expect(screen.getByRole('button', { name: 'Add SAML provider' })).toBeTruthy();
    expect(screen.getByText(/Add an OIDC or SAML provider/)).toBeTruthy();
  });
});
