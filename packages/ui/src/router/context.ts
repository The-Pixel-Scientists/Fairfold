// SPDX-License-Identifier: AGPL-3.0-or-later

import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import type { ComponentType } from 'react';

import { searchToRecord } from './paths.ts';
import type { Params } from './paths.ts';

/** A page is a component with no props: it reads what it needs through the hooks. */
export type PageModule = { default: ComponentType };

/** How a route supplies its page: loaded on demand, or already in the bundle. */
export type RoutePage =
  | { load: () => Promise<PageModule>; component?: never }
  | { component: ComponentType; load?: never };

/**
 * A page title that comes from the address can put anyone's words in the
 * document title, so a title function needs a `params` schema, and gets only
 * what the schema accepted.
 */
type RouteTitle =
  | {
      /** The page title. It becomes the document title. */
      title: string;
      /** Checks the path parameters. A route whose parameters fail does not match. */
      params?: SearchSchema<Params>;
    }
  | {
      /** The page title, built from the checked path parameters. */
      title: (params: Params) => string;
      params: SearchSchema<Params>;
    };

/** One of the screens a page shows, where the search string says which. */
export interface RouteScreen {
  /** Tells one screen from another, such as a view and a record's id. Leave out what only filters a list. */
  key: string;
  /** Takes the place of the route's title. */
  title: string;
  /** As `named` on RouteDefinition, for this screen. */
  named?: boolean;
}

export type RouteDefinition = {
  /** A path pattern such as `/applications/:id`. */
  path: string;
  /**
   * The page shows one record, and its PageHeader names it, so the name goes
   * before the page's title in the document title, as useRecordTitle does.
   * Leave it out where a name does not belong in a browser's history, such as
   * whose personal data is being erased.
   */
  named?: boolean;
  /**
   * The page is one of many at this path that differ only by what they name,
   * such as the sections of one form. Arriving is then announced with the
   * name the page gives (useRecordTitle), as the document title has it:
   * "Navigated to Your project – Your application". The announcement waits
   * for the name, and falls back to the route's title if none comes soon, so
   * only one thing is ever said.
   */
  announceName?: boolean;
  /**
   * For a tool with several screens at one path: which of them a search string
   * opens. Going from one to another is then a change of page like any other,
   * with a title, an announcement, focus and the question about unsaved
   * changes. Null leaves the route as it is.
   */
  screen?: (search: Readonly<Record<string, string | string[]>>) => RouteScreen | null;
} & RouteTitle &
  RoutePage;

/** A page the router shows on its own: for an unknown address, or when a page fails to load. */
export type PageDefinition = { title: string } & RoutePage;

export type NotFoundDefinition = PageDefinition;

/** The address inside the app: the path after the base path, the search string and the hash. */
export interface RouterLocation {
  pathname: string;
  search: string;
  hash: string;
}

export interface NavigateOptions {
  /** Replace the current history entry instead of adding one. */
  replace?: boolean;
}

/** Go to a path inside the app. Throws InvalidAppPathError for anything else. */
export type NavigateFunction = (to: string, options?: NavigateOptions) => void;

export interface LeaveGuard {
  /** What the dialog before leaving says is at risk. */
  message: string;
}

export interface RouterContextValue {
  basePath: string;
  location: RouterLocation;
  params: Params;
  navigate: NavigateFunction;
  registerGuard: (guard: LeaveGuard) => () => void;
  /** Names the record the page at `at` (path and search) shows, or null for none; see useRecordTitle. */
  nameRecord: (name: string | null, at: string) => void;
  /** The route's title where its page's header names a record, or null; see `named` on RouteDefinition. */
  namedTitle: string | null;
  /** Has a screen reader say something; see useAnnounce. */
  announce: (text: string) => void;
}

export const RouterContext = createContext<RouterContextValue | null>(null);

export function useRouterContext(hookName: string): RouterContextValue {
  const value = useContext(RouterContext);
  if (!value) throw new Error(`${hookName} must be used inside a Router.`);
  return value;
}

/**
 * Puts the name of the record a page shows before the page's title in the
 * document title, such as "Riverside Trust – Organisation", so browser tabs
 * and history tell records apart. Pass null while it loads. The name goes
 * when the page does.
 */
export function useRecordTitle(name: string | null | undefined): void {
  const { nameRecord, location } = useRouterContext('useRecordTitle');
  const at = `${location.pathname}${location.search}`;
  useEffect(() => {
    nameRecord(name ?? null, at);
    return () => {
      nameRecord(null, at);
    };
  }, [name, at, nameRecord]);
}

/**
 * For PageHeader: names the record from the page's heading on a route marked
 * `named`. A page about part of a record, headed "Stages", is named by the
 * record before it in the breadcrumbs.
 */
export function useHeadingTitle(
  heading: string,
  breadcrumbs: readonly { label: string }[] | undefined,
): void {
  const router = useContext(RouterContext);
  const nameRecord = router?.nameRecord;
  const kind = router?.namedTitle ?? null;
  const at = `${router?.location.pathname ?? ''}${router?.location.search ?? ''}`;
  const parent =
    breadcrumbs !== undefined && breadcrumbs.length > 2 ? breadcrumbs.at(-2)?.label : undefined;
  const name = kind === null ? null : heading === kind ? (parent ?? null) : heading;
  useEffect(() => {
    if (nameRecord === undefined || name === null) return undefined;
    nameRecord(name, at);
    return () => {
      nameRecord(null, at);
    };
  }, [name, at, nameRecord]);
}

const sayNothing = () => undefined;

/**
 * Returns a function that has a screen reader say what has just happened,
 * when nothing that shows it would be read out: "Moved to Assessment", or "3
 * applications" after a filter. It speaks through the router's own live
 * region, which is on every page from the start, so the words are heard even
 * when the part of the page that asked for them is drawn again. Outside a
 * Router it does nothing.
 */
export function useAnnounce(): (text: string) => void {
  return useContext(RouterContext)?.announce ?? sayNothing;
}

/**
 * Has a screen reader say what a list holds after its filters change, or what
 * another month shows: `text`, each time `result` is a new one, compared by
 * identity. Give it what was loaded, or the filters it answers. Pass null for
 * the text while it loads. What the page opens with is not said, because the
 * person reads that as they reach it.
 */
export function useAnnounceResult(result: unknown, text: string | null): void {
  const announce = useAnnounce();
  const last = useRef<{ result: unknown } | null>(null);
  useEffect(() => {
    if (text === null) return;
    const first = last.current === null;
    if (last.current?.result === result) return;
    last.current = { result };
    if (!first) announce(text);
  }, [announce, result, text]);
}

/**
 * As useAnnounceResult, for a list that is read again when its filters
 * change: says `text` once what the new filters found has arrived. `value` is
 * what was loaded, or null while it loads, and may still be the last filters'
 * for a moment. `filters` is the filters in one string, without the page or
 * the order, so turning a page, sorting and reading the list again after a
 * change say nothing.
 */
export function useAnnounceFound(value: unknown, filters: string, text: string | null): void {
  const announce = useAnnounce();
  const last = useRef<{ value: unknown; filters: string } | null>(null);
  useEffect(() => {
    if (value === null || text === null) return;
    const before = last.current;
    if (before?.value === value) return;
    last.current = { value, filters };
    if (before !== null && before.filters !== filters) announce(text);
  }, [announce, value, filters, text]);
}

/** Returns a function that goes to a path inside the app. */
export function useNavigate(): NavigateFunction {
  return useRouterContext('useNavigate').navigate;
}

/** The address inside the app: the path after the base path, the search string and the hash. */
export function useLocation(): RouterLocation {
  return useRouterContext('useLocation').location;
}

/** The parameters of the matched route, such as `id` for `/applications/:id`, as its `params` schema accepted them. */
export function useParams(): Params {
  return useRouterContext('useParams').params;
}

export type SearchResult<T> = { success: true; data: T } | { success: false; error: unknown };

/** Anything with Zod's `safeParse`, so packages/ui needs no dependency on Zod. */
export interface SearchSchema<T> {
  safeParse: (input: unknown) => SearchResult<T>;
}

/**
 * The search string, parsed through a schema. A key that appears once is a
 * string and a key that repeats is an array of strings. Returns the schema's
 * own result, so the page decides what to show for an address someone edited
 * by hand. Define the schema once at module level.
 */
export function useSearch<T>(schema: SearchSchema<T>): SearchResult<T> {
  const { location } = useRouterContext('useSearch');
  const search = location.search;
  return useMemo(() => schema.safeParse(searchToRecord(search)), [schema, search]);
}
