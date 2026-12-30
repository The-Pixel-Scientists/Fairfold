// SPDX-License-Identifier: AGPL-3.0-or-later

import { messages } from '@pixel-scientists/domain/platform';
import {
  portalCssRemovals,
  portalParts,
  type PortalCssSettings,
} from '@pixel-scientists/domain/platform/settings';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { starterPortalCss } from './portalCss.ts';
import {
  PORTAL_CSS,
  SESSION,
  administrator,
  file,
  heading,
  ok,
  portalCss,
  publicTenant,
  theme,
} from './testing.ts';

setUpConsoleTests();
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

const DRAFT = 'PUT /console/settings/portal-css/draft';
const DISCARD = 'DELETE /console/settings/portal-css/draft';
const PUBLISH = 'PUT /console/settings/portal-css';
const REMOVE = 'DELETE /console/settings/portal-css';
const ID = '0197a3c0-0000-7000-8000-00000000d1a1';

const clean = { removed: [], removedCount: 0, advice: [], adviceCount: 0 };
const sheet = {
  css: "[data-part='header']{color:red}",
  report: clean,
  at: '2026-12-22T16:15:00.000Z',
  by: 'Priya Shah',
};
const draft: NonNullable<PortalCssSettings['draft']> = {
  ...sheet,
  id: ID,
  preview: `https://apply.example.org/northfield/?draft-look=${ID}`,
};

const TITLE = "Your portal's own stylesheet";
const section = () => screen.getByRole('region', { name: TITLE });
const css = (text: string, name = 'portal.css') => file(text, name, 'text/css');

async function open(
  settings: PortalCssSettings,
  handlers: Record<string, Parameters<typeof stubApi>[0][string]> = {},
) {
  const sent = stubApi({
    [SESSION]: ok(administrator()),
    'GET /public/tenants/northfield': ok(publicTenant()),
    'GET /console/settings/theme': ok(theme()),
    [PORTAL_CSS]: ok(settings),
    ...handlers,
  });
  openConsole('/northfield/settings/look');
  await heading('Look and logo');
  await screen.findByLabelText('Upload stylesheet');
  return sent;
}

/** Stands in for the browser's download, and keeps what it was given. */
function watchDownloads() {
  const saved: { name: string; blob: Blob }[] = [];
  let last = new Blob();
  Object.assign(URL, {
    createObjectURL: (blob: Blob) => {
      last = blob;
      return 'blob:portal';
    },
    revokeObjectURL: () => undefined,
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, blob: last });
  });
  return saved;
}

describe('starting', () => {
  it('offers a file that lists every part and changes nothing by itself', async () => {
    const saved = watchDownloads();
    await open(portalCss());

    await userEvent.click(await screen.findByRole('button', { name: 'Download a starting file' }));

    expect(saved[0]?.name).toBe('northfield-portal.css');
    const text = (await saved[0]?.blob.text()) ?? '';
    for (const name of Object.keys(portalParts)) expect(text).toContain(`[data-part='${name}']`);
    expect(text).toContain('Northfield Foundation');
    expect(text.replace(/\/\*[\s\S]*?\*\//g, '').trim()).toBe('');
  });

  it("keeps a funder's name from ending the comment it is in", () => {
    const text = starterPortalCss('A */ body{display:none} /* B');
    expect(text.replace(/\/\*[\s\S]*?\*\//g, '').trim()).toBe('');
  });
});

describe('uploading', () => {
  it('saves the file as a draft and shows what was taken out, by line', async () => {
    const report = {
      removed: [{ line: 3, text: '@import "x.css"', reason: 'import' as const }],
      removedCount: 1,
      advice: [{ line: 9, text: '.flex', reason: 'class' as const }],
      adviceCount: 1,
    };
    const sent = await open(portalCss(), {
      [DRAFT]: ok(portalCss({ draft: { ...draft, report } })),
    });
    await userEvent.upload(
      await screen.findByLabelText('Upload portal stylesheet'),
      css('p{color:red}'),
    );
    expect(await screen.findByText('Ready to upload: portal.css')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Upload as a draft' }));

    const removed = await screen.findByRole('table', { name: 'Taken out (1)' });
    expect(within(removed).getByText(portalCssRemovals.import)).toBeTruthy();
    expect(within(removed).getByRole('rowheader', { name: '3' })).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Worth another look (1)' })).toBeTruthy();
    expect(sent.find(({ key }) => key === DRAFT)?.body).toEqual({ css: 'p{color:red}' });
    expect(
      screen.getByText('Uploaded as a draft. Look at it on your portal before you publish it.'),
    ).toBeTruthy();
  });

  it('refuses no file, another kind, an empty one and one that is too large, and sends none', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const sent = await open(portalCss());
    const picker = await screen.findByLabelText('Upload portal stylesheet');
    const submit = () => user.click(screen.getByRole('button', { name: 'Upload as a draft' }));

    await submit();
    expect(within(section()).getAllByText('Choose a stylesheet to upload.')).toHaveLength(2);
    for (const [chosen, words] of [
      [css('p{}', 'portal.txt'), 'Choose a file that ends in .css.'],
      [css('  '), messages.portalCssEmpty],
      [css('a'.repeat(65_537)), messages.portalCssTooLarge],
    ] as const) {
      await user.upload(picker, chosen);
      await waitFor(() => {
        expect(within(section()).getAllByText(words)).toHaveLength(2);
      });
    }
    expect(sent.some(({ key }) => key === DRAFT)).toBe(false);
  });

  it("shows the API's words when it refuses the file, and keeps the file to try again", async () => {
    await open(portalCss(), { [DRAFT]: problem(409, messages.portalCssOff) });
    await userEvent.upload(
      await screen.findByLabelText('Upload portal stylesheet'),
      css('p{color:red}'),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Upload as a draft' }));

    expect((await within(section()).findAllByText(messages.portalCssOff)).length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText('Ready to upload: portal.css')).toBeTruthy();
  });
});

describe('a draft', () => {
  it('links to the portal with the draft on it, and says who uploaded it', async () => {
    await open(portalCss({ draft }));

    const link = await screen.findByRole('link', { name: /^Look at the draft on your portal/ });
    expect(link.getAttribute('href')).toBe(draft.preview);
    expect(screen.getByText(/^Uploaded 22 December 2026 at .* by Priya Shah\./)).toBeTruthy();
    expect(screen.getByText('The check found nothing to take out or change.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy preview link' })).toBeTruthy();
  });

  it('is published only once the funder takes on the accessibility', async () => {
    const sent = await open(portalCss({ draft }), { [PUBLISH]: ok(portalCss({ live: sheet })) });
    await userEvent.click(await screen.findByRole('button', { name: 'Publish to your portal' }));

    expect(await screen.findByRole('link', { name: messages.portalCssAccessibility })).toBeTruthy();
    expect(sent.some(({ key }) => key === PUBLISH)).toBe(false);

    await userEvent.click(
      screen.getByRole('checkbox', {
        name: "Northfield Foundation answers for its portal's accessibility from now on.",
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Publish to your portal' }));

    const words = await screen.findByText(/^Published\. People see it/);
    expect(sent.find(({ key }) => key === PUBLISH)?.body).toEqual({
      draft: ID,
      accessibility: true,
    });
    expect(screen.getByRole('region', { name: 'In use on your portal' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Draft' })).toBeNull();
    await waitFor(() => {
      expect(document.activeElement?.contains(words)).toBe(true);
    });
  });

  it('says so when somebody else has changed it since', async () => {
    await open(portalCss({ draft }), { [PUBLISH]: problem(409, messages.portalCssChanged) });
    await userEvent.click(await screen.findByRole('checkbox', { name: /accessibility/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Publish to your portal' }));

    expect(await screen.findByText(messages.portalCssChanged)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Draft' })).toBeTruthy();
  });

  it('can be discarded, and the live one stays', async () => {
    const sent = await open(portalCss({ live: sheet, draft }), {
      [DISCARD]: ok(portalCss({ live: sheet })),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Discard the draft' }));

    expect(await screen.findByText('Draft discarded.')).toBeTruthy();
    expect(sent.some(({ key }) => key === DISCARD)).toBe(true);
    expect(screen.getByRole('region', { name: 'In use on your portal' })).toBeTruthy();
  });
});

describe('the one in use', () => {
  it('is downloaded as it was written, and removed after a question', async () => {
    const saved = watchDownloads();
    const sent = await open(portalCss({ live: sheet }), { [REMOVE]: ok(portalCss()) });
    await userEvent.click(await screen.findByRole('button', { name: 'Download it' }));
    expect(await saved[0]?.blob.text()).toBe(sheet.css);

    await userEvent.click(screen.getByRole('button', { name: 'Stop using it' }));
    const dialog = await screen.findByRole('dialog', {
      name: "Stop using your portal's stylesheet?",
    });
    expect(sent.some(({ key }) => key === REMOVE)).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop using it' }));

    expect(await screen.findByText('Your portal is back to the look on this page.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'In use on your portal' })).toBeNull();
  });
});

describe('when whoever runs the service has switched it off', () => {
  it('shows nothing to a funder with nothing saved', async () => {
    await open(portalCss({ allowed: false }));

    await waitFor(() => {
      expect(screen.queryByText("Loading your portal's stylesheet")).toBeNull();
    });
    expect(screen.queryByRole('region', { name: TITLE })).toBeNull();
  });

  it('says so, and lets a funder take away what it saved', async () => {
    await open(portalCss({ allowed: false, live: sheet, draft }));

    expect(
      await screen.findByText('This service does not let funders use their own CSS'),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Published, but not in use' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop using it' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Discard the draft' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish to your portal' })).toBeNull();
    expect(screen.queryByLabelText('Upload portal stylesheet')).toBeNull();
  });
});
