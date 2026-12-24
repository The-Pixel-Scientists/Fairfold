// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where the page that brings data in lives, and each kind of file's own
// pages, which belong to the tool that loads it.

import type { ImportKind } from '@pixel-scientists/domain/platform';

export const IMPORTS_PATH = '/imports';

const crm = { start: '/crm/import', one: (id: string) => `/crm/imports/${id}` };
const history = { start: '/history', one: (id: string) => `/history/${id}` };

const pages = {
  organisations: crm,
  people: crm,
  applications: history,
  payments: history,
} as const satisfies Record<ImportKind, typeof crm>;

/** Where a file of one kind is chosen and matched. */
export const startPath = (kind: ImportKind) => `${pages[kind].start}?kind=${kind}`;

/** One past import's own page. */
export const importPath = (kind: ImportKind, id: string) => pages[kind].one(id);
