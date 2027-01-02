// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

import { SessionProvider } from '../../index.ts';
import { DropEmail } from './DropEmail.tsx';
import type { EmailToRead } from './DropEmail.tsx';
import { pastedEmail } from './write.ts';

const eml = (name = 'Synthetic subject about Ada.eml') => new File(['From: a@example.org'], name);

function open() {
  const read: EmailToRead[] = [];
  render(
    <SessionProvider
      load={() =>
        Promise.resolve({
          mfa: 'not_required',
          expiresAt: '2027-12-25T09:00:00.000Z',
          user: { email: 'ada@example.org' },
          permissions: [],
          activeMembership: null,
          memberships: [],
          timeZone: 'Europe/London',
        })
      }
      signOut={() => Promise.resolve()}
    >
      <p>Something else on the page</p>
      <DropEmail prompt="Drop it here">
        {(email) => {
          if (!read.some(({ key }) => key === email.key)) read.push(email);
          return (
            <button type="button" onClick={email.next}>
              Done with {email.place ?? 'it'}
            </button>
          );
        }}
      </DropEmail>
    </SessionProvider>,
  );
  return read;
}

/** A drag as a browser gives it, with files or only the types and words a program sets. */
const drag = (files: readonly File[], words: Readonly<Record<string, string>> = {}) => ({
  dataTransfer: {
    files,
    types: files.length > 0 ? ['Files'] : Object.keys(words),
    getData: (type: string) => words[type] ?? '',
    dropEffect: 'none',
  },
});
const elsewhere = () => screen.getByText('Something else on the page');

describe('DropEmail', () => {
  it('takes an email dropped anywhere on the page, under a name that says nothing', async () => {
    const read = open();
    fireEvent.dragOver(elsewhere(), drag([eml()]));
    expect(screen.getByText('Drop it here')).toBeTruthy();
    fireEvent.drop(elsewhere(), drag([eml()]));

    expect(await screen.findByRole('button', { name: 'Done with it' })).toBeTruthy();
    expect(screen.queryByText('Drop it here')).toBeNull();
    expect(read.map(({ file }) => file.name)).toEqual(['email.eml']);
    expect(await read[0]?.file.text()).toBe('From: a@example.org');
  });

  it('takes several one after another, and no more until they are done', async () => {
    const user = userEvent.setup();
    const read = open();
    await user.upload(screen.getByLabelText('Add an email'), [eml(), eml('two.MSG')]);
    fireEvent.drop(elsewhere(), drag([eml()]));
    await user.click(await screen.findByRole('button', { name: 'Done with 1 of 2' }));
    await user.click(await screen.findByRole('button', { name: 'Done with 2 of 2' }));

    expect(screen.queryByRole('button', { name: /^Done/ })).toBeNull();
    expect(read.map(({ file }) => file.name)).toEqual(['email.eml', 'email.msg']);
  });

  it('takes one dropped the moment it is on the page', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    const host = document.body.appendChild(document.createElement('div'));
    const left = new Promise<boolean>((resolve) => {
      const seen = new MutationObserver(() => {
        seen.disconnect();
        resolve(fireEvent.drop(document.body, drag([eml()])));
      });
      seen.observe(host, { childList: true });
    });
    const root = createRoot(host);
    root.render(<DropEmail prompt="Drop it here">{() => null}</DropEmail>);

    // False when the page took it, so that the browser does not open the file.
    expect(await left).toBe(false);
    root.unmount();
    host.remove();
    vi.unstubAllGlobals();
  });

  it('refuses a file that is not an email, one that is too large, and an empty one', () => {
    const read = open();
    fireEvent.drop(elsewhere(), drag([new File(['x'], 'plan.pdf')]));
    expect(screen.getByRole('alert').textContent).toContain('That is not an email');

    const large = eml();
    Object.defineProperty(large, 'size', { value: 11 * 1024 * 1024 });
    fireEvent.drop(elsewhere(), drag([large]));
    expect(screen.getByRole('alert').textContent).toContain('up to 10 MB');

    fireEvent.drop(elsewhere(), drag([new File([], 'The roof.eml')]));
    expect(screen.getByRole('alert').textContent).toContain('an empty file');
    expect(read).toEqual([]);
  });

  it.each([
    ['new Outlook', { multimaillistmessagerows: '{}' }, /New Outlook.*Save as or Download/],
    ['Mail on a Mac', { 'text/uri-list': 'message:%3Cx@example.org%3E' }, /desktop first/],
    ['Gmail', { 'text/uri-list': 'https://mail.google.com/mail/u/0/' }, /Download message/],
    [
      'Thunderbird',
      { 'text/uri-list': 'mailbox-message://nobody@Local%20Folders/Inbox#1' },
      /More, then Save as/,
    ],
    ['a link', { 'text/uri-list': 'https://example.org/' }, /not an email/],
  ])('says what to do when %s hands over no file', (_program, words, said) => {
    const read = open();
    fireEvent.drop(elsewhere(), drag([], words));
    expect(screen.getByRole('alert').textContent).toMatch(said);
    expect(read).toEqual([]);
  });

  it('leaves alone a drag that starts on the page, words, and what another part takes', () => {
    const read = open();
    const words = drag([], { 'text/plain': 'some words' });
    expect(fireEvent.drop(elsewhere(), words)).toBe(true);

    fireEvent.dragStart(elsewhere());
    fireEvent.dragOver(elsewhere(), drag([], { 'text/uri-list': 'https://example.org/' }));
    expect(screen.queryByText('Drop it here')).toBeNull();
    fireEvent.dragEnd(elsewhere());

    elsewhere().addEventListener('drop', (event) => {
      event.preventDefault();
    });
    fireEvent.drop(elsewhere(), drag([eml()]));
    expect(read).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes a file copied and pasted, and the words of an email', async () => {
    const user = userEvent.setup();
    const read = open();
    fireEvent.paste(elsewhere(), { clipboardData: { files: [eml()] } });
    await user.click(await screen.findByRole('button', { name: 'Done with it' }));

    await user.click(screen.getByRole('button', { name: 'Paste one instead' }));
    await user.click(await screen.findByRole('button', { name: 'Read it' }));
    expect((await screen.findAllByText(/Enter an email address, such as/)).length).toBeTruthy();
    await user.type(screen.getByLabelText('Who sent it'), 'Sam@Example.org');
    fireEvent.change(screen.getByLabelText('When it was sent'), {
      target: { value: '2026-07-01T09:30' },
    });
    await user.type(screen.getByLabelText('What it says'), 'Could we meet?');
    await user.click(screen.getByRole('button', { name: 'Read it' }));

    expect(await screen.findByRole('button', { name: 'Done with it' })).toBeTruthy();
    const words = await read[1]?.file.text();
    expect(words).toContain('From: <sam@example.org>');
    expect(words).toContain('Date: Wed, 01 Jul 2026 08:30:00 GMT');
    expect(words).toContain(btoa('Could we meet?'));
  });
});

describe('an email made from pasted words', () => {
  it('keeps every word out of its headers', async () => {
    const text = await pastedEmail({
      from: 'sam@example.org',
      to: ['ada@example.org', 'tom@example.org'],
      subject: 'Café\r\nBcc: somebody@example.org and a subject long enough to fold',
      sentAt: new Date('2026-07-01T08:30:00Z'),
      body: 'Bcc: nobody\r\n\r\nCafé at two',
    }).text();
    const [headers = '', body = ''] = text.split('\r\n\r\n');
    expect(headers).not.toContain('Bcc');
    expect(headers.split('\r\n').every((line) => line.length <= 78)).toBe(true);
    expect(headers).toContain('To: <ada@example.org>,\r\n <tom@example.org>');
    const decoded = Uint8Array.from(atob(body.replaceAll('\r\n', '')), (c) => c.charCodeAt(0));
    expect(new TextDecoder().decode(decoded)).toBe('Bcc: nobody\r\n\r\nCafé at two');
  });
});
