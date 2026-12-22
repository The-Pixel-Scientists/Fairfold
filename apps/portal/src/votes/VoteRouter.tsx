// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A community vote's own page (ADR 0068), open to anyone on the funder's
// address. Like a public form it reads no session and sends no cookie, so
// nothing ties a ballot to somebody signed in on the same device.

import { idSchema } from '@pixel-scientists/domain';
import { Router } from '@pixel-scientists/ui';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';
import type { ComponentType, ReactNode } from 'react';

import { pageLoadErrorPage } from '../pages/PageLoadErrorPage.tsx';
import { productName } from '../product.ts';

const voteParams: SearchSchema<Params> = {
  safeParse: (input) =>
    idSchema.safeParse((input as Params)['voteId']).success
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

/** `/<slug>/votes/<vote id>`, the only address this router answers. */
export function isVotePath(slug: string, pathname: string): boolean {
  const [, first, second, third, ...rest] = pathname.split('/');
  return (
    first === slug &&
    second === 'votes' &&
    idSchema.safeParse(third).success &&
    rest.every((part) => part === '')
  );
}

const routes: readonly RouteDefinition[] = [
  {
    path: '/votes/:voteId',
    title: 'Community vote',
    params: voteParams,
    load: () => import('./VotePage.tsx'),
  },
];

export function VoteRouter({
  slug,
  layout,
}: {
  slug: string;
  /** The frame around the page. Define it at module level. */
  layout: ComponentType<{ children: ReactNode }>;
}) {
  return (
    <Router
      routes={routes}
      layout={layout}
      errorPage={pageLoadErrorPage}
      basePath={`/${slug}`}
      titleSuffix={productName}
    />
  );
}
