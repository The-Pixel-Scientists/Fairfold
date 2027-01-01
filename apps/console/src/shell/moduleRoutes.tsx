// SPDX-License-Identifier: AGPL-3.0-or-later

import { modules } from '@pixel-scientists/domain/platform';
import type { ReadyModuleId } from '@pixel-scientists/domain/platform';
import {
  EmptyState,
  LoadingState,
  NotFoundPage,
  PageHeading,
  useNavigate,
  useSession,
} from '@pixel-scientists/ui';
import type { RouteDefinition } from '@pixel-scientists/ui';
import { lazy, useEffect } from 'react';

import { consoleModules } from '../modules.ts';
import type { ConsoleModule } from '../modules.ts';
import { titleSuffix } from '../product.ts';
import { hasTool, moduleItem, visibleItems } from './navigation.ts';
import { screens } from './screens.ts';

function NoScreens({ label }: { label: string }) {
  return (
    <>
      <PageHeading>{label}</PageHeading>
      <EmptyState title="No screens yet">
        {label} has nothing to open yet. Its screens appear here as they are added.
      </EmptyState>
    </>
  );
}

/** What a funder without the tool, or a member without its permissions, sees: the same page as for any address that is not there. */
function Hidden() {
  useEffect(() => {
    // The router sets the tool's title first; this runs after it.
    const timer = setTimeout(() => {
      document.title = `Page not found – ${titleSuffix}`;
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return <NotFoundPage />;
}

/**
 * For a member who may not read the tool's first page and may read another:
 * an address typed, or a link above a page inside the tool, still opens the
 * tool on a page that is theirs (#1188).
 */
function GoOn({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    // After the router has shown this address, so the one that replaces it is the last it hears of.
    const timer = setTimeout(() => {
      navigate(to, { replace: true });
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [navigate, to]);
  return <LoadingState label={`Opening ${label}`} />;
}

/** The tool's code is fetched only once the session shows the tool to this member. */
function pageFor(entry: ConsoleModule, load: NonNullable<ConsoleModule['load']>) {
  const item = moduleItem(entry);
  const label = modules[entry.id].label;
  // Made once, not in the page: a page that suspends on its first render keeps no state, so a lazy component made there is never the one that resolves.
  // A tool's page may itself be lazy, which React.lazy cannot resolve to, so it is rendered from a component.
  const Entry = lazy(async () => {
    const Page = (await load()).default;
    return {
      default: Page === undefined ? () => <NoScreens label={label} /> : () => <Page />,
    };
  });
  return function ModulePage() {
    const { state } = useSession();
    if (state.status !== 'ready' || !hasTool(state.session, entry.id)) return <Hidden />;
    const [link] = visibleItems(state.session, [item]);
    return link === undefined || link.to === entry.path ? (
      <Entry />
    ) : (
      <GoOn to={link.to} label={label} />
    );
  };
}

/** The tools' landing routes. The caller puts them inside the member screen. */
export function moduleRoutesFor(entries: readonly ConsoleModule[]): RouteDefinition[] {
  return entries.flatMap((entry) => {
    const { load } = entry;
    if (load === undefined) return [];
    const page = pageFor(entry, load);
    return [
      {
        path: entry.path,
        title: modules[entry.id].label,
        ...(screens[entry.id] === undefined ? {} : { screen: screens[entry.id] }),
        load: () => Promise.resolve({ default: page }),
      },
    ];
  });
}

export const moduleRoutes = moduleRoutesFor(consoleModules);

/**
 * A tool's pages below its landing page, each hidden as the landing page is
 * while the tool is off for the funder or the member holds none of its
 * permissions, and fetched only once the session shows the tool to this
 * member. The caller puts them inside the member screen.
 */
export function toolRoutes(
  id: ReadyModuleId,
  routes: readonly RouteDefinition[],
): RouteDefinition[] {
  const entry = consoleModules.find((module) => module.id === id);
  if (entry === undefined) throw new Error(`The ${id} module has no console entry.`);
  return routes
    .filter((route) => route.path !== entry.path)
    .map(({ component, load, ...route }) => {
      // Made once for each page, as the landing page's is.
      const Page = load === undefined ? component : lazy(load);
      function ToolPage() {
        const { state } = useSession();
        return state.status === 'ready' && hasTool(state.session, id) ? <Page /> : <Hidden />;
      }
      return { ...route, load: () => Promise.resolve({ default: ToolPage }) };
    });
}
