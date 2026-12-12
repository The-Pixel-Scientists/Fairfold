// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, administrator, heading, ok } from '../settings/testing.ts';

setUpConsoleTests();

describe('the single sign-on page, as the API serves it today', () => {
  it('offers OIDC providers only, since the API does not serve SAML yet', async () => {
    stubApi({
      [SESSION]: ok(administrator()),
      'GET /console/sso/providers': ok({ providers: [] }),
    });
    openConsole('/northfield/settings/sso');
    await heading('Single sign-on');

    expect(await screen.findByRole('button', { name: 'Add OIDC provider' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add SAML provider' })).toBeNull();
    expect(screen.getByText(/such as Microsoft Entra ID or Google/)).toBeTruthy();
  });
});
