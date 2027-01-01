// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Nobody's menu leads to a page that turns them away (#1188, #1191). Each
// permission is held on its own, its links and the tabs of the page they
// open are followed, and every request a page makes is checked against the
// permission its route really asks for, so the menu cannot drift from the
// API. What a page may read is left loading: only who may ask is tested.

import { permissions, readyModuleIds } from '@pixel-scientists/domain/platform';
import type { Permission } from '@pixel-scientists/domain/platform';
import { act, cleanup } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { consoleSession, problem } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { visibleItems } from './navigation.ts';

setUpConsoleTests();

interface Route {
  readonly method: string;
  readonly path: string;
  readonly permission: string | null;
}

const isRoute = (value: object): value is Route =>
  'audience' in value && 'method' in value && 'path' in value && 'responses' in value;

/** The route contracts a module exports, one by one or in a list of them. */
function routesIn(value: unknown): Route[] {
  if (typeof value !== 'object' || value === null) return [];
  if (isRoute(value)) return [value];
  return Object.values(value as Record<string, unknown>).filter(
    (each): each is Route => typeof each === 'object' && each !== null && isRoute(each),
  );
}

const contracts = import.meta.glob<Record<string, unknown>>(
  [
    '../../../../modules/*/src/contracts/index.ts',
    '../../../../packages/domain/src/*/index.ts',
    '../../../../packages/domain/src/platform/*/index.ts',
  ],
  { eager: true },
);

const routes = [
  ...new Set(
    Object.values(contracts)
      .flatMap((exports) => Object.values(exports))
      .flatMap(routesIn),
  ),
];

/** Whether an address is one of a route's, whose path names its parameters `:fundId`. */
function isAt(path: string, address: string): boolean {
  const [parts, given] = [path.split('/'), address.split('/')];
  return (
    parts.length === given.length &&
    parts.every((part, i) => (part.startsWith(':') ? given[i] !== '' : part === given[i]))
  );
}

function permissionFor(method: string, path: string): string | null {
  const found = routes.filter((route) => route.method === method && isAt(route.path, path));
  const route = found.find((each) => each.path === path) ?? found[0];
  if (route === undefined) throw new Error(`No contract for ${method} ${path}`);
  return route.permission;
}

/** Reads a page asks for and does without: what each leaves out when it is refused. */
const doneWithout: Readonly<Record<string, readonly string[]>> = {
  // The programme filter.
  '/submissions': ['GET /console/programmes'],
  '/commitments': ['GET /console/programmes'],
  // The organisation's time zone, and the choice of a person.
  '/team': ['GET /console/settings'],
  '/audit-log': ['GET /console/settings', 'GET /console/team'],
};

/** Opens a page as a member with these permissions, and says why it turned them away, if it did. */
async function open(held: readonly string[], path: string) {
  const refused: string[] = [];
  let asked = 0;
  const session = { ...consoleSession(), modules: readyModuleIds, permissions: held };
  const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit = {}) => {
      const [address = ''] = url.replace(/^\/api/, '').split('?');
      const method = init.method ?? 'GET';
      if (address === '/auth/session') return json(200, session);
      if (address.startsWith('/console/')) {
        asked += 1;
        const needed = permissionFor(method, address);
        if (needed !== null && !held.includes(needed)) {
          refused.push(`${method} ${address}`);
          const { status, body } = problem(403, 'You do not have permission to do this.');
          return json(status, body);
        }
      }
      return new Promise(() => undefined);
    }),
  );
  openConsole(`/northfield${path}`);
  const main = () => document.querySelector('main');
  // Until the page has its heading, or has asked for what it shows first, and has stopped changing.
  let last = '';
  let still = 0;
  for (let turn = 0; turn < 400 && still < 3; turn += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    const now = `${window.location.href} ${String(asked)} ${main()?.textContent ?? ''}`;
    still = now === last && (asked > 0 || main()?.querySelector('h1')) ? still + 1 : 0;
    last = now;
  }
  const words = [...(main()?.querySelectorAll('h1, h2, h3, p') ?? [])].map(
    (element) => element.textContent,
  );
  const at = window.location.pathname.replace('/northfield', '');
  const problems = [
    ...(still < 3 ? ['It never finished opening'] : []),
    ...words.filter((text) =>
      /^(Page not found|We could not load|You (cannot|do not|can only) )/.test(text),
    ),
    ...refused.filter((request) => !doneWithout[path]?.includes(request)),
  ];
  const tabs = [
    ...(main()?.querySelectorAll('nav[aria-label$=" sections"] a, nav[aria-label="Settings"] a') ??
      []),
  ].map((link) => link.getAttribute('href')?.replace('/northfield', '') ?? '');
  cleanup();
  return { at, problems, tabs };
}

const inConsole = (Object.keys(permissions) as Permission[]).filter(
  (name) => permissions[name].app === 'console',
);

const linksFor = (held: readonly string[]) =>
  visibleItems({ permissions: held, modules: readyModuleIds });

describe('the menu of a member with one permission', () => {
  it('reads what each route asks for from the contracts', () => {
    expect(permissionFor('GET', '/console/recruitment/overview')).toBe('people.candidates.read');
    expect(permissionFor('GET', '/console/exchange-rates')).toBe('platform.rates.manage');
  });

  it.each(inConsole.filter((name) => linksFor([name]).length > 0))(
    'leads somebody with only %s to pages that are theirs',
    { timeout: 60_000 },
    async (name) => {
      const seen = new Set<string>();
      for (const { to } of linksFor([name])) {
        const { at, problems, tabs } = await open([name], to);
        expect({ to, at, problems }).toEqual({ to, at: to, problems: [] });
        seen.add(to);
        for (const tab of tabs) {
          if (seen.has(tab)) continue;
          seen.add(tab);
          const opened = await open([name], tab);
          expect({ tab, problems: opened.problems }).toEqual({ tab, problems: [] });
        }
      }
    },
  );

  it.each(
    inConsole.flatMap((name) =>
      linksFor([name]).flatMap(({ module, to, section }) =>
        module !== undefined && section !== to ? [{ name, section, to }] : [],
      ),
    ),
  )('takes somebody with only $name from $section to $to', async ({ name, section, to }) => {
    const { at, problems } = await open([name], section);
    expect({ at, problems }).toEqual({ at: to, problems: [] });
  });
});
