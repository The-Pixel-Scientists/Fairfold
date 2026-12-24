// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a search provider matches a record by its name (ADR 0025): the term
// anywhere in it, or a name spelled nearly the same. The term is a parameter
// and never part of the query's text. Row-level security applies first, since
// `ext.similarity()` is not leakproof.

import { expressionBuilder, type Expression, type SqlBool } from 'kysely';

/** pg_trgm's own default for its `%` operator: how alike a name must be to count. */
const NAME_SIMILARITY = 0.3;

/** How like the term a name is, to put the best match first. */
export function nameLikeness(name: Expression<string>, term: string): Expression<number> {
  const eb = expressionBuilder<Record<string, never>>();
  return eb.fn<number>('ext.similarity', [name, eb.val(term)]);
}

/** Whether a name holds the term, whatever its case, or is spelled nearly the same. */
export function nameMatches(name: Expression<string>, term: string): Expression<SqlBool> {
  const eb = expressionBuilder<Record<string, never>>();
  const lower = (text: Expression<string>) => eb.fn<string>('lower', [text]);
  return eb.or([
    eb(eb.fn<number>('strpos', [lower(name), lower(eb.val(term))]), '>', 0),
    eb(nameLikeness(name, term), '>=', NAME_SIMILARITY),
  ]);
}
