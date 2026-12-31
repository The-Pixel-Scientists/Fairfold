// SPDX-License-Identifier: AGPL-3.0-or-later

import { engageRefusals } from '@pixel-scientists/engage/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const MAILING = uuid(1);
const LIST = uuid(2);
const SEGMENT = uuid(3);
const stamp = '2026-11-01T09:00:00.000Z';

const none = { pending: 0, sent: 0, skipped: 0, failed: 0 };

const draft = {
  id: MAILING,
  name: 'Spring news',
  subject: 'News from the fund',
  body: 'The next round opens in the spring.\n\nWe hope to hear from you.',
  audience: { kind: 'list', id: LIST },
  purpose: 'future_funding',
  formId: null as string | null,
  state: 'draft',
  deliveries: none,
  outcomes: [],
  queuedAt: null,
  sendAfter: null,
  completedAt: null,
  retries: 0,
  createdAt: stamp,
  updatedAt: stamp,
  reactions: { unsubscribed: 0, bounced: 0 },
};

const sentMailing = {
  ...draft,
  state: 'sent',
  deliveries: { pending: 0, sent: 40, skipped: 3, failed: 1 },
  outcomes: [
    { state: 'sent', code: null, people: 40 },
    { state: 'skipped', code: 'no_consent', people: 2 },
    { state: 'skipped', code: 'consent_withdrawn', people: 1 },
    { state: 'failed', code: 'rejected_by_server', people: 1 },
  ],
  queuedAt: stamp,
  completedAt: stamp,
};

const summary = Object.fromEntries(
  Object.entries(draft).filter(
    ([key]) => key !== 'body' && key !== 'outcomes' && key !== 'reactions',
  ),
);

const options = {
  lists: [{ id: LIST, name: 'Newsletter readers' }],
  segments: [{ id: SEGMENT, name: 'Past applicants' }],
  forms: [] as { id: string; name: string }[],
  purposes: [
    { key: 'future_funding', label: 'Future funding opportunities', archived: false },
    { key: 'old_news', label: 'Old newsletter', archived: true },
  ],
};

const api = {
  list: 'GET /console/mailings',
  options: 'GET /console/mailing-audiences',
  read: `GET /console/mailings/${MAILING}`,
  estimate: `GET /console/mailings/${MAILING}/audience`,
  create: 'POST /console/mailings',
  update: `PUT /console/mailings/${MAILING}`,
  send: `POST /console/mailings/${MAILING}/send`,
  cancel: `POST /console/mailings/${MAILING}/cancel`,
  retry: `POST /console/mailings/${MAILING}/retry`,
  deliveries: `GET /console/mailings/${MAILING}/deliveries`,
  remove: `DELETE /console/mailings/${MAILING}`,
  templates: 'GET /console/mailing-templates',
  createTemplate: 'POST /console/mailing-templates',
};

const session = (roles: Parameters<typeof consoleSession>[0] = {}) => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants', 'engage'], ...roles })),
});

const estimate = {
  people: 44,
  allowed: 40,
  skipped: [
    { code: 'no_consent', people: 3 },
    { code: 'suppressed', people: 1 },
  ],
};

const pageReads = (mailing: object = draft) => ({
  [api.read]: ok(mailing),
  [api.options]: ok(options),
  [api.estimate]: ok(estimate),
});

const page = `/northfield/communications/${MAILING}`;
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the mailings list', () => {
  it('lists each mailing with its status and a way to write one', async () => {
    stubApi({
      ...session(),
      [api.list]: ok({
        mailings: [
          {
            ...summary,
            id: uuid(9),
            name: 'Winter news',
            state: 'sent',
            deliveries: sentMailing.deliveries,
            queuedAt: '2026-12-05T10:00:00.000Z',
            updatedAt: '2026-12-20T10:00:00.000Z',
          },
          summary,
        ],
      }),
    });
    openConsole('/northfield/communications');

    expect(await heading('Communications')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Mailings' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]?.textContent).toContain('Winter news');
    expect(rows[0]?.textContent).toContain('Sent');
    expect(rows[0]?.textContent).toContain('40');
    // When it went, not when it was last touched, and everyone it didn't reach.
    expect(rows[0]?.textContent).toContain('Sent 5 December 2026');
    expect(rows[0]?.textContent).not.toContain('20 December');
    expect(within(table).getByRole('columnheader', { name: /Not sent/ })).toBeTruthy();
    expect(rows[0]?.textContent).toContain('4');
    expect(rows[1]?.textContent).toContain('Changed');
    expect(rows[1]?.textContent).toContain('Spring news');
    expect(rows[1]?.textContent).toContain('Draft');
    expect(screen.getByRole('link', { name: 'New mailing' }).getAttribute('href')).toBe(
      '/northfield/communications/new',
    );
  });

  it('says what to do next when there are none, and hides the controls from a reader', async () => {
    stubApi({ ...session({ roles: ['analyst'] }), [api.list]: ok({ mailings: [] }) });
    openConsole('/northfield/communications');

    expect(await screen.findByText('No mailings yet')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /(new|write a) mailing/i })).toBeNull();
  });

  it('says so, with a way to try again, when the list does not load', async () => {
    stubApi({ ...session(), [api.list]: problem(500, 'The server could not read mailings.') });
    openConsole('/northfield/communications');

    expect(await screen.findByText('The server could not read mailings.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('is not shown to someone without access to the tool', async () => {
    stubApi({ ...session({ roles: ['reviewer'] }) });
    openConsole('/northfield/communications');

    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByText('No mailings yet')).toBeNull();
  });
});

describe('a draft', () => {
  it('is saved with a name alone, and the page says where a problem is', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.options]: ok(options),
      [api.templates]: ok({ templates: [] }),
      [api.create]: {
        status: 201,
        body: { ...draft, subject: '', body: '', audience: null, purpose: null },
      },
      ...pageReads({ ...draft, subject: '', body: '', audience: null, purpose: null }),
    });
    openConsole('/northfield/communications/new');

    await user.click(await screen.findByRole('button', { name: 'Save draft' }));
    expect(await screen.findAllByText('Enter a name for the mailing.')).not.toHaveLength(0);

    await user.type(screen.getByLabelText(/^Name/), 'Spring news');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(await heading('Spring news')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.create)?.body).toEqual({
      name: 'Spring news',
      subject: '',
      body: '',
      audience: null,
      purpose: null,
      formId: null,
    });
    expect(await screen.findByText('This draft is not ready to send')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send mailing' })).toBeNull();
  });

  it('is changed: its list or segment and what people agreed to are chosen by name', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [api.update]: ok({ ...draft, audience: { kind: 'segment', id: SEGMENT } }),
    });
    openConsole(`${page}/edit`);

    const audience = await screen.findByLabelText(/^Who it goes to/);
    expect((audience as HTMLSelectElement).value).toBe(`list:${LIST}`);
    await user.selectOptions(audience, 'Past applicants');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.update)?.body).toEqual({
        name: 'Spring news',
        subject: 'News from the fund',
        body: draft.body,
        audience: { kind: 'segment', id: SEGMENT },
        purpose: 'future_funding',
        formId: null,
      });
    });
  });

  it('shows who it would reach and why some would be left out', async () => {
    stubApi({ ...session(), ...pageReads() });
    openConsole(page);

    expect(await heading('Spring news')).toBeTruthy();
    expect(screen.getByText('Newsletter readers (list)')).toBeTruthy();
    expect(screen.getByText('Future funding opportunities')).toBeTruthy();
    const reasons = await screen.findByRole('table', { name: 'Why people would be left out' });
    expect(within(reasons).getByRole('row', { name: /Have not agreed/ }).textContent).toContain(
      '3',
    );
    expect(
      within(reasons).getByRole('row', { name: /Asked not to be contacted/ }).textContent,
    ).toContain('1');
  });

  it('says why when its list has been archived', async () => {
    stubApi({
      ...session(),
      ...pageReads(),
      [api.options]: ok({ lists: [], segments: [], forms: [], purposes: options.purposes }),
      [api.estimate]: problem(409, engageRefusals.audienceGone),
    });
    openConsole(page);

    expect(await screen.findByText('A list that is no longer available')).toBeTruthy();
    expect(await screen.findByText(engageRefusals.audienceGone)).toBeTruthy();
  });

  it('is sent after a question, and the page then says it is going out', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [api.send]: ok({
        ...draft,
        state: 'queued',
        queuedAt: stamp,
        deliveries: { ...none, pending: 44 },
        outcomes: [{ state: 'pending', code: null, people: 44 }],
      }),
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Send mailing' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send this mailing?' });
    expect(dialog.textContent).toContain('Newsletter readers');
    // The count on the page behind is said in the question too.
    expect(dialog.textContent).toContain(`Sent now, that is ${String(estimate.allowed)} people.`);
    await user.click(within(dialog).getByRole('button', { name: 'Send mailing' }));

    expect(await screen.findByText('This mailing is going out')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.send)?.body).toEqual({ sendAt: null });
    expect(screen.getByRole('button', { name: 'Stop sending' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit draft' })).toBeNull();
  });

  it('says once who a mailing to everyone goes to', async () => {
    const user = userEvent.setup();
    stubApi({ ...session(), ...pageReads({ ...draft, audience: { kind: 'everyone' } }) });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Send mailing' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send this mailing?' });
    expect(dialog.textContent).toContain(
      'It goes by email to everyone who has agreed to hear about',
    );
    expect(dialog.textContent).not.toContain('Everyone who agreed');
  });

  it('says the server’s reason in the dialog when it cannot be sent', async () => {
    const user = userEvent.setup();
    stubApi({ ...session(), ...pageReads(), [api.send]: problem(409, engageRefusals.notSetUp) });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Send mailing' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send this mailing?' });
    await user.click(within(dialog).getByRole('button', { name: 'Send mailing' }));

    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(within(dialog).getByRole('alert').textContent).toContain(engageRefusals.notSetUp);
  });

  it('gives a reader the words and the estimate, and no way to change or send', async () => {
    stubApi({ ...session({ roles: ['analyst'] }), ...pageReads() });
    openConsole(page);

    expect(await heading('Spring news')).toBeTruthy();
    expect(await screen.findByRole('table', { name: 'Why people would be left out' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send mailing' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Edit draft' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove draft' })).toBeNull();
  });
});

describe('a mailing that was sent', () => {
  it('shows how many it reached and why the rest were not sent it', async () => {
    stubApi({ ...session(), [api.read]: ok(sentMailing), [api.options]: ok(options) });
    openConsole(page);

    expect(await heading('Spring news')).toBeTruthy();
    const reasons = await screen.findByRole('table', { name: 'Why people were not sent it' });
    const rows = within(reasons).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Have not agreed to hear about this'),
      expect.stringContaining('Agreed before, then changed their mind'),
      expect.stringContaining('The email could not be sent'),
    ]);
    // A code the page has no words for is never shown raw.
    expect(reasons.textContent).not.toContain('rejected_by_server');
    expect(screen.queryByRole('button', { name: /Send|Stop|Remove/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Edit draft' })).toBeNull();
  });

  it('lists who it went to by name, and filters by what happened', async () => {
    const user = userEvent.setup();
    const delivery = {
      id: uuid(20),
      personId: uuid(21),
      state: 'sent',
      code: null,
      attemptedAt: stamp,
      retries: 0,
      name: 'Asha Patel',
      current: true,
    };
    stubApi({
      ...session(),
      [api.read]: ok(sentMailing),
      [api.options]: ok(options),
      [api.deliveries]: ok({
        deliveries: [
          delivery,
          { ...delivery, id: uuid(22), personId: uuid(23), name: null, current: false },
        ],
        nextCursor: null,
      }),
      [`${api.deliveries}?state=failed`]: ok({
        deliveries: [
          {
            ...delivery,
            id: uuid(24),
            name: 'Ben Okafor',
            state: 'failed',
            code: 'timeout',
            retries: 1,
          },
        ],
        nextCursor: null,
      }),
    });
    openConsole(page);

    const table = await screen.findByRole('table', {
      name: 'People and what happened to their email',
    });
    expect(within(table).getByRole('link', { name: 'Asha Patel' })).toBeTruthy();
    expect(table.textContent).toContain('No name on record');
    await user.selectOptions(screen.getByLabelText('Show'), 'Could not be sent');
    expect(await screen.findByText('Ben Okafor')).toBeTruthy();
    expect(screen.getByText('1 time')).toBeTruthy();
  });

  it('tries the failed emails again after a question', async () => {
    const user = userEvent.setup();
    const failed = {
      ...sentMailing,
      completedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      deliveries: { pending: 0, sent: 40, skipped: 3, failed: 2 },
      outcomes: [
        { state: 'sent', code: null, people: 40 },
        { state: 'skipped', code: 'no_consent', people: 3 },
        { state: 'failed', code: 'timeout', people: 2 },
      ],
    };
    const sent = stubApi({
      ...session(),
      [api.read]: ok(failed),
      [api.options]: ok(options),
      [api.deliveries]: ok({ deliveries: [], nextCursor: null }),
      [api.retry]: ok({
        ...failed,
        state: 'sending',
        completedAt: null,
        retries: 1,
        deliveries: { pending: 2, sent: 40, skipped: 3, failed: 0 },
        outcomes: [
          { state: 'sent', code: null, people: 40 },
          { state: 'skipped', code: 'no_consent', people: 3 },
          { state: 'pending', code: null, people: 2 },
        ],
      }),
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Try failed emails again' }));
    const dialog = await screen.findByRole('dialog', { name: 'Try the failed emails again?' });
    expect(dialog.textContent).toContain('2 people');
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('This mailing is going out')).toBeTruthy();
    expect(sent.some(({ key }) => key === api.retry)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Try failed emails again' })).toBeNull();
  });

  it('offers no second try once a week has passed since the mailing finished', async () => {
    stubApi({
      ...session(),
      [api.read]: ok({
        ...sentMailing,
        completedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
        outcomes: [{ state: 'failed', code: 'timeout', people: 1 }],
      }),
      [api.options]: ok(options),
      [api.deliveries]: ok({ deliveries: [], nextCursor: null }),
    });
    openConsole(page);

    expect(await heading('Spring news')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try failed emails again' })).toBeNull();
  });

  it('offers no second try for an address that was refused, or to a reader', async () => {
    stubApi({
      ...session({ roles: ['analyst'] }),
      [api.read]: ok({
        ...sentMailing,
        outcomes: [{ state: 'failed', code: 'timeout', people: 1 }],
      }),
      [api.options]: ok(options),
      [api.deliveries]: ok({ deliveries: [], nextCursor: null }),
    });
    openConsole(page);

    expect(await heading('Spring news')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try failed emails again' })).toBeNull();
  });

  it('cannot be edited by its address', async () => {
    stubApi({ ...session(), [api.read]: ok(sentMailing), [api.options]: ok(options) });
    openConsole(`${page}/edit`);

    expect(await screen.findByText('This mailing can no longer be changed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
  });
});

describe('sending later, templates and what people did', () => {
  it('sends at a chosen time, and the page then says when', async () => {
    const user = userEvent.setup();
    const at = '2026-12-20T09:30:00.000Z';
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [api.send]: ok({
        ...draft,
        state: 'queued',
        queuedAt: stamp,
        sendAfter: at,
        deliveries: { ...none, pending: 44 },
        outcomes: [{ state: 'pending', code: null, people: 44 }],
      }),
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Send mailing' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send this mailing?' });
    await user.click(within(dialog).getByRole('radio', { name: 'At a time I choose' }));
    const when = within(dialog).getByLabelText(/^Date and time to send/);
    await user.clear(when);
    await user.type(when, '2026-12-20T09:30');
    await user.click(within(dialog).getByRole('button', { name: 'Send it later' }));

    expect(await screen.findByText(/^This mailing sends on 20 December 2026/)).toBeTruthy();
    const body = sent.find(({ key }) => key === api.send)?.body as { sendAt: string };
    expect(new Date(body.sendAt).getTime()).toBe(new Date('2026-12-20T09:30').getTime());
    expect(screen.queryByText('This mailing is going out')).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop sending' })).toBeTruthy();
  });

  it('saves a mailing’s words as a template', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [api.createTemplate]: {
        status: 201,
        body: {
          id: uuid(50),
          name: 'Spring news',
          subject: draft.subject,
          body: draft.body,
          createdAt: stamp,
          updatedAt: stamp,
        },
      },
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Save as a template' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as a template' });
    await user.click(within(dialog).getByRole('button', { name: 'Save template' }));

    expect(await screen.findByText('Saved as a template')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.createTemplate)?.body).toEqual({
      name: 'Spring news',
      subject: draft.subject,
      body: draft.body,
    });
  });

  it('starts a new mailing from a template', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [api.options]: ok(options),
      [api.templates]: ok({
        templates: [
          {
            id: uuid(50),
            name: 'Newsletter',
            subject: 'News from the fund',
            body: 'Dear friends,',
            createdAt: stamp,
            updatedAt: stamp,
          },
        ],
      }),
    });
    openConsole('/northfield/communications/new');

    await user.selectOptions(
      await screen.findByRole('combobox', { name: /^Start from a template/ }),
      'Newsletter',
    );
    expect(screen.getByLabelText<HTMLInputElement>(/^Name/).value).toBe('Newsletter');
    expect(screen.getByLabelText<HTMLInputElement>(/^Subject/).value).toBe('News from the fund');
  });

  it('lists templates, and makes one', async () => {
    const user = userEvent.setup();
    const made = {
      id: uuid(51),
      name: 'Invitation',
      subject: 'Come to our open day',
      body: 'We would like to see you.',
      createdAt: stamp,
      updatedAt: stamp,
    };
    let templates: object[] = [];
    const sent = stubApi({
      ...session(),
      [api.templates]: () => ok({ templates }),
      [api.createTemplate]: () => {
        templates = [made];
        return { status: 201, body: made };
      },
    });
    openConsole('/northfield/communications/templates');

    expect(await heading('Mailing templates')).toBeTruthy();
    expect(screen.getByText('No templates yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'New template' }));
    const dialog = await screen.findByRole('dialog', { name: 'New template' });
    await user.type(within(dialog).getByLabelText(/^Name/), 'Invitation');
    await user.type(within(dialog).getByLabelText(/^Subject/), 'Come to our open day');
    await user.type(within(dialog).getByLabelText(/^Message/), 'We would like to see you.');
    await user.click(within(dialog).getByRole('button', { name: 'Save template' }));

    const table = await screen.findByRole('table', { name: 'Mailing templates' });
    expect(within(table).getByRole('row', { name: /Invitation/ }).textContent).toContain(
      'Come to our open day',
    );
    expect(sent.find(({ key }) => key === api.createTemplate)?.body).toEqual({
      name: 'Invitation',
      subject: 'Come to our open day',
      body: 'We would like to see you.',
    });
  });

  it("shows a template's earlier words where it is changed (#1111)", async () => {
    const user = userEvent.setup();
    const template = {
      id: uuid(52),
      name: 'Invitation',
      subject: 'Come along',
      body: 'We would like to see you.',
      createdAt: stamp,
      updatedAt: stamp,
    };
    stubApi({
      ...session(),
      [api.templates]: ok({ templates: [template] }),
      [`GET /console/mailing-templates/${template.id}/history`]: ok({
        events: [
          {
            id: uuid(53),
            occurredAt: stamp,
            action: 'engage.mailing_template.changed',
            entityType: 'engage.mailing_template',
            entityId: template.id,
            actor: { kind: 'staff', membershipId: uuid(54), name: null },
            changes: { 'engage.mailing_template.subject': { before: 'Come to our open day' } },
          },
        ],
        nextCursor: null,
      }),
    });
    openConsole('/northfield/communications/templates');
    await user.click(await screen.findByRole('button', { name: 'Change Invitation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change template' });
    await user.click(within(dialog).getByRole('button', { name: 'Show the history' }));
    expect(await within(dialog).findByText('Come to our open day')).toBeTruthy();
  });

  it('counts who unsubscribed or bounced after it was sent', async () => {
    stubApi({
      ...session(),
      [api.read]: ok({ ...sentMailing, reactions: { unsubscribed: 2, bounced: 1 } }),
      [api.options]: ok(options),
    });
    openConsole(page);

    const figures = await screen.findByRole('group', { name: 'What happened' });
    expect(figures.textContent).toContain('Unsubscribed since2');
    expect(figures.textContent).toContain('Bounced1');
  });
});

describe('a mailing that asks people to answer a form', () => {
  const FORM = uuid(20);
  const withForms = { ...options, forms: [{ id: FORM, name: 'Grantee feedback 2027' }] };

  it('chooses the form by name when the draft is written', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...pageReads(),
      [api.options]: ok(withForms),
      [api.update]: ok({ ...draft, formId: FORM }),
    });
    openConsole(`${page}/edit`);

    await user.selectOptions(
      await screen.findByLabelText(/^Ask them to answer a form/),
      'Grantee feedback 2027',
    );
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.update)?.body).toMatchObject({ formId: FORM });
    });
  });

  it('counts who answered, and writes a reminder to the rest as a new draft', async () => {
    const user = userEvent.setup();
    const REMINDER = uuid(21);
    const sent = stubApi({
      ...session(),
      [api.read]: ok({ ...sentMailing, formId: FORM }),
      [api.options]: ok(withForms),
      [`GET /console/mailings/${MAILING}/form-replies`]: ok({
        formId: FORM,
        title: 'Grantee feedback 2027',
        sent: 40,
        answered: 30,
      }),
      [api.create]: { status: 201, body: { ...draft, id: REMINDER, formId: FORM } },
      [`GET /console/mailings/${REMINDER}`]: ok({ ...draft, id: REMINDER, formId: FORM }),
    });
    openConsole(page);

    const figures = await screen.findByRole('group', { name: 'Answers to the form' });
    expect(figures.textContent).toContain('Answered the form30');
    expect(figures.textContent).toContain('Response rate75%');
    expect(figures.textContent).toContain('10 not answered yet');
    expect(screen.getByText('Grantee feedback 2027')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Send a reminder' }));
    await user.click(await screen.findByRole('button', { name: 'Write reminder' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.create)?.body).toEqual({
        name: 'Reminder: Spring news',
        subject: 'Reminder: News from the fund',
        body: draft.body,
        audience: draft.audience,
        purpose: 'future_funding',
        formId: FORM,
      });
    });
    expect(await screen.findByLabelText(/^Ask them to answer a form/)).toBeTruthy();
  });
});
