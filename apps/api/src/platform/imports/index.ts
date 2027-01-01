// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page that lists every import of data (ADR 0067), matched with its
// contracts: the imports each tool ran, the systems the funder brings data
// from and the matchings of a file's columns kept for the next one. The
// policy has already checked `platform.imports.use`. The page lists every import
// and matching of the tools that are switched on, with who ran each and its
// counts. What a member starts, saves and removes is further held to the kinds
// of file they may bring in: those whose own import permission they hold.

import type { DB } from '@pixel-scientists/db/generated/app';
import {
  fieldsFor,
  importKindIds,
  importKinds,
  importRoutes,
  MAX_IMPORT_MATCHINGS,
  MAX_IMPORT_SOURCES,
  readCustomFields,
  type DateOrder,
  type ImportChoice,
  type ImportContribution,
  type ImportKind,
  type ImportMatching,
  type ImportSource,
  type MatchedColumn,
} from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import { route, type Handler, type Route } from '../../routes/register.ts';
import { changeOf, type LastChange } from '../../routes/stale.ts';
import { decodeCursor, encodeCursor } from '../audit-log/cursor.ts';
import { memberNames } from '../members/names.ts';

type Contributions = readonly ImportContribution<TenantTransaction>[];

/** How many imports one page of the list holds. */
const PAGE = 25;

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

const tables = (tx: TenantTransaction) =>
  tx.$extendTables<
    Pick<DB, 'app.import_source' | 'app.import_matching' | 'app.tenant_module' | 'app.tenant'>
  >();

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });
const forbidden = () => new ApiError(403, undefined, { reason: 'forbidden' });
const conflict = (detail: string, reason: string, cause?: unknown) =>
  new ApiError(409, detail, { reason, cause });
const codeOf = (error: unknown) => (error as { code?: unknown }).code;

interface Caller {
  readonly membership: { readonly permissions: ReadonlySet<string> };
}

/** The kinds of file that the tools switched on can load. */
async function kindsOn(tx: TenantTransaction): Promise<ImportKind[]> {
  const modules = await tables(tx)
    .selectFrom('app.tenant_module')
    .select('module')
    .where('enabled', '=', true)
    .execute();
  const on = new Set(modules.map(({ module }) => module));
  return importKindIds.filter((kind) => on.has(importKinds[kind].module));
}

/** The kinds of file the member may bring in. */
const allowed = (kinds: readonly ImportKind[], { membership }: Caller) =>
  kinds.filter((kind) => membership.permissions.has(importKinds[kind].permission));

async function needKind(tx: TenantTransaction, context: Caller, kind: string): Promise<void> {
  if (!allowed(await kindsOn(tx), context).some((each) => each === kind)) throw forbidden();
}

async function sourcesOf(
  tx: TenantTransaction,
  contributions: Contributions,
): Promise<ImportSource[]> {
  const rows = await tables(tx)
    .selectFrom('app.import_source')
    .select(['id', 'name', 'updated_at'])
    .orderBy((eb) => eb.fn('lower', ['name']))
    .execute();
  if (rows.length === 0) return [];
  const matched = await tables(tx)
    .selectFrom('app.import_matching')
    .select('source_id')
    .distinct()
    .execute();
  const used = new Set(matched.map((row) => row.source_id));
  for (const { sourcesUsed } of contributions) {
    for (const id of (await sourcesUsed?.(tx)) ?? []) used.add(id);
  }
  return rows.map(({ id, name, updated_at }) => ({
    id,
    name,
    used: used.has(id),
    updatedAt: new Date(updated_at).toISOString(),
  }));
}

async function matchingsOf(
  tx: TenantTransaction,
  kinds: readonly ImportKind[],
  id?: string,
): Promise<ImportMatching[]> {
  if (kinds.length === 0) return [];
  let query = tables(tx)
    .selectFrom('app.import_matching as m')
    .leftJoin('app.import_source as s', 's.id', 'm.source_id')
    .select(['m.id', 'm.kind', 'm.name', 'm.source_id', 's.name as source', 'm.columns'])
    .select(['m.choices', 'm.dates', 'm.updated_at', 'm.updated_by'])
    .where('m.kind', 'in', kinds)
    .orderBy((eb) => eb.fn('lower', ['m.name']))
    .orderBy('m.id');
  if (id !== undefined) query = query.where('m.id', '=', id);
  const rows = await query.execute();
  const names = await memberNames(
    tx,
    rows.map((row) => row.updated_by),
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as ImportKind,
    name: row.name,
    source: row.source_id === null ? null : { id: row.source_id, name: row.source ?? '' },
    // Checked by the route's schema before each was saved.
    columns: row.columns as unknown as MatchedColumn[],
    choices: row.choices as unknown as ImportChoice[],
    dates: row.dates as DateOrder,
    savedAt: new Date(row.updated_at).toISOString(),
    savedBy: names.get(row.updated_by) ?? null,
  }));
}

/** Newest first, by the millisecond it started and then by id. */
const newestFirst = (
  a: { startedAt: string; id: string },
  b: { startedAt: string; id: string },
): number =>
  a.startedAt === b.startedAt ? (a.id < b.id ? 1 : -1) : a.startedAt < b.startedAt ? 1 : -1;

/** The cursor keeps microseconds, which a listed import does not have. */
const micros = (iso: string) => iso.replace('Z', '000Z');
const millis = (iso: string) => iso.replace(/\d{3}Z$/, 'Z');

const listImportsHandler =
  (contributions: Contributions): Handler<typeof importRoutes.listImports> =>
  async ({ tx, context, input }) => {
    const { cursor } = input.query;
    const from = cursor === undefined ? null : decodeCursor(cursor);
    const before = from === null ? null : { startedAt: millis(from.occurredAt), id: from.id };
    const kinds = await kindsOn(tx);
    const found = [];
    for (const { list } of contributions) {
      found.push(...(await list(tx, { kinds, before, limit: PAGE + 1 })));
    }
    found.sort(newestFirst);
    const page = found.slice(0, PAGE);
    const last = page.at(-1);
    const names = await memberNames(
      tx,
      page.map(({ startedBy }) => startedBy),
    );
    return {
      kinds: allowed(kinds, context),
      imports: page.map((item) => ({ ...item, startedBy: names.get(item.startedBy) ?? null })),
      nextCursor:
        found.length > PAGE && last !== undefined
          ? encodeCursor({ occurredAt: micros(last.startedAt), id: last.id })
          : null,
      sources: await sourcesOf(tx, contributions),
      matchings: await matchingsOf(tx, kinds),
    };
  };

const partyOf: Partial<Record<ImportKind, 'organisation' | 'person'>> = {
  organisations: 'organisation',
  people: 'person',
};

const getImportSetupHandler =
  (contributions: Contributions): Handler<typeof importRoutes.getImportSetup> =>
  async ({ tx, context, input }) => {
    const { kind } = input.query;
    await needKind(tx, context, kind);
    const party = partyOf[kind];
    const tenant = await tables(tx)
      .selectFrom('app.tenant')
      .select('custom_fields')
      .executeTakeFirstOrThrow();
    return {
      sources: await sourcesOf(tx, contributions),
      matchings: await matchingsOf(tx, [kind]),
      fields: party === undefined ? [] : fieldsFor(readCustomFields(tenant.custom_fields), party),
    };
  };

const nameTaken = (cause: unknown) =>
  conflict('There is already a system with that name.', 'import_source_name_taken', cause);

const addImportSourceHandler: Handler<typeof importRoutes.addImportSource> = async ({
  tx,
  context,
  input,
}) => {
  const by = context.membership.id;
  const { count } = await tables(tx)
    .selectFrom('app.import_source')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .executeTakeFirstOrThrow();
  if (Number(count) >= MAX_IMPORT_SOURCES) {
    throw conflict(
      `You can name up to ${String(MAX_IMPORT_SOURCES)} systems. Remove one you no longer use.`,
      'import_source_limit',
    );
  }
  const row = await tables(tx)
    .insertInto('app.import_source')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      name: input.body.name,
      created_by: by,
      updated_by: by,
    }))
    .returning(['id', 'name', 'updated_at'])
    .executeTakeFirstOrThrow()
    .catch((error: unknown) => {
      throw codeOf(error) === UNIQUE_VIOLATION ? nameTaken(error) : error;
    });
  await context.audit.record({
    action: 'platform.import_source.added',
    entityId: row.id,
    changes: { 'app.import_source.name': { after: row.name } },
  });
  return {
    id: row.id,
    name: row.name,
    used: false,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
};

const sourceById = async (tx: TenantTransaction, id: string, contributions: Contributions) => {
  const found = (await sourcesOf(tx, contributions)).find((source) => source.id === id);
  if (found === undefined) throw notFound();
  return found;
};

const renameImportSourceHandler =
  (contributions: Contributions): Handler<typeof importRoutes.renameImportSource> =>
  async ({ tx, context, input }) => {
    const { sourceId } = input.params;
    const before = await tables(tx)
      .selectFrom('app.import_source')
      .select('name')
      .where('id', '=', sourceId)
      .forUpdate()
      .executeTakeFirst();
    if (before === undefined) throw notFound();
    const { name } = input.body;
    if (name !== before.name) {
      await tables(tx)
        .updateTable('app.import_source')
        .set({ name, updated_by: context.membership.id })
        .where('id', '=', sourceId)
        .execute()
        .catch((error: unknown) => {
          throw codeOf(error) === UNIQUE_VIOLATION ? nameTaken(error) : error;
        });
      await context.audit.record({
        action: 'platform.import_source.renamed',
        entityId: sourceId,
        changes: { 'app.import_source.name': { before: before.name, after: name } },
      });
    }
    return sourceById(tx, sourceId, contributions);
  };

const removeImportSourceHandler: Handler<typeof importRoutes.removeImportSource> = async ({
  tx,
  context,
  input,
}) => {
  const removed = await tables(tx)
    .deleteFrom('app.import_source')
    .where('id', '=', input.params.sourceId)
    .returning(['id', 'name'])
    .executeTakeFirst()
    .catch((error: unknown) => {
      throw codeOf(error) === FOREIGN_KEY_VIOLATION
        ? conflict(
            'Records, imports or saved matchings use this system. Rename it instead.',
            'import_source_used',
            error,
          )
        : error;
    });
  if (removed === undefined) throw notFound();
  await context.audit.record({
    action: 'platform.import_source.removed',
    entityId: removed.id,
    changes: { 'app.import_source.name': { before: removed.name } },
  });
};

/** The matching of that kind and name, held for the rest of the save. */
const matchingNamed = (tx: TenantTransaction, { kind, name }: { kind: string; name: string }) =>
  tables(tx)
    .selectFrom('app.import_matching')
    .select(['id', 'name', 'source_id', 'columns', 'choices', 'dates', 'updated_at'])
    .where('kind', '=', kind)
    .where((eb) => eb(eb.fn('lower', ['name']), '=', eb.fn('lower', [eb.val(name)])))
    .forUpdate()
    .executeTakeFirst();

/** A matching is saved by its kind and name, over any that is there. */
const matchingChange: { lastChange: LastChange } = {
  lastChange: async (tx, _params, body) => {
    const { kind = '', name = '' } = body as { kind?: string; name?: string };
    const row = await matchingNamed(tx, { kind, name });
    return row === undefined ? null : new Date(row.updated_at);
  },
};

interface Matched {
  readonly columns: readonly MatchedColumn[];
  readonly choices: readonly ImportChoice[];
}

/** A matching's columns and choices, a line each. */
const matchedWords = ({ columns, choices }: Matched) => ({
  'app.import_matching.columns': columns
    .map(({ heading, field }) => `${heading}: ${field}`)
    .join('\n'),
  'app.import_matching.choices': choices
    .map(({ field, value, means }) => `${field}: ${value === '' ? '(blank)' : value} is ${means}`)
    .join('\n'),
});

/** What the matching saved over said, where the new one says something else. */
function replaced(before: { columns: unknown; choices: unknown }, after: Matched) {
  const now: Readonly<Record<string, string>> = matchedWords(after);
  // Each was checked by the route's schema before it was saved.
  return Object.fromEntries(
    Object.entries(matchedWords(before as Matched)).filter(
      ([field, words]) => words !== now[field],
    ),
  );
}

const saveImportMatchingHandler: Handler<typeof importRoutes.saveImportMatching> = async ({
  tx,
  context,
  input,
}) => {
  const { name, kind, sourceId, columns, choices, dates } = input.body;
  await needKind(tx, context, kind);
  const by = context.membership.id;
  if (sourceId !== null) {
    const source = await tables(tx)
      .selectFrom('app.import_source')
      .select('id')
      .where('id', '=', sourceId)
      .executeTakeFirst();
    if (source === undefined) throw notFound();
  }
  const existing = await matchingNamed(tx, { kind, name });
  const values = {
    name,
    source_id: sourceId,
    columns: JSON.stringify(columns),
    choices: JSON.stringify(choices),
    dates,
    updated_by: by,
  };
  let id = existing?.id;
  if (id === undefined) {
    const { count } = await tables(tx)
      .selectFrom('app.import_matching')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_IMPORT_MATCHINGS) {
      throw conflict(
        `You can save up to ${String(MAX_IMPORT_MATCHINGS)} matchings. Remove one you no longer use.`,
        'import_matching_limit',
      );
    }
    const row = await tables(tx)
      .insertInto('app.import_matching')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        kind,
        ...values,
        created_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        // Two people saved the same new name at once.
        throw codeOf(error) === UNIQUE_VIOLATION
          ? conflict('Someone has just saved that name. Try again.', 'import_matching_raced', error)
          : error;
      });
    id = row.id;
  } else {
    await tables(tx).updateTable('app.import_matching').set(values).where('id', '=', id).execute();
  }
  await context.audit.record({
    action: 'platform.import_matching.saved',
    entityId: id,
    changes: {
      'app.import_matching.name': { after: name },
      'app.import_matching.kind': { after: kind },
      ...(existing !== undefined &&
        existing.source_id !== sourceId && {
          'app.import_matching.source_id': { before: existing.source_id, after: sourceId },
        }),
      ...(existing !== undefined &&
        existing.dates !== dates && {
          'app.import_matching.dates': { before: existing.dates, after: dates },
        }),
    },
    earlier: existing === undefined ? {} : replaced(existing, { columns, choices }),
  });
  const [saved] = await matchingsOf(tx, [kind], id);
  if (saved === undefined) throw notFound();
  return saved;
};

const removeImportMatchingHandler: Handler<typeof importRoutes.removeImportMatching> = async ({
  tx,
  context,
  input,
}) => {
  const { matchingId } = input.params;
  const found = await tables(tx)
    .selectFrom('app.import_matching')
    .select(['kind', 'name'])
    .where('id', '=', matchingId)
    .forUpdate()
    .executeTakeFirst();
  if (found === undefined) throw notFound();
  await needKind(tx, context, found.kind);
  await tables(tx).deleteFrom('app.import_matching').where('id', '=', matchingId).execute();
  await context.audit.record({
    action: 'platform.import_matching.removed',
    entityId: matchingId,
    changes: { 'app.import_matching.name': { before: found.name } },
  });
};

export const importRouteList = (contributions: Contributions): readonly Route[] => [
  route(importRoutes.listImports, listImportsHandler(contributions)),
  route(importRoutes.getImportSetup, getImportSetupHandler(contributions)),
  route(importRoutes.addImportSource, addImportSourceHandler, {
    replay: async ({ tx, id }) =>
      id === null ? Promise.reject(notFound()) : sourceById(tx, id, contributions),
  }),
  route(importRoutes.renameImportSource, renameImportSourceHandler(contributions), {
    ...changeOf('app.import_source', 'sourceId'),
  }),
  route(importRoutes.removeImportSource, removeImportSourceHandler),
  route(importRoutes.saveImportMatching, saveImportMatchingHandler, matchingChange),
  route(importRoutes.removeImportMatching, removeImportMatchingHandler),
];
