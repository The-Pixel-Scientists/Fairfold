// SPDX-License-Identifier: AGPL-3.0-or-later

import { defaultEmailTemplates, MAX_FILE_ROUNDS } from '@pixel-scientists/grants/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fileName } from '../../../../modules/grants/src/console/programme/ProgrammeFile.tsx';
import { problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, heading, manager, ok, programme, reads, round } from './fixtures.ts';

setUpConsoleTests();

const FILE = `GET /console/programmes/${programme.id}/file`;
const IMPORT = 'POST /console/programme-files';
const NEW_ID = '0f1e2d3c-4b5a-4968-8776-655443322110';

const template = ({ subject, body }: { subject: string; body: string }) => ({ subject, body });

const setUpFile = {
  format: 'programme-configuration',
  formatVersion: 1,
  programme: {
    title: programme.title,
    summary: programme.summary,
    description: programme.description,
  },
  emailTemplates: {
    accepted: template(defaultEmailTemplates.accepted),
    waitlisted: template(defaultEmailTemplates.waitlisted),
    declined: template(defaultEmailTemplates.declined),
  },
  rounds: [
    {
      round: {
        title: round.title,
        opensAt: round.opensAt,
        closesAt: round.closesAt,
        budget: round.budget,
        awardMinimum: round.awardMinimum,
        awardMaximum: round.awardMaximum,
        latePolicy: round.latePolicy,
      },
      stages: [{ name: 'Intake', reviewKind: 'assessment', criteria: [] }],
      applicationForm: null,
      monitoringForm: null,
    },
  ],
};

/** What the browser was asked to save. */
const saved: { name: string; blob: Blob }[] = [];

beforeEach(() => {
  saved.length = 0;
  const blobs = new Map<string, Blob>();
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test/${String(blobs.size)}`;
    blobs.set(url, blob);
    return url;
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);
    if (blob) saved.push({ name: this.download, blob });
  });
});

afterEach(() => {
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

const asFile = (content: unknown, name = 'set-up.json') =>
  new File([typeof content === 'string' ? content : JSON.stringify(content)], name, {
    type: 'application/json',
  });

describe('the set-up file name', () => {
  it('is the title in lower case with dashes, and never empty', () => {
    expect(fileName('Community Spaces Fund')).toBe('community-spaces-fund-set-up.json');
    expect(fileName('  Café & Co: 2027!  ')).toBe('cafe-co-2027-set-up.json');
    expect(fileName('***')).toBe('programme-set-up.json');
  });
});

describe('downloading a set-up', () => {
  const download = async (withCase = false, withValues = false) => {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Download set-up' }));
    const dialog = within(await screen.findByRole('dialog'));
    if (withCase) await user.click(dialog.getByRole('checkbox', { name: /business case/ }));
    if (withValues) await user.click(dialog.getByRole('checkbox', { name: /your own fields/ }));
    await user.click(dialog.getByRole('button', { name: 'Download' }));
  };

  it('saves the programme as a file named after it', async () => {
    stubApi({ ...manager(), ...reads, [FILE]: ok(setUpFile) });
    openConsole(`/northfield/programmes/${programme.id}`);
    await heading('Community Spaces Fund');

    await download();

    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(saved[0]?.name).toBe('community-spaces-fund-set-up.json');
    expect(JSON.parse(await (saved[0]?.blob.text() ?? Promise.resolve('')))).toEqual(setUpFile);
    expect(screen.queryByText(/any older rounds are not in it/)).toBeNull();
  });

  it('has the business case in it only when they say so', async () => {
    const asked = `${FILE}?case=true`;
    const sent = stubApi({
      ...manager(),
      ...reads,
      [FILE]: ok(setUpFile),
      [asked]: ok(setUpFile),
    });
    openConsole(`/northfield/programmes/${programme.id}`);
    await heading('Community Spaces Fund');

    await download(true);
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    // Asked afresh each time, so one file with it does not mean the next.
    await download();
    await waitFor(() => {
      expect(saved).toHaveLength(2);
    });
    expect(sent.map(({ key }) => key).filter((key) => key.startsWith(FILE))).toEqual([asked, FILE]);
  });

  it('has the answers in their own fields in it only when they say so', async () => {
    const asked = `${FILE}?values=true`;
    const sent = stubApi({ ...manager(), ...reads, [asked]: ok(setUpFile) });
    openConsole(`/northfield/programmes/${programme.id}`);
    await heading('Community Spaces Fund');

    await download(false, true);
    await waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    expect(sent.map(({ key }) => key).filter((key) => key.startsWith(FILE))).toEqual([asked]);
  });

  it('says that a full file leaves older rounds out', async () => {
    const [entry] = setUpFile.rounds;
    const rounds = Array.from({ length: MAX_FILE_ROUNDS }, () => entry);
    stubApi({ ...manager(), ...reads, [FILE]: ok({ ...setUpFile, rounds }) });
    openConsole(`/northfield/programmes/${programme.id}`);
    await heading('Community Spaces Fund');

    await download();

    const note = await screen.findByText('The set-up file has the newest 10 rounds');
    expect(note.closest('[role="status"]')?.textContent).toContain(
      'One file holds no more than that, so any older rounds are not in it.',
    );
    expect(saved).toHaveLength(1);
  });

  it('says why it could not', async () => {
    stubApi({ ...manager(), ...reads, [FILE]: problem(503, 'The service is busy.') });
    openConsole(`/northfield/programmes/${programme.id}`);
    await heading('Community Spaces Fund');

    await download();

    const alert = await screen.findByText('We could not download the set-up');
    expect(
      within(alert.parentElement as HTMLElement).getByText('The service is busy.'),
    ).toBeTruthy();
    expect(saved).toEqual([]);
  });
});

describe('importing a programme', () => {
  const choose = async (file: File) => {
    const user = userEvent.setup();
    await heading('Programmes');
    await user.upload(screen.getByLabelText('Programme set-up file to import'), file);
  };

  it('sends the file, then opens the new draft programme', async () => {
    const sent = stubApi({
      ...manager(),
      [api.programmes]: ok({ programmes: [] }),
      [IMPORT]: {
        status: 201,
        body: { id: NEW_ID, title: programme.title, rounds: 1, leftOut: [] },
      },
      [`GET /console/programmes/${NEW_ID}`]: ok({ ...programme, id: NEW_ID }),
      [`GET /console/programmes/${NEW_ID}/rounds`]: ok({ rounds: [] }),
      [`GET /console/programmes/${NEW_ID}/email-templates`]: reads[api.emails],
      [`GET /console/programmes/${NEW_ID}/history`]: reads[api.programmeHistory],
    });
    openConsole('/northfield/programmes');
    expect(await screen.findByRole('button', { name: 'Import a programme' })).toBeTruthy();

    await choose(asFile(setUpFile));

    await waitFor(() => {
      expect(window.location.pathname).toBe(`/northfield/programmes/${NEW_ID}`);
    });
    expect(sent.find(({ key }) => key === IMPORT)?.body).toEqual(setUpFile);
  });

  it('stays to say what it left out, with the way to the new programme', async () => {
    const leftOut = ['The flow of “Round one”: adding the label “Urgent”, on arrival in “Intake”.'];
    const sent = stubApi({
      ...manager(),
      [api.programmes]: ok({ programmes: [] }),
      [IMPORT]: { status: 201, body: { id: NEW_ID, title: 'Play', rounds: 1, leftOut } },
    });
    openConsole('/northfield/programmes');

    await choose(asFile(setUpFile));

    const item = await screen.findByText(leftOut[0] ?? '');
    const status = item.closest('[role="status"]') as HTMLElement;
    expect(within(status).getByRole('link', { name: 'Play' }).getAttribute('href')).toBe(
      `/northfield/programmes/${NEW_ID}`,
    );
    expect(window.location.pathname).toBe('/northfield/programmes');
    // The list is read again, with the new draft in it.
    await waitFor(() => {
      expect(sent.filter(({ key }) => key === api.programmes)).toHaveLength(2);
    });

    // Another file that is wrong takes the old list away.
    await choose(asFile('not json at all'));
    expect(await screen.findByText(/This file is not a programme set-up file/)).toBeTruthy();
    expect(screen.queryByText(leftOut[0] ?? '')).toBeNull();
  });

  it('refuses a file that is not a set-up file, and sends nothing', async () => {
    const sent = stubApi({ ...manager(), [api.programmes]: ok({ programmes: [] }) });
    openConsole('/northfield/programmes');

    await choose(asFile('not json at all'));
    expect(await screen.findByText(/This file is not a programme set-up file/)).toBeTruthy();

    await choose(asFile({ ...setUpFile, format: 'form-definition' }));
    expect(await screen.findByText(/This file is not a programme set-up file/)).toBeTruthy();
    expect(sent.some(({ key }) => key === IMPORT)).toBe(false);
  });

  it('shows what the server refused', async () => {
    stubApi({
      ...manager(),
      [api.programmes]: ok({ programmes: [] }),
      [IMPORT]: {
        status: 400,
        body: {
          type: 'about:blank',
          title: 'Problem',
          status: 400,
          detail: 'Check the details and try again.',
          errors: [{ field: 'body.opensAt', message: 'Enter a real date and time.' }],
          requestId: 'req_test',
        },
      },
    });
    openConsole('/northfield/programmes');

    await choose(asFile(setUpFile));

    expect(await screen.findByText('We could not import this file')).toBeTruthy();
    expect(screen.getByText('Enter a real date and time.')).toBeTruthy();
    expect(window.location.pathname).toBe('/northfield/programmes');
  });
});
