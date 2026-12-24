// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The console's modules (ADR 0016): one entry for each tool that has staff
// screens. Adding a tool means one entry here. A tool's screens live in its
// own package and load only when one of its addresses is first opened.

import type { ReadyModuleId } from '@pixel-scientists/domain/platform';
import type { ComponentType } from 'react';

/** What a tool's `console` entry may export: the page its landing path opens. */
export interface ConsoleEntry {
  default?: ComponentType;
}

export interface ConsoleModule {
  id: ReadyModuleId;
  /** Where the tool's section opens, inside the funder's address. */
  path: string;
  /**
   * Imports the tool's console package. Grants has none: its routes and
   * navigation are `grantsRoutes` and `grantsNavigation`.
   */
  load?: () => Promise<ConsoleEntry>;
}

/** In the order the navigation shows them, which never changes as tools are switched on. */
export const consoleModules: readonly ConsoleModule[] = [
  { id: 'grants', path: '/programmes' },
  { id: 'crm', path: '/crm', load: () => import('@pixel-scientists/crm/console') },
  { id: 'assure', path: '/assure', load: () => import('@pixel-scientists/assure/console') },
  { id: 'forms', path: '/forms', load: () => import('@pixel-scientists/forms/console') },
  { id: 'privacy', path: '/privacy', load: () => import('@pixel-scientists/privacy/console') },
  { id: 'insight', path: '/insight', load: () => import('@pixel-scientists/insight/console') },
  { id: 'impact', path: '/impact', load: () => import('@pixel-scientists/impact/console') },
  { id: 'finance', path: '/payments', load: () => import('@pixel-scientists/finance/console') },
  {
    id: 'governance',
    path: '/governance',
    load: () => import('@pixel-scientists/governance/console'),
  },
  {
    id: 'engage',
    path: '/communications',
    load: () => import('@pixel-scientists/engage/console'),
  },
  {
    id: 'connect',
    path: '/integrations',
    load: () => import('@pixel-scientists/connect/console'),
  },
  { id: 'dca', path: '/activities', load: () => import('@pixel-scientists/dca/console') },
  { id: 'funds', path: '/funds', load: () => import('@pixel-scientists/funds/console') },
  {
    id: 'people',
    path: '/recruitment',
    load: () => import('@pixel-scientists/people/console'),
  },
  {
    id: 'volunteers',
    path: '/volunteers',
    load: () => import('@pixel-scientists/volunteers/console'),
  },
  { id: 'field', path: '/field', load: () => import('@pixel-scientists/field/console') },
  {
    id: 'finder',
    path: '/bid-manager',
    load: () => import('@pixel-scientists/finder/console'),
  },
  {
    id: 'fundraising',
    path: '/fundraising',
    load: () => import('@pixel-scientists/fundraising/console'),
  },
  { id: 'cases', path: '/cases', load: () => import('@pixel-scientists/cases/console') },
  {
    id: 'membership',
    path: '/membership',
    load: () => import('@pixel-scientists/membership/console'),
  },
  {
    id: 'atlas',
    path: '/funding-map',
    load: () => import('@pixel-scientists/atlas/console'),
  },
  {
    id: 'passport',
    path: '/organisation-profile',
    load: () => import('@pixel-scientists/passport/console'),
  },
];
