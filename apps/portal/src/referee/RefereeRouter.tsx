// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The pages a referee's link opens, for a job (ADR 0095) and for a grant (ADR 0117). A referee has no account, so
// like a public form and a vote it reads no session and sends no cookie.

import { Router } from '@pixel-scientists/ui';
import type { RouteDefinition } from '@pixel-scientists/ui';
import type { ComponentType, ReactNode } from 'react';

import { pageLoadErrorPage } from '../pages/PageLoadErrorPage.tsx';
import { productName } from '../product.ts';

const pages: readonly string[] = ['reference', 'applicant-reference'];

/** `/<slug>/reference` and `/<slug>/applicant-reference`, the only addresses this router answers. */
export function isRefereePath(slug: string, pathname: string): boolean {
  const [, first, second, ...rest] = pathname.split('/');
  return (
    first === slug &&
    second !== undefined &&
    pages.includes(second) &&
    rest.every((part) => part === '')
  );
}

const routes: readonly RouteDefinition[] = [
  { path: '/reference', title: 'Give a reference', load: () => import('./RefereePage.tsx') },
  {
    path: '/applicant-reference',
    title: 'Give a reference',
    load: () => import('./ApplicantRefereePage.tsx'),
  },
];

export function RefereeRouter({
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
