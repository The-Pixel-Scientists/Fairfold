// SPDX-License-Identifier: AGPL-3.0-or-later

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Dialog } from '../dialog/Dialog.tsx';
import { useLoad, WhenLoaded } from './useLoad.tsx';

class Refused extends Error {
  readonly status = 503;
  readonly detail = 'The service is busy. Try again in a minute.';
  readonly errors = [];
}

function Example({ load, id }: { load: (id: string) => Promise<string>; id: string }) {
  const { state, retry } = useLoad(load, id);
  return (
    <WhenLoaded state={state} label="Loading the programme" retry={retry}>
      {(name) => <p>Programme {name}</p>}
    </WhenLoaded>
  );
}

describe('useLoad and WhenLoaded', () => {
  it('says what is loading, then shows the page', async () => {
    let finish: (name: string) => void = () => undefined;
    const load = () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      });
    render(<Example load={load} id="a" />);

    expect(screen.getByRole('status').textContent).toContain('Loading the programme');
    finish('Community Spaces Fund');

    expect(await screen.findByText('Programme Community Spaces Fund')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('gives the words of a failed call and reads again when asked', async () => {
    const user = userEvent.setup();
    let reads = 0;
    const load = () => {
      reads += 1;
      return reads === 1 ? Promise.reject(new Refused()) : Promise.resolve('Spring round');
    };
    render(<Example load={load} id="a" />);

    expect(await screen.findByText('We could not load this page')).toBeTruthy();
    expect(screen.getByText('The service is busy. Try again in a minute.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Programme Spring round')).toBeTruthy();
    expect(reads).toBe(2);
  });

  it('can be closed in a dialog while it loads and where it fails (#1208)', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    let fail: (error: Error) => void = () => undefined;
    const load = () =>
      new Promise<string>((_, reject) => {
        fail = reject;
      });
    render(
      <Dialog open onOpenChange={onOpenChange} title="Scores">
        <Example load={load} id="a" />
      </Dialog>,
    );
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    fail(new Refused());
    await screen.findByRole('button', { name: 'Try again' });
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('reads again behind what is shown, and keeps it where that fails (#1209)', async () => {
    const user = userEvent.setup();
    const answers = [
      () => Promise.resolve('Live'),
      () => Promise.resolve('Withdrawn'),
      () => Promise.reject(new Refused()),
    ];
    let reads = 0;
    const load = () => answers[reads++]?.() ?? Promise.resolve('');
    function Changing() {
      const { state, retry, refresh } = useLoad(load);
      return (
        <WhenLoaded state={state} label="Loading the grant" retry={retry}>
          {(status) => <button onClick={refresh}>{status}</button>}
        </WhenLoaded>
      );
    }
    render(<Changing />);
    await user.click(await screen.findByRole('button', { name: 'Live' }));
    await user.click(await screen.findByRole('button', { name: 'Withdrawn' }));
    await waitFor(() => {
      expect(reads).toBe(3);
    });
    expect(screen.getByRole('button', { name: 'Withdrawn' })).toBeTruthy();
    expect(screen.queryByText('We could not load this page')).toBeNull();
  });

  it('gives a plain message for a failure that is not from the API', async () => {
    render(<Example load={() => Promise.reject(new TypeError('x is undefined'))} id="a" />);

    expect(await screen.findByText('Something went wrong. Try again.')).toBeTruthy();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it('reads again when the key changes, with the new key', async () => {
    const asked: string[] = [];
    const load = (id: string) => {
      asked.push(id);
      return Promise.resolve(`number ${id}`);
    };
    const { rerender } = render(<Example load={load} id="1" />);
    await screen.findByText('Programme number 1');

    rerender(<Example load={load} id="2" />);

    expect(await screen.findByText('Programme number 2')).toBeTruthy();
    expect(asked).toEqual(['1', '2']);
  });

  const refuse = () => Promise.reject(new Refused());
  const headings = (level: number) =>
    screen.getAllByRole('heading', { level }).map((heading) => heading.textContent);

  it('gives a failed record page a main heading, since the record would have brought it', async () => {
    render(
      <main>
        <Example load={refuse} id="a" />
      </main>,
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'We could not load this page' }),
    ).toBeTruthy();
  });

  it('keeps the failure under the heading of a page that has its own', async () => {
    render(
      <main>
        <h1>Payments ledger</h1>
        <Example load={refuse} id="a" />
      </main>,
    );

    expect(
      await screen.findByRole('heading', { level: 2, name: 'We could not load this page' }),
    ).toBeTruthy();
    expect(headings(1)).toEqual(['Payments ledger']);
  });

  it('gives one main heading when two parts of a page fail', async () => {
    render(
      <main>
        <Example load={refuse} id="a" />
        <Example load={refuse} id="b" />
      </main>,
    );

    await waitFor(() => {
      expect(headings(1)).toEqual(['We could not load this page']);
    });
    expect(headings(2)).toEqual(['We could not load this page']);
  });

  it('steps down when the page heading arrives after the failure', async () => {
    const { rerender } = render(
      <main>
        <Example key="part" load={refuse} id="a" />
      </main>,
    );
    await screen.findByRole('heading', { level: 1, name: 'We could not load this page' });

    rerender(
      <main>
        <h1>Payments ledger</h1>
        <Example key="part" load={refuse} id="a" />
      </main>,
    );

    await waitFor(() => {
      expect(headings(1)).toEqual(['Payments ledger']);
    });
  });
});
