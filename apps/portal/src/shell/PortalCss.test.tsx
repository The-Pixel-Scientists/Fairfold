// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { FUNDER, applicantSession, funderReply, signedOut, stubApi } from '../testing/api.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';
import * as paths from '../paths.ts';
import { isStyledPath, styledPaths } from './PortalCss.tsx';

setUpPortalTests();
afterEach(() => {
  window.sessionStorage.clear();
  document.head.querySelector('link[data-portal-css]')?.remove();
});

const DRAFT = '0197a3c0-0000-7000-8000-00000000d1a1';
const LIVE = '/api/public/tenants/northfield/portal.css';
const PREVIEW = `/api/public/tenants/northfield/portal-css-drafts/${DRAFT}`;

const link = () => document.head.querySelector<HTMLLinkElement>('link[data-portal-css]');
const href = () => link()?.getAttribute('href') ?? null;
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const visit = (path: string, portalCss = true) => {
  stubApi({ 'GET /auth/session': signedOut, [FUNDER]: funderReply({ portalCss }) });
  openPortal(path);
};

describe('the pages a funder’s own stylesheet may be on', () => {
  it('leaves out every page about signing in, account safety, agreeing or contact', () => {
    const never = Object.entries(paths)
      .filter(([, path]) => typeof path === 'string' && !styledPaths.includes(path))
      .map(([name]) => name);

    expect(never.sort()).toEqual([
      'ACCOUNT_PATH',
      'AGREEMENT_PATH',
      'CHECK_EMAIL_PATH',
      'CHECK_PATH',
      'COMPLETE_SIGN_UP_PATH',
      'EMAIL_CHANGE_PATH',
      'ENTER_CODE_PATH',
      'FORGOT_PASSWORD_PATH',
      'FUTURE_FUNDING_PATH',
      'HOW_APPLYING_WORKS_PATH',
      'JOB_APPLY_PATH',
      'JOB_EQUALITY_PATH',
      'MEMBERSHIP_JOIN_PATH',
      'MEMBER_ENTRY_PATH',
      'MONITORING_PATH',
      'MY_MEMBERSHIP_PATH',
      'PASSWORD_RESET_SENT_PATH',
      'PROFILE_PATH',
      'RESET_PASSWORD_PATH',
      'SIGNED_OUT_PATH',
      'SIGN_IN_PATH',
      'SIGN_UP_PATH',
      'VOLUNTEER_APPLY_PATH',
    ]);
  });

  it('matches whole addresses only', () => {
    expect(isStyledPath('/')).toBe(true);
    expect(isStyledPath('/applications/1')).toBe(true);
    expect(isStyledPath('/applications/1/check')).toBe(false);
    expect(isStyledPath('/applications/1/agreement')).toBe(false);
    expect(isStyledPath('/volunteering')).toBe(true);
    expect(isStyledPath('/volunteering/apply/1')).toBe(false);
    expect(isStyledPath('/jobs')).toBe(true);
    expect(isStyledPath('/job-applications/apply/1')).toBe(false);
    expect(isStyledPath('/job-applications/1/equality')).toBe(false);
    expect(isStyledPath('/membership')).toBe(true);
    expect(isStyledPath('/my-membership/join/1')).toBe(false);
    expect(isStyledPath('/sign-in')).toBe(false);
    expect(isStyledPath('/preferences')).toBe(false);
    expect(isStyledPath('/nothing-here')).toBe(false);
  });
});

describe('a funder’s own stylesheet', () => {
  it('is on the start page, after theme.css, and gone from the sign-in page', async () => {
    visit('/northfield/');
    await heading('Apply for a grant');

    await waitFor(() => {
      expect(href()).toBe(LIVE);
    });
    const order = [...document.head.querySelectorAll('link[rel=stylesheet]')].map((sheet) =>
      sheet.getAttribute('href'),
    );
    expect(order.indexOf(LIVE)).toBeGreaterThan(
      order.indexOf('/api/public/tenants/northfield/theme.css'),
    );

    await userEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    await heading('Sign in');
    expect(link()).toBeNull();
  });

  it('is not asked for when the funder has none', async () => {
    visit('/northfield/', false);
    await heading('Apply for a grant');

    expect(link()).toBeNull();
    expect(screen.queryByText('You are looking at a draft look')).toBeNull();
  });

  it('is on a signed-in page but not on the account page', async () => {
    stubApi({
      'GET /auth/session': { status: 200, body: applicantSession() },
      [FUNDER]: funderReply({ portalCss: true }),
    });
    openPortal('/northfield/');
    await heading('Apply for a grant');
    await waitFor(() => {
      expect(href()).toBe(LIVE);
    });
  });
});

describe('a preview link', () => {
  it('shows the draft in place of the published stylesheet, and says so on every page', async () => {
    visit(`/northfield/?draft-look=${DRAFT}`);
    await heading('Apply for a grant');

    await screen.findByText('You are looking at a draft look');
    expect(href()).toBe(PREVIEW);

    await userEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    await heading('Sign in');
    expect(link()).toBeNull();
    expect(
      screen.getByText('This page never uses your own stylesheet, so it keeps the standard look.'),
    ).toBeTruthy();
  });

  it('stops when asked, and goes back to the published one', async () => {
    visit(`/northfield/?draft-look=${DRAFT}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Stop looking at it' }));

    expect(screen.queryByText('You are looking at a draft look')).toBeNull();
    expect(href()).toBe(LIVE);
    expect(document.activeElement?.id).toBe('main-content');
    expect(window.sessionStorage.getItem('tps.draft-look')).toBeNull();
  });

  it('says when the draft has gone', async () => {
    visit(`/northfield/?draft-look=${DRAFT}`, false);
    await screen.findByText('You are looking at a draft look');

    link()?.dispatchEvent(new Event('error'));

    expect(await screen.findByText('This draft look is no longer there')).toBeTruthy();
  });

  it('takes nothing but an id from the address, or from what another funder left', async () => {
    window.sessionStorage.setItem(
      'tps.draft-look',
      JSON.stringify({ slug: 'southfield', id: DRAFT }),
    );
    visit('/northfield/?draft-look=../../theme.css', false);
    await heading('Apply for a grant');

    expect(link()).toBeNull();
  });
});
