// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a call takes, worked out from the generated routes: a path parameter,
// a query or a body is asked for exactly where the route has one.

import type { Routes } from './generated/api.ts';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';

/** The paths an API client may call with a method. */
export type PathFor<M extends Method> = {
  [Route in keyof Routes]: Route extends `${M} ${infer Path}` ? Path : never;
}[keyof Routes];

export type RouteOf<
  M extends Method,
  P extends PathFor<M>,
> = `${M} ${P}` extends infer Route extends keyof Routes ? Routes[Route] : never;

/** `{ name: T }`, optional where nothing in T is required, and left out where the route has none. */
type Part<Name extends string, T> = [T] extends [undefined]
  ? { readonly [N in Name]?: undefined }
  : object extends T
    ? { readonly [N in Name]?: T }
    : { readonly [N in Name]: T };

export interface CallOptions {
  /** Stops the call, retries included. */
  readonly signal?: AbortSignal;
  /**
   * The `Idempotency-Key` of a change: a UUID. One is made for each call and
   * sent again with its retries, so give your own only to carry a retry over
   * a restart of your program.
   */
  readonly key?: string;
}

export type Input<M extends Method, P extends PathFor<M>> = Part<
  'params',
  RouteOf<M, P>['params']
> &
  Part<'query', RouteOf<M, P>['query']> &
  Part<'body', RouteOf<M, P>['body']> &
  CallOptions;

/** The options of a call, which may be left out where nothing in them is required. */
export type Args<M extends Method, P extends PathFor<M>> =
  object extends Input<M, P> ? [options?: Input<M, P>] : [options: Input<M, P>];

export type Answer<M extends Method, P extends PathFor<M>> = RouteOf<M, P>['answer'];

/** The lists that come a page at a time: they take a cursor and answer with the next one. */
export type PagedPath = {
  [P in PathFor<'GET'>]: RouteOf<'GET', P> extends {
    query: { readonly cursor?: string };
    answer: { readonly nextCursor: string | null };
  }
    ? P
    : never;
}[PathFor<'GET'>];
