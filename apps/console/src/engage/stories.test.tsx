// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pictures in stories, the list of stories, the public page's settings, and
// what needs doing on the Communications page (ADR 0071).

import { openedAtHeader } from '@pixel-scientists/domain/api';
import { engageRefusals } from '@pixel-scientists/engage/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STORY = uuid(1);
const AGREED = uuid(2);
const WORDS_ONLY = uuid(3);
const PICTURE = uuid(4);
const FILE = uuid(5);
const AWARD = uuid(6);
const stamp = '2026-11-01T09:00:00.000Z';

const consent = (id: string, personName: string, coversPictures: boolean) => ({
  id,
  personId: uuid(20),
  personName,
  current: true,
  givenOn: '2026-10-20',
  givenHow: 'in_writing',
  coversPictures,
  withdrawnOn: null,
  withdrawalReason: null,
});

const picture = {
  id: PICTURE,
  altText: 'Two people mending a boat',
  caption: 'The boat club in March.',
  credit: 'Ffion Synthetic',
  usageRight: 'permission',
  showsPeople: true,
  consentIds: [AGREED],
  agreed: true,
  removedAt: null as string | null,
  updatedAt: stamp,
};

const story = {
  id: STORY,
  title: 'A harbour that sings again',
  body: 'The choir came back.',
  state: 'draft',
  people: 2,
  consenting: 2,
  publishedAt: null as string | null,
  withdrawnAt: null as string | null,
  withdrawalReason: null as string | null,
  createdAt: stamp,
  updatedAt: stamp,
  consents: [consent(AGREED, 'Ffion Synthetic', true), consent(WORDS_ONLY, 'Huw Example', false)],
  pictures: [] as (typeof picture)[],
};

const api = {
  overview: 'GET /console/communications-overview',
  mailings: 'GET /console/mailings',
  stories: 'GET /console/stories',
  story: `GET /console/stories/${STORY}`,
  add: `POST /console/stories/${STORY}/pictures`,
  remove: `DELETE /console/stories/${STORY}/pictures/${PICTURE}`,
  page: 'GET /console/public-page',
  save: 'PUT /console/public-page',
  publish: 'POST /console/public-page/publish',
  awards: 'GET /console/public-page/awards?view=shown',
  hold: `POST /console/public-page/awards/${AWARD}/hold-back`,
};

const session = (roles: Parameters<typeof consoleSession>[0] = {}) => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants', 'engage'], ...roles })),
});
const storyPage = `/northfield/communications/stories/${STORY}`;
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the Communications page', () => {
  it('says what needs doing and what went out, above the mailings', async () => {
    stubApi({
      ...session(),
      [api.mailings]: ok({ mailings: [] }),
      [api.overview]: ok({
        mailings: { drafts: 0, waiting: 2, toRetry: 0 },
        stories: { drafts: 1, ready: 1, published: 4 },
        events: { upcoming: 3, toRecord: 0 },
        page: 'published',
        mailingService: null,
        months: [
          { month: '2026-10', sent: 120, notSent: 1 },
          { month: '2026-11', sent: 1200, notSent: 4 },
        ],
      }),
    });
    openConsole('/northfield/communications');

    const link = await screen.findByRole('link', {
      name: 'Publish 1 story everyone has agreed to',
    });
    expect(link.getAttribute('href')).toBe('/northfield/communications/stories?status=draft');
    expect(screen.getByRole('group', { name: 'Communications now' }).textContent).toContain(
      'Stories published4',
    );
    expect(
      screen.getByText(
        '1,320 emails went out in the last twelve months, and 5 people were left out or could not be reached.',
      ),
    ).toBeTruthy();
  });

  it('still lists the mailings when the figures cannot be read', async () => {
    stubApi({
      ...session(),
      [api.mailings]: ok({ mailings: [] }),
      [api.overview]: problem(503, 'Try again in a minute.'),
    });
    openConsole('/northfield/communications');

    expect(await screen.findByText('No mailings yet')).toBeTruthy();
    expect(screen.queryByText('What needs doing')).toBeNull();
  });
});

describe('the list of stories', () => {
  it('opens narrowed by the address, and searches', async () => {
    const summary = Object.fromEntries(
      Object.entries(story).filter(([key]) => !['body', 'consents', 'pictures'].includes(key)),
    );
    stubApi({
      ...session(),
      [api.stories]: ok({
        stories: [
          summary,
          {
            ...summary,
            id: uuid(9),
            title: 'Lights for the skate park',
            state: 'published',
            publishedAt: stamp,
          },
        ],
      }),
    });
    openConsole('/northfield/communications/stories?status=draft');

    expect(await screen.findByRole('link', { name: 'A harbour that sings again' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Lights for the skate park' })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'Published');
    expect(await screen.findByRole('link', { name: 'Lights for the skate park' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'A harbour that sings again' })).toBeNull();
  });
});

/** Files go by XMLHttpRequest, which this answers at once as the API would. Returns where they went. */
function stubUploads(): string[] {
  const went: string[] = [];
  class Upload {
    status = 201;
    responseURL = '';
    responseText = JSON.stringify({
      id: FILE,
      name: 'boat.jpg',
      type: 'image/jpeg',
      bytes: 20,
      uploadedAt: stamp,
    });
    readonly upload = {};
    onload: (() => void) | null = null;
    open(method: string, url: string) {
      went.push(`${method} ${url}`);
      this.responseURL = `${window.location.origin}${url}`;
    }
    setRequestHeader() {
      return undefined;
    }
    send() {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('XMLHttpRequest', Upload);
  return went;
}

describe('a list the server cut short', () => {
  const summary = Object.fromEntries(
    Object.entries(story).filter(([key]) => !['body', 'consents', 'pictures'].includes(key)),
  );

  it('says that only the newest stories are listed', async () => {
    stubApi({ ...session(), [api.stories]: ok({ stories: [summary], truncated: true }) });
    openConsole('/northfield/communications/stories');
    expect(await screen.findByText('Only the newest stories are listed')).toBeTruthy();
  });

  it('says nothing when every story is listed', async () => {
    stubApi({ ...session(), [api.stories]: ok({ stories: [summary], truncated: false }) });
    openConsole('/northfield/communications/stories');
    await screen.findByRole('link', { name: 'A harbour that sings again' });
    expect(screen.queryByText('Only the newest stories are listed')).toBeNull();
  });
});

describe('the stories as a file', () => {
  it('gives each time as a spreadsheet reads it, where the organisation is', async () => {
    const saved: string[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, {
        createObjectURL: (blob: Blob) => {
          void blob.text().then((text) => saved.push(text));
          return 'blob:list';
        },
        revokeObjectURL: () => undefined,
      }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const summary = Object.fromEntries(
      Object.entries(story).filter(([key]) => !['body', 'consents', 'pictures'].includes(key)),
    );
    stubApi({
      ...session(),
      [api.stories]: ok({
        stories: [
          {
            ...summary,
            state: 'published',
            // Half past midnight on 2 June in a British summer.
            publishedAt: '2026-06-01T23:30:00.000Z',
            updatedAt: '2026-12-01T23:30:00.000Z',
          },
        ],
      }),
      'POST /console/list-downloads': ok({ id: uuid(99) }),
    });
    openConsole('/northfield/communications/stories');

    await userEvent.click(await screen.findByRole('button', { name: 'Download CSV of 1 row' }));
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    // Reading the file back as UTF-8 drops its byte order mark.
    expect(saved[0]).toBe(
      'Story,Status,People recorded,People who agree now,Published,Taken down,Last changed\r\n' +
        'A harbour that sings again,Published,2,2,2026-06-02 00:30,,2026-12-01 23:30\r\n',
    );
    vi.unstubAllGlobals();
    click.mockRestore();
  });
});

describe('a picture in a story', () => {
  it('says each thing that is missing before anything is sent', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...session(), [api.story]: ok(story) });
    openConsole(storyPage);

    await user.click(await screen.findByRole('button', { name: 'Add a picture' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a picture' });
    await user.click(within(dialog).getByRole('button', { name: 'Add picture' }));

    const problems = await within(dialog).findByRole('alert');
    expect(problems.textContent).toContain('Choose a picture.');
    expect(problems.textContent).toContain('Say in words what the picture shows.');
    expect(problems.textContent).toContain('Choose why you may use this picture.');
    expect(problems.textContent).toContain('Say whether anyone in the picture can be recognised.');
    await user.click(within(dialog).getByLabelText('Yes'));
    await user.click(within(dialog).getByRole('button', { name: 'Add picture' }));
    await waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toContain(
        engageRefusals.nameWhoIsShown,
      );
    });
    expect(sent.some(({ key }) => key === api.add)).toBe(false);
  });

  it('is added with what it shows and who agreed to be in it', async () => {
    const user = userEvent.setup();
    const uploads = stubUploads();
    const sent = stubApi({
      ...session(),
      [api.story]: ok(story),
      [api.add]: ok({ ...story, pictures: [picture] }),
    });
    openConsole(storyPage);

    await user.click(await screen.findByRole('button', { name: 'Add a picture' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a picture' });
    await user.upload(
      within(dialog).getByLabelText(/^Picture/),
      new File(['not really a picture'], 'boat.jpg', { type: 'image/jpeg' }),
    );
    expect(await within(dialog).findByText('boat.jpg is ready to add')).toBeTruthy();
    expect(uploads).toEqual(['POST /api/console/story-picture-files']);
    await user.type(
      within(dialog).getByLabelText(/^What the picture shows/),
      'Two people mending a boat',
    );
    await user.click(within(dialog).getByLabelText('Whoever owns it said we may use it'));
    await user.click(within(dialog).getByLabelText('Yes'));
    // Huw agreed to the words and not to a picture, so is not there to choose.
    expect(within(dialog).queryByLabelText('Huw Example')).toBeNull();
    await user.click(within(dialog).getByLabelText('Ffion Synthetic'));
    await user.click(within(dialog).getByRole('button', { name: 'Add picture' }));

    const shown = await screen.findByRole('img', { name: 'Two people mending a boat' });
    expect(shown.getAttribute('src')).toBe(`/api/console/stories/${STORY}/pictures/${PICTURE}`);
    expect(sent.find(({ key }) => key === api.add)?.body).toEqual({
      fileId: FILE,
      altText: 'Two people mending a boat',
      caption: '',
      credit: '',
      usageRight: 'permission',
      showsPeople: true,
      consentIds: [AGREED],
    });
  });

  it('comes off a published story after a question, and leaves its record', async () => {
    const user = userEvent.setup();
    const published = { ...story, state: 'published', publishedAt: stamp };
    stubApi({
      ...session(),
      [api.story]: ok({ ...published, pictures: [picture] }),
      [api.remove]: ok({ ...published, pictures: [{ ...picture, removedAt: stamp }] }),
    });
    openConsole(storyPage);

    await user.click(await screen.findByRole('button', { name: 'Take away picture 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take this picture away?' });
    expect(dialog.textContent).toContain('The story stays up.');
    await user.click(within(dialog).getByRole('button', { name: 'Take away' }));

    expect(await screen.findByText(/Its file is deleted\./)).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Two people mending a boat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a picture' })).toBeNull();
  });
});

describe('the public page', () => {
  const settings = {
    heading: 'What we fund',
    introduction: '',
    showStories: true,
    showAwards: true,
    showAmounts: true,
    includeIndividuals: false,
    awardsFrom: null as string | null,
  };
  const page = {
    id: null as string | null,
    settings,
    published: false,
    updatedAt: null as string | null,
    address: 'https://apply.example.org/northfield/what-we-fund',
    hasGrants: true,
    figures: { awards: 2, stories: 1, heldBack: 0 },
  };
  const award = {
    applicationId: AWARD,
    recipient: 'Harbour Choir',
    programme: 'Culture Fund',
    round: 'Autumn 2026',
    awardedOn: '2026-10-01',
    amountMinor: 500_000,
    currency: 'GBP',
    heldBack: null as { reason: string; at: string } | null,
  };
  const awards = ok({ awards: [award], total: 1, nextCursor: null });

  it('is saved, then published by somebody who has looked at it', async () => {
    const user = userEvent.setup();
    const kept = { ...page, id: uuid(30), updatedAt: stamp };
    const sent = stubApi({
      ...session(),
      [api.page]: ok(page),
      [api.awards]: awards,
      [api.save]: ok(kept),
      [api.publish]: ok({ ...kept, published: true }),
    });
    openConsole('/northfield/communications/public-page');

    expect(await heading('Public page')).toBeTruthy();
    expect(screen.getByText('Nobody outside can see this page yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish the page' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Publish the page' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish this page?' });
    await user.click(within(dialog).getByRole('button', { name: 'Publish the page' }));

    const link = await screen.findByRole('link', { name: page.address });
    expect(link.getAttribute('href')).toBe(page.address);
    expect(sent.find(({ key }) => key === api.save)?.body).toEqual(settings);
  });

  it('goes on from what publishing it left, unless a colleague had changed its words', async () => {
    const user = userEvent.setup();
    const copies = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));
    const at = (hour: string) => `2026-12-01T${hour}:00:00.000Z`;
    const read = { ...page, id: uuid(30), updatedAt: at('09') };
    let settings = read.settings;
    stubApi({
      ...session(),
      [api.page]: ok(read),
      [api.awards]: awards,
      [api.publish]: () => ok({ ...read, settings, published: true, updatedAt: at('10') }),
      'POST /console/public-page/unpublish': () => {
        settings = { ...settings, heading: 'What a colleague wrote' };
        return ok({ ...read, settings, updatedAt: at('11') });
      },
      [api.save]: ok({ ...read, updatedAt: at('12') }),
    });
    openConsole('/northfield/communications/public-page');

    const press = async (name: string) => {
      await user.click(await screen.findByRole('button', { name }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    };
    await press('Publish the page');
    await press('Take the page down');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(copies()).toEqual([at('10')]);
    });
  });

  it('keeps an award off with a reason that only staff see', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.page]: ok({ ...page, id: uuid(30), published: true }),
      [api.awards]: awards,
      [api.hold]: { status: 204 },
    });
    openConsole('/northfield/communications/public-page');

    await user.click(
      await screen.findByRole('button', {
        name: 'Keep off the page the award to Harbour Choir',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Keep the award to Harbour Choir off the page?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Keep it off' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Say why');
    expect(sent.some(({ key }) => key === api.hold)).toBe(false);
    await user.type(within(dialog).getByLabelText(/^Why/), 'They run a refuge.');
    await user.click(within(dialog).getByRole('button', { name: 'Keep it off' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.hold)?.body).toEqual({
        reason: 'They run a refuge.',
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('is not shown to someone who cannot manage it', async () => {
    stubApi({ ...session({ roles: ['reviewer'] }) });
    openConsole('/northfield/communications/public-page');

    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByLabelText('Heading')).toBeNull();
  });
});
