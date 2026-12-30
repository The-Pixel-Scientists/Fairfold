// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DemoPersonas, linkedPersona } from './DemoPersonas.tsx';
import type { DemoPersonaItem } from './DemoPersonas.tsx';

const callum: DemoPersonaItem = {
  id: 'programme-manager',
  app: 'console',
  tenant: 'hollinsea',
  path: '/',
  name: 'Callum Armstrong',
  title: 'Grant manager',
  summary: 'Runs three funds.',
  start: 'https://demo.example/',
};
const jordan: DemoPersonaItem = {
  ...callum,
  id: 'applicant',
  app: 'portal',
  path: '/applications',
  name: 'Jordan Heslop',
  title: 'Applicant',
  start: 'https://apply.example/',
};
const load = () => Promise.resolve([jordan, callum]);

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function openAt(search: string, signIn = vi.fn(() => new Promise<void>(() => undefined))) {
  window.history.replaceState(null, '', `/${search}`);
  render(
    <StrictMode>
      <DemoPersonas app="console" load={load} signIn={signIn} />
    </StrictMode>,
  );
  return signIn;
}

describe('linkedPersona', () => {
  it('starts the persona on the page the link names', () => {
    expect(linkedPersona([jordan, callum], '?as=programme-manager&open=/payments')).toEqual({
      ...callum,
      path: '/payments',
    });
    expect(
      linkedPersona([callum], '?as=programme-manager&open=%2Fsubmissions%3Fstage%3Dpanel')?.path,
    ).toBe('/submissions?stage=panel');
  });

  it('keeps the first page of the persona without a page, or with one outside the app', () => {
    for (const open of ['', '&open=//evil.example', '&open=https://evil.example', '&open=/../x']) {
      expect(linkedPersona([callum], `?as=programme-manager${open}`)).toEqual(callum);
    }
  });

  it('is nobody without a persona the demo has', () => {
    expect(linkedPersona([callum], '')).toBeNull();
    expect(linkedPersona([callum], '?as=somebody&open=/payments')).toBeNull();
  });
});

describe('DemoPersonas', () => {
  it('signs in once, as the persona a link names, and says so', async () => {
    const signIn = openAt('?as=programme-manager&open=/payments');

    expect((await screen.findByRole('status')).textContent).toBe(
      'Opening the demo as Callum Armstrong, grant manager…',
    );
    expect(signIn).toHaveBeenCalledOnce();
    expect(signIn).toHaveBeenCalledWith({ ...callum, path: '/payments' });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers every persona, with the problem, when the link could not sign in', async () => {
    openAt(
      '?as=programme-manager',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );

    expect((await screen.findByRole('alert')).textContent).toBe('That did not work. Try again.');
    expect(screen.getByRole('button', { name: 'Sign in as Callum Armstrong' })).toBeTruthy();
  });

  it('waits for the visitor to choose when no link does', async () => {
    const signIn = openAt('');

    const button = await screen.findByRole('button', { name: 'Sign in as Callum Armstrong' });
    expect(signIn).not.toHaveBeenCalled();
    await userEvent.setup().click(button);
    await waitFor(() => {
      expect(signIn).toHaveBeenCalledWith(callum);
    });
  });
});
