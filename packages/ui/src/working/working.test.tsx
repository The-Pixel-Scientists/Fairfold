// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useSubmit } from '../auth/useSubmit.ts';

import { FormField, Input } from '../FormField.tsx';
import { Router } from '../router/index.ts';
import { SessionProvider } from '../session/index.ts';
import type { SessionData } from '../session/index.ts';
import { TodoList } from '../tool/TodoList.tsx';
import {
  ConfirmButton,
  FormDialog,
  PagedToolbar,
  Pager,
  PartyField,
  SaidNotice,
  useAction,
  usePagedList,
  useStepUp,
} from './index.ts';
import type { FoundParty } from './index.ts';

const STEP_UP_NEEDED = 'Confirm it is you again, then try again.';

const northfield = {
  id: '00000000-0000-4000-8000-000000000900',
  tenant: { slug: 'northfield', name: 'Northfield Foundation' },
};
const session: SessionData = {
  mfa: 'complete',
  expiresAt: '2099-01-01T00:00:00.000Z',
  user: { email: 'ada@example.org' },
  permissions: ['party.records.read'],
  activeMembership: northfield,
  memberships: [northfield],
};

/** The shape of the domain package's problem, as a call to the API throws it. */
const refusal = (status: number, detail: string) =>
  Object.assign(new Error(detail), { status, detail, errors: [] });

function show(Page: () => React.JSX.Element, path = '/things') {
  window.history.replaceState(null, '', path);
  render(
    <SessionProvider load={() => Promise.resolve(session)} signOut={() => Promise.resolve()}>
      <Router routes={[{ path: '/things', title: 'Things', component: Page }]} />
    </SessionProvider>,
  );
}

Element.prototype.scrollIntoView = () => undefined;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('useAction', () => {
  function page(action: () => Promise<string>) {
    return function Page() {
      const { run, said } = useAction();
      return (
        <>
          {said}
          <button type="button" onClick={() => void run(action, (name) => `${name} closed.`)}>
            Close
          </button>
        </>
      );
    };
  }

  it('says what was done politely, and what went wrong at once', async () => {
    const answers = [
      () => Promise.reject(refusal(409, 'Settle the move first.')),
      () => Promise.reject(new TypeError('A mistake in our code.')),
      () => Promise.resolve('Coast fund'),
    ];
    show(page(() => (answers.shift() ?? (() => Promise.resolve('')))()));
    const close = await screen.findByRole('button', { name: 'Close' });
    await userEvent.click(close);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Settle the move first.');
    // A notice with its mark, not a bare line that is easy to miss.
    expect(alert.querySelector('[data-part="notice"]')?.getAttribute('data-tone')).toBe('danger');
    await userEvent.click(close);
    expect(await screen.findByText('Something went wrong. Try again.')).toBeTruthy();
    await userEvent.click(close);
    const done = await screen.findByText('Coast fund closed.');
    expect(done.closest('[role="status"]')?.textContent).toBe('Coast fund closed.');
    expect(done.closest('[data-part="notice"]')?.getAttribute('data-tone')).toBe('success');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SaidNotice', () => {
  it('keeps its polite region on the page, and fills it with a notice with a tick', () => {
    const { container, rerender } = render(<SaidNotice>{''}</SaidNotice>);
    const region = container.querySelector('[role="status"]');
    expect(region?.textContent).toBe('');
    expect(region?.childElementCount).toBe(0);
    rerender(<SaidNotice>Their grade is changed.</SaidNotice>);
    // The same region, so a screen reader hears the words arrive.
    expect(container.querySelector('[role="status"]')).toBe(region);
    expect(region?.textContent).toBe('Their grade is changed.');
    expect(region?.querySelector('[data-part="notice"]')?.getAttribute('data-tone')).toBe(
      'success',
    );
  });

  it('can take focus where the page asks, and hold a link to what was made', () => {
    const ref = createRef<HTMLElement>();
    render(
      <SaidNotice ref={ref} link={<a href="/emails/1">The roof</a>}>
        Email filed.
      </SaidNotice>,
    );
    ref.current?.focus();
    expect(document.activeElement).toBe(screen.getByRole('status'));
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
    expect(within(screen.getByRole('status')).getByRole('link', { name: 'The roof' })).toBeTruthy();
  });

  it('brings words that arrive off screen into view, without taking focus, and leaves the page alone when they can be seen', async () => {
    const scroll = vi.fn();
    const before = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Element.prototype.scrollIntoView = scroll;
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    try {
      // The button was far down a long list: the notice is above what the window shows.
      rect.mockReturnValue({ top: -500, bottom: -450, height: 50 } as DOMRect);
      const { rerender } = render(<SaidNotice>{''}</SaidNotice>);
      rerender(<SaidNotice>Payment cancelled.</SaidNotice>);
      await waitFor(() => {
        expect(scroll).toHaveBeenCalledTimes(1);
      });
      expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }));
      expect(document.activeElement).toBe(document.body);

      rect.mockReturnValue({ top: 20, bottom: 70, height: 50 } as DOMRect);
      rerender(<SaidNotice>Another payment cancelled.</SaidNotice>);
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      rect.mockRestore();
      if (before === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      else Object.defineProperty(Element.prototype, 'scrollIntoView', before);
    }
  });
});

describe('useStepUp', () => {
  it('does nothing when the member cancels the confirmation', async () => {
    const { ProblemError } = await import('@pixel-scientists/domain/api');
    const action = vi.fn(() => Promise.reject(new ProblemError(403, STEP_UP_NEEDED)));
    show(function Page() {
      const stepUp = useStepUp();
      const { run, said } = useAction(stepUp);
      return (
        <>
          {said}
          <button type="button" onClick={() => void run(action, () => 'Approved.')}>
            Approve
          </button>
          {stepUp.dialog}
        </>
      );
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Confirm it is you' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Approved.')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(action).toHaveBeenCalledOnce();
  });

  it('passes on any other refusal', async () => {
    const { ProblemError } = await import('@pixel-scientists/domain/api');
    show(function Page() {
      const stepUp = useStepUp();
      const { run, said } = useAction(stepUp);
      const refused = () => Promise.reject(new ProblemError(403, 'You cannot approve this.'));
      return (
        <>
          {said}
          <button type="button" onClick={() => void run(refused, () => 'Approved.')}>
            Approve
          </button>
          {stepUp.dialog}
        </>
      );
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect((await screen.findByRole('alert')).textContent).toBe('You cannot approve this.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('FormDialog', () => {
  it('puts a problem in the summary where there are fields, and under a question where there are none', async () => {
    function Question({ fields }: { fields: boolean }) {
      const form = useSubmit(['name'], () => Promise.reject(refusal(409, 'That name is taken.')));
      return (
        <FormDialog title="A form" submit="Save" form={form} onClose={() => undefined}>
          {fields ? (
            <FormField id="name" label="Name">
              <Input />
            </FormField>
          ) : undefined}
        </FormDialog>
      );
    }
    const { rerender } = render(<Question fields />);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('There is a problem')).toBeTruthy();
    rerender(<Question fields={false} />);
    expect(screen.getByRole('alert').textContent).toBe('That name is taken.');
    expect(screen.queryByText('There is a problem')).toBeNull();
  });
});

describe('a paged list', () => {
  function List() {
    const list = usePagedList();
    return (
      <>
        <PagedToolbar
          list={list}
          search="Name"
          filters={[
            {
              name: 'show',
              label: 'Show',
              options: [
                { value: 'open', label: 'Open' },
                { value: 'closed', label: 'Closed' },
                { value: 'all', label: 'All' },
              ],
            },
            {
              name: 'sort',
              label: 'Order by',
              order: true,
              options: [
                { value: 'name', label: 'Name' },
                { value: 'newest', label: 'Newest' },
              ],
            },
          ]}
          found="60 things"
        />
        <Pager list={list} page={2} pageSize={25} total={60} label="Pages of things" />
      </>
    );
  }

  it('keeps what is asked for in the address, and goes back to the first page when it changes', async () => {
    show(List, '/things?show=all&page=2');
    const pages = within(await screen.findByRole('navigation', { name: 'Pages of things' }));
    expect(pages.getByText('Page 2 of 3')).toBeTruthy();
    expect(pages.getByRole('link', { name: 'Previous page' }).getAttribute('href')).toBe(
      '/things?show=all',
    );
    expect(pages.getByRole('link', { name: 'Next page' }).getAttribute('href')).toBe(
      '/things?show=all&page=3',
    );
    await userEvent.type(screen.getByRole('searchbox', { name: 'Name' }), ' coast {Enter}');
    expect(window.location.search).toBe('?show=all&q=coast');
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'open');
    expect(window.location.search).toBe('?q=coast');
  });

  const clear = () => screen.queryByRole('button', { name: 'Clear the search and filters' });

  it('offers no way to clear while nothing is searched or filtered', async () => {
    show(List, '/things');
    await screen.findByRole('searchbox', { name: 'Name' });
    expect(clear()).toBeNull();
  });

  it('does not call a list opened on everything, or put in another order, filtered', async () => {
    // A menu link may carry ?show=all: that leaves nothing out.
    show(List, '/things?show=all&sort=newest&page=2');
    await screen.findByRole('searchbox', { name: 'Name' });
    expect(clear()).toBeNull();
  });

  it('clears a search and the filters that leave rows out, and keeps the rest of the address', async () => {
    show(List, '/things?show=closed&q=coast&sort=newest&of=abc&page=2');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Clear the search and filters' }),
    );
    expect(window.location.search).toBe('?sort=newest&of=abc');
    expect(clear()).toBeNull();
    expect(screen.getByRole<HTMLInputElement>('searchbox', { name: 'Name' }).value).toBe('');
  });

  it('keeps a list on everything when only its search is cleared', async () => {
    show(List, '/things?show=all&q=coast');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Clear the search and filters' }),
    );
    expect(window.location.search).toBe('?show=all');
  });
});

describe('PartyField', () => {
  it('chooses from the shared record, and lets the choice be changed', async () => {
    const asked: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        asked.push(typeof init.body === 'string' ? JSON.parse(init.body) : undefined);
        return Promise.resolve(
          Response.json({
            audience: 'staff',
            groups: [
              {
                module: 'party',
                results: [
                  {
                    kind: 'party.organisation',
                    id: '00000000-0000-4000-8000-000000000040',
                    label: 'Tideline Trust',
                  },
                ],
                more: false,
              },
            ],
          }),
        );
      }),
    );
    show(function Page() {
      const [party, setParty] = useState<FoundParty | null>(null);
      return <PartyField id="donor" label="Donor" party={party} onChange={setParty} />;
    });
    await userEvent.type(await screen.findByRole('combobox', { name: 'Donor' }), 'tide');
    await userEvent.click(await screen.findByRole('option', { name: /Tideline Trust/ }));
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(asked).toEqual([{ term: 'tide', modules: ['party'] }]);
    await userEvent.click(screen.getByRole('button', { name: /^Change/ }));
    expect(screen.getByRole('combobox', { name: 'Donor' })).toBeTruthy();
  });
});

describe('ConfirmButton', () => {
  it('is outlined in red on its own, and plain beside one row of many', () => {
    const asks = { title: 'Take it out?', detail: 'It goes.', submit: 'Take it out' };
    const rest = { ...asks, action: () => Promise.resolve(), onDone: () => undefined };
    show(() => (
      <>
        <ConfirmButton label="Delete" {...rest} />
        <ConfirmButton label="Take out" about="First workshop" {...rest} />
      </>
    ));
    const look = (name: RegExp) => screen.getByRole('button', { name }).dataset['variant'];
    expect(look(/^Delete$/)).toBe('dangerOutline');
    expect(look(/^Take out/)).toBe('quiet');
  });
});

describe('TodoList', () => {
  const things = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      to: `/things/${String(index + 1)}`,
      tone: 'warning' as const,
      title: `Thing ${String(index + 1)}`,
      detail: 'Look at it.',
    }));

  it('folds away all but the first four, and says how many more there are', async () => {
    show(() => <TodoList items={things(6)} />);
    const folded = (title: string) => screen.getByText(title).closest('details');
    expect(folded('Thing 4')).toBeNull();
    expect(folded('Thing 5')?.open).toBe(false);
    await userEvent.click(screen.getByText('2 more to look at'));
    expect(folded('Thing 6')?.open).toBe(true);
  });

  it('shows five whole, since folding one away saves no room, and nothing for none', () => {
    show(() => <TodoList items={things(5)} />);
    expect(screen.getByText('Thing 5').closest('details')).toBeNull();
    expect(screen.queryByText(/more to look at/)).toBeNull();
    cleanup();
    show(() => <TodoList items={[]} />);
    expect(screen.queryByText('What needs doing')).toBeNull();
  });
});
