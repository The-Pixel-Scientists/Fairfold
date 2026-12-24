// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Recruitment's part of the console's search across tools (ADR 0025): a
// vacancy by its job title. Candidates are never found here, because a panel
// may be scoring them without knowing who they are.

import { nameLikeness, nameMatches } from '@pixel-scientists/db';
import {
  clipLabel,
  defineSearchProvider,
  searchableFields,
  type SearchFunction,
  type SearchHit,
} from '@pixel-scientists/domain/platform/search';

import { peopleDb, type Tx } from './context.ts';

const staff = ['staff'] as const;

export const vacancySearch = defineSearchProvider({
  module: 'people',
  kind: 'people.vacancy',
  permission: 'people.vacancies.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [{ id: 'title', sensitivity: 'internal', audiences: staff }],
  label: 'internal',
});

const find =
  (tx: Tx): SearchFunction<typeof vacancySearch> =>
  async ({ term, audience, limit }) => {
    if (searchableFields(vacancySearch, audience).length === 0) return [];
    const rows = await peopleDb(tx)
      .selectFrom('people.vacancy as r')
      .select(['r.id', 'r.title', 'r.reference'])
      .where((eb) => nameMatches(eb.ref('r.title'), term))
      .orderBy((eb) => nameLikeness(eb.ref('r.title'), term), 'desc')
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .limit(limit)
      .execute();
    return rows.map((row): SearchHit<'people.vacancy'> => ({
      kind: 'people.vacancy',
      id: row.id,
      label: clipLabel(row.title),
      ...(row.reference === '' ? {} : { detail: clipLabel(row.reference, 100) }),
      module: 'people',
    }));
  };

export const peopleSearch = [{ provider: vacancySearch, search: find }] as const;
