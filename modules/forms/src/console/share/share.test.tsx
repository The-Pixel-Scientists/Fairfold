// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { form, formId, version, versionSummary } from '../fixtures.test.ts';
import { ok, openForms, permissions, setUpFormsTests, stubApi } from '../harness.test.tsx';
import { embedCode } from './code.ts';

setUpFormsTests();

const base = `/console/forms/${formId}`;
const address = `https://funder-forms.example.net/northfield/forms/${formId}`;
const script = 'https://funder-forms.example.net/embed.js';
const link = `https://apply.example.org/northfield/forms/${formId}`;
const embed = { address, script, websites: ['https://www.example.org'] };

function openShare(
  sharing: Record<string, unknown> = {},
  { published = true, held = permissions }: { published?: boolean; held?: string[] } = {},
) {
  stubApi({
    [`GET ${base}`]: ok({ ...form, title: 'Drop-in "feedback"', respondents: 'anonymous' }),
    [`GET ${base}/sharing`]: ok({ published, anyone: published, link, embed, ...sharing }),
    [`GET ${base}/versions`]: ok({ versions: published ? [versionSummary(1)] : [] }),
    [`GET ${base}/versions/${version(1).id}`]: ok(version(1)),
  });
  openForms(`/forms/${formId}/share`, held);
}

const code = () => screen.getByRole('group', { name: 'Code to paste' }).textContent;

describe('the share page', () => {
  it('gives the link, the code with its script, the websites it works on and a preview', async () => {
    const user = userEvent.setup();
    openShare();

    expect(await screen.findByText(link)).toBeTruthy();
    expect(code()).toBe(
      `<iframe src="${address}" title="Drop-in &quot;feedback&quot;" height="800" ` +
        `style="width: 100%; border: 0"></iframe>\n<script src="${script}" async></script>`,
    );
    expect(screen.getByText('https://www.example.org')).toBeTruthy();
    const preview = screen.getByRole('region', { name: 'How it looks' });
    expect(within(preview).getByText('Did the session help?')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await screen.findByText('Copied')).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe(code());
  });

  it('draws the link as a QR code to download, named after the form', async () => {
    const user = userEvent.setup();
    const files: Blob[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (file: Blob) => {
          files.push(file);
          return 'blob:code';
        },
        revokeObjectURL: vi.fn(),
      }),
    );
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    openShare();

    const panel = await screen.findByRole('region', { name: 'QR code' });
    expect(
      within(panel).getByRole('img', { name: 'QR code of the link to the form' }),
    ).toBeTruthy();
    await user.click(within(panel).getByRole('button', { name: 'Download for print (SVG)' }));

    expect(names).toEqual(['Drop-in-feedback-QR-code.svg']);
    expect(await files[0]?.text()).toContain('<svg xmlns=');
  });

  it('leaves the script out for a website that takes none, at a height staff choose', async () => {
    const user = userEvent.setup();
    openShare();
    await user.click(await screen.findByRole('checkbox', { name: 'Fit the box to the form' }));

    const height = screen.getByRole('textbox', { name: /Height in pixels/ });
    await user.clear(height);
    await user.type(height, '1200');
    expect(code()).toContain('height="1200"');
    expect(code()).not.toContain('<script');

    await user.type(height, '00');
    expect(screen.getByText('Enter a whole number from 300 to 5000.')).toBeTruthy();
    expect(code()).toContain('height="800"');
  });

  it('warns while no website may show a form, and links only an administrator to the list', async () => {
    openShare({ embed: { ...embed, websites: [] } });
    expect(await screen.findByText('No website may show your forms yet')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add your website' })).toBeNull();
  });

  it('links an administrator to the list of websites', async () => {
    openShare(
      { embed: { ...embed, websites: [] } },
      { held: [...permissions, 'platform.settings.manage'] },
    );
    const add = await screen.findByRole('link', { name: 'Add your website' });
    expect(add.getAttribute('href')).toBe('/settings/websites');
  });

  it('offers no code for a form people sign in to answer, or where no embed host is set up', async () => {
    openShare({ anyone: false });
    expect(await screen.findByText(/Only a form that anyone can answer/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Code to paste' })).toBeNull();
  });

  it('says who can turn embedding on where it is off', async () => {
    openShare({ embed: null });
    expect(await screen.findByText(/not set up to show forms on other websites/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Code to paste' })).toBeNull();
  });

  it('asks for the form to be published first', async () => {
    openShare({}, { published: false });
    expect(await screen.findByText('Publish the form first')).toBeTruthy();
    expect(screen.queryByText(link)).toBeNull();
  });

  it('is not there without the permission to build forms', async () => {
    stubApi({});
    openForms(`/forms/${formId}/share`, ['forms.responses.read']);
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByText('Share the form')).toBeNull();
  });
});

describe('embedCode', () => {
  it('cannot be broken out of by a title', () => {
    const made = embedCode(
      { address, script },
      { title: '"><script>alert(1)</script>&', height: 800, fits: false },
    );
    expect(made).toContain('title="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;"');
    const parsed = new DOMParser().parseFromString(made, 'text/html');
    expect(parsed.querySelectorAll('script')).toHaveLength(0);
    expect(parsed.querySelector('iframe')?.title).toBe('"><script>alert(1)</script>&');
  });
});
