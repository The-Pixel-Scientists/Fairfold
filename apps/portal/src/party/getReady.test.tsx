// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import {
  consent,
  newProfile,
  ok,
  organisation,
  organisationList,
  profile,
  signedIn,
} from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const PROFILE = 'GET /portal/profile';
const ORGANISATIONS = 'GET /portal/organisations';
const PREFERENCES = 'GET /portal/profile/preferences';

/** The funder's purposes, each with the person's choice by email or null for none yet. */
const preferences = (...states: ('given' | 'withdrawn' | null)[]) =>
  ok({
    preferences: states.map((state, index) => ({
      purpose: index === 0 ? 'future_funding' : `purpose_${String(index)}`,
      description: index === 0 ? 'News about future funding' : `Purpose ${String(index)}`,
      archived: false,
      channel: 'email',
      state,
      recordedAt: state === null ? null : '2026-10-05T09:00:00.000Z',
      updatedAt: '2026-10-05T09:00:00.000Z',
    })),
  });

async function tasks() {
  const list = await screen.findByRole('list', { name: 'Get ready to apply' });
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent);
}

describe('get ready to apply', () => {
  it('lists each thing to do on the start page, with a link and where the applicant has got to', async () => {
    stubApi({
      ...signedIn,
      [PROFILE]: ok(newProfile),
      [ORGANISATIONS]: organisationList(),
      [PREFERENCES]: preferences(null, null),
    });
    openPortal('/northfield/');

    expect(await tasks()).toEqual([
      'Your detailsYour name and phone number.Not started',
      'Your organisationsThe organisation you apply for.Not started',
      'How we contact youOptional. Choose what we can email you about, such as new grants.Not started',
    ]);
    expect(screen.getByRole('link', { name: 'Your details' }).getAttribute('href')).toBe(
      '/northfield/profile',
    );
    expect(screen.getByRole('link', { name: 'Your organisations' }).getAttribute('href')).toBe(
      '/northfield/organisations',
    );
    expect(screen.getByRole('link', { name: 'How we contact you' }).getAttribute('href')).toBe(
      '/northfield/preferences',
    );
    expect(screen.getByRole('link', { name: 'Grants' }).getAttribute('href')).toBe(
      '/northfield/applications',
    );
  });

  it('marks what is done, including a choice of either kind for every purpose', async () => {
    stubApi({
      ...signedIn,
      [PROFILE]: ok(profile({ consents: [consent('withdrawn')] })),
      [ORGANISATIONS]: organisationList(organisation()),
      [PREFERENCES]: preferences('withdrawn', 'given'),
    });
    openPortal('/northfield/');

    expect((await tasks()).map((text) => text.slice(-9))).toEqual([
      'Completed',
      'Completed',
      'Completed',
    ]);
  });

  it('leaves How we contact you to do while any purpose has no choice', async () => {
    stubApi({
      ...signedIn,
      [PROFILE]: ok(profile({ consents: [consent('given')] })),
      [ORGANISATIONS]: organisationList(organisation()),
      [PREFERENCES]: preferences('given', null),
    });
    openPortal('/northfield/');

    expect((await tasks()).at(-1)).toMatch(/^How we contact you.*Not started$/);
  });

  it('falls back to the future funding choice when the choices cannot be read', async () => {
    stubApi({
      ...signedIn,
      [PROFILE]: ok(profile({ consents: [consent('given')] })),
      [ORGANISATIONS]: organisationList(organisation()),
      [PREFERENCES]: problem(503, 'Try again later.'),
    });
    openPortal('/northfield/');

    expect((await tasks()).at(-1)).toMatch(/^How we contact you.*Completed$/);
  });

  it('shows a notice for what was just saved', async () => {
    stubApi({ ...signedIn, [PROFILE]: ok(profile()), [ORGANISATIONS]: organisationList() });
    openPortal('/northfield/?saved=details');

    expect(await screen.findByText('Your details are saved.')).toBeTruthy();
  });

  it('says it could not check, and still offers the links, when the progress cannot be read', async () => {
    stubApi({
      ...signedIn,
      [PROFILE]: problem(503, 'Try again later.'),
      [ORGANISATIONS]: organisationList(),
    });
    openPortal('/northfield/');

    expect(await screen.findByText('We could not check how far you have got.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Your details' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'How we contact you' })).toBeTruthy();
    expect(screen.queryByText('Not started')).toBeNull();
  });

  it('is not shown to a visitor who has not signed in', async () => {
    stubApi({ 'GET /auth/session': problem(401, 'You are not signed in.') });
    openPortal('/northfield/');

    await screen.findByRole('link', { name: 'Create an account' });
    expect(screen.queryByRole('heading', { name: 'Get ready to apply' })).toBeNull();
  });
});
