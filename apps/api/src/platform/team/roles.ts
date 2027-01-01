// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The roles a funder gives its team (issue 90, migration 0199). A shipped
// role keeps its permissions until the funder changes them, which keeps a
// row under its key; taking the row away puts the shipped permissions back.
// A role of the funder's own is a row whose key starts custom_, made from
// its name. The administrator and data protection lead roles never change,
// and only grantable permissions go in a row, so no change reaches what
// only the administrator holds. Members' sessions read the rows on every
// request, so a change counts at once and nobody need sign in again.

import {
  CUSTOM_ROLE_PREFIX,
  fixedRoles,
  funderRolesFrom,
  grantablePermissions,
  offeredConsoleRoles,
  offeredPermission,
  isCustomRole,
  messages,
  permissions as catalogue,
  roles as shipped,
  wordFor,
  type FunderRoles,
  type Role,
} from '@pixel-scientists/domain/platform';
import { sameRoleName } from '@pixel-scientists/domain/platform/team';
import type {
  changeShippedRole,
  createTeamRole,
  listTeamRoles,
  removeTeamRole,
  TeamRole,
  updateTeamRole,
} from '@pixel-scientists/domain/platform/team';

import type { Generated } from '@pixel-scientists/db';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import type { Handler } from '../../routes/register.ts';
import { AS_SHIPPED, type LastChange } from '../../routes/stale.ts';
import { tenantWording } from '../settings/wording.ts';

interface RoleRow {
  id: string;
  key: string;
  name: string | null;
  description: string;
  permissions: string[];
  updated_at: Date;
}

type RoleTables = {
  'app.tenant_role': Omit<RoleRow, 'id' | 'updated_at'> & {
    id: Generated<string>;
    updated_at: Generated<Date>;
    tenant_id: string;
    created_at: Generated<Date>;
    created_by: string;
    updated_by: string;
  };
  'app.membership': { roles: string[]; status: string };
  'app.invitation': { roles: string[]; status: string; expires_at: Date };
};

const tables = (tx: TenantTransaction) => tx.$extendTables<RoleTables>();

/** A shipped role is named in the body, and has a row only once the funder changes it. */
export const shippedRoleChange: { lastChange: LastChange } = {
  lastChange: async (tx, _params, body) => {
    const row = await tables(tx)
      .selectFrom('app.tenant_role')
      .select('updated_at')
      .where('key', '=', (body as { readonly key: string }).key)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? AS_SHIPPED;
  },
};

const samePermissions = (one: readonly string[], other: readonly string[]): boolean =>
  one.length === other.length && one.every((permission) => other.includes(permission));

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

/** The funder's rows, by key. */
async function rows(tx: TenantTransaction): Promise<RoleRow[]> {
  return tables(tx)
    .selectFrom('app.tenant_role')
    .select(['id', 'key', 'name', 'description', 'permissions', 'updated_at'])
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

/** The funder's own permissions for its roles, for permissionsFor(). */
export async function funderRoles(tx: TenantTransaction): Promise<FunderRoles> {
  return funderRolesFrom(
    await tables(tx).selectFrom('app.tenant_role').select(['key', 'permissions']).execute(),
  );
}

/**
 * Refuses roles of the funder's own that it does not have, with the field
 * the contract names, before the database's check would.
 */
export async function checkRolesExist(tx: TenantTransaction, names: readonly string[]) {
  const own = names.filter(isCustomRole);
  if (own.length === 0) return;
  const known = new Set((await rows(tx)).map((row) => row.key));
  if (own.some((name) => !known.has(name))) {
    throw new ApiError(400, undefined, {
      errors: [{ field: 'body.roles', message: messages.chooseRole }],
    });
  }
}

/** How many members who are not removed, and pending invitations, hold each role. */
async function holders(tx: TenantTransaction): Promise<Map<string, number>> {
  const db = tables(tx);
  const members = await db
    .selectFrom('app.membership')
    .select('roles')
    .where('status', '<>', 'removed')
    .execute();
  const invited = await db
    .selectFrom('app.invitation')
    .select('roles')
    .where('status', '=', 'pending')
    .where((eb) => eb('expires_at', '>', eb.fn<Date>('now')))
    .execute();
  const count = new Map<string, number>();
  for (const { roles } of [...members, ...invited]) {
    for (const role of roles) count.set(role, (count.get(role) ?? 0) + 1);
  }
  return count;
}

const grantable = (list: readonly string[]) =>
  (grantablePermissions as readonly string[]).filter((permission) => list.includes(permission));

function shippedRole(key: Role, row: RoleRow | undefined, held: Map<string, number>): TeamRole {
  const fixed = (fixedRoles as readonly string[]).includes(key);
  const changed = row !== undefined && !fixed;
  return {
    key,
    id: changed ? row.id : null,
    kind: fixed ? 'fixed' : changed ? 'changed' : 'shipped',
    name: null,
    description: '',
    permissions: changed
      ? grantable(row.permissions)
      : shipped[key].permissions.filter(offeredPermission),
    holders: held.get(key) ?? 0,
    updatedAt: (row?.updated_at ?? AS_SHIPPED).toISOString(),
  };
}

const ownRole = (row: RoleRow, held: Map<string, number>): TeamRole => ({
  key: row.key,
  id: row.id,
  kind: 'own',
  name: row.name,
  description: row.description,
  permissions: grantable(row.permissions),
  holders: held.get(row.key) ?? 0,
  updatedAt: row.updated_at.toISOString(),
});

async function describe(tx: TenantTransaction, key: string): Promise<TeamRole> {
  const all = await rows(tx);
  const row = all.find((candidate) => candidate.key === key);
  const held = await holders(tx);
  if (isCustomRole(key)) {
    if (row === undefined) throw notFound();
    return ownRole(row, held);
  }
  return shippedRole(key as Role, row, held);
}

/** A role of the funder's own as it reads now, for a replay of its creation. */
export async function ownRoleById(tx: TenantTransaction, id: string | null): Promise<TeamRole> {
  const row = (await rows(tx)).find((candidate) => candidate.id === id);
  if (row === undefined || !isCustomRole(row.key)) throw notFound();
  return describe(tx, row.key);
}

export const listTeamRolesHandler: Handler<typeof listTeamRoles> = async ({ tx }) => {
  const all = await rows(tx);
  const held = await holders(tx);
  const byKey = new Map(all.map((row) => [row.key, row]));
  return {
    roles: [
      ...offeredConsoleRoles.map((key) => shippedRole(key, byKey.get(key), held)),
      ...all.filter((row) => isCustomRole(row.key)).map((row) => ownRole(row, held)),
    ],
    grantable: Object.keys(catalogue).filter((permission) =>
      (grantablePermissions as readonly string[]).includes(permission),
    ),
  };
};

/** A key for a new role of the funder's own, from its name, that no row has yet. */
function keyFor(name: string, taken: ReadonlySet<string>): string {
  const slug =
    name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'role';
  for (let index = 1; ; index += 1) {
    const key = `${CUSTOM_ROLE_PREFIX}${slug}${index === 1 ? '' : `_${String(index)}`}`;
    if (!taken.has(key)) return key;
  }
}

/** Refuses a name another role of the funder's own already has, or a shipped role's own label. */
async function checkName(
  tx: TenantTransaction,
  tenant: string,
  all: readonly RoleRow[],
  name: string,
  except: string | null,
): Promise<void> {
  const same = (other: string) => sameRoleName(other, name);
  // A shipped role goes by the funder's own word for it as well.
  const { wording } = await tenantWording(tx, tenant);
  const clash =
    all.some((row) => row.id !== except && row.name !== null && same(row.name)) ||
    (Object.keys(shipped) as Role[]).some(
      (key) => same(shipped[key].label) || same(wordFor(wording, `role.${key}`)),
    );
  if (clash) {
    throw new ApiError(400, undefined, {
      errors: [{ field: 'body.name', message: messages.roleNameTaken }],
    });
  }
}

export const createTeamRoleHandler: Handler<typeof createTeamRole> = async ({
  tx,
  context,
  input,
}) => {
  const { name, description, permissions } = input.body;
  const all = await rows(tx);
  await checkName(tx, context.session.tenant, all, name, null);
  const key = keyFor(name, new Set(all.map((row) => row.key)));
  const by = context.membership.id;
  const created = await tables(tx)
    .insertInto('app.tenant_role')
    .values({
      tenant_id: context.session.tenant,
      key,
      name,
      description,
      permissions,
      created_by: by,
      updated_by: by,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await context.audit.record({
    action: 'platform.role.created',
    entityId: created.id,
    changes: {
      'app.tenant_role.key': { before: null, after: key },
      'app.tenant_role.name': { before: null, after: name },
      'app.tenant_role.permissions': { before: null, after: permissions },
    },
  });
  return describe(tx, key);
};

export const updateTeamRoleHandler: Handler<typeof updateTeamRole> = async ({
  tx,
  context,
  input,
}) => {
  const all = await rows(tx);
  const row = all.find((candidate) => candidate.id === input.params.roleId);
  if (row === undefined || !isCustomRole(row.key)) throw notFound();
  const { name, description, permissions } = input.body;
  // A role made before a word clashed with it can still have its permissions changed.
  if (name !== row.name) await checkName(tx, context.session.tenant, all, name, row.id);
  await tables(tx)
    .updateTable('app.tenant_role')
    .set({ name, description, permissions, updated_by: context.membership.id })
    .where('id', '=', row.id)
    .execute();
  await context.audit.record({
    action: 'platform.role.changed',
    entityId: row.id,
    changes: {
      ...(name === row.name ? {} : { 'app.tenant_role.name': { before: row.name, after: name } }),
      ...(description === row.description
        ? {}
        : { 'app.tenant_role.description': { before: row.description, after: description } }),
      ...(samePermissions(row.permissions, permissions)
        ? {}
        : { 'app.tenant_role.permissions': { before: row.permissions, after: permissions } }),
    },
  });
  return describe(tx, row.key);
};

export const changeShippedRoleHandler: Handler<typeof changeShippedRole> = async ({
  tx,
  context,
  input,
}) => {
  const { key, permissions } = input.body;
  const all = await rows(tx);
  const row = all.find((candidate) => candidate.key === key);
  const before = row?.permissions ?? [...shipped[key].permissions];
  const by = context.membership.id;
  const db = tables(tx);
  const id =
    row === undefined
      ? (
          await db
            .insertInto('app.tenant_role')
            .values({
              tenant_id: context.session.tenant,
              key,
              name: null,
              description: '',
              permissions,
              created_by: by,
              updated_by: by,
            })
            .returning('id')
            .executeTakeFirstOrThrow()
        ).id
      : row.id;
  if (row !== undefined) {
    await db
      .updateTable('app.tenant_role')
      .set({ permissions, updated_by: by })
      .where('id', '=', row.id)
      .execute();
  }
  await context.audit.record({
    action: 'platform.role.changed',
    entityId: id,
    changes: {
      'app.tenant_role.key': { before: key, after: key },
      'app.tenant_role.permissions': { before, after: permissions },
    },
  });
  return describe(tx, key);
};

export const removeTeamRoleHandler: Handler<typeof removeTeamRole> = async ({
  tx,
  context,
  input,
}) => {
  const all = await rows(tx);
  const row = all.find((candidate) => candidate.id === input.params.roleId);
  if (row === undefined) throw notFound();
  if (isCustomRole(row.key) && ((await holders(tx)).get(row.key) ?? 0) > 0) {
    throw new ApiError(409, messages.roleHeld, { reason: 'held' });
  }
  await tables(tx).deleteFrom('app.tenant_role').where('id', '=', row.id).execute();
  // A shipped role is not removed: without its row it is again as it was shipped.
  const own = isCustomRole(row.key);
  await context.audit.record({
    action: own ? 'platform.role.removed' : 'platform.role.changed',
    entityId: row.id,
    changes: {
      'app.tenant_role.key': { before: row.key, after: own ? null : row.key },
      ...(own ? { 'app.tenant_role.name': { before: row.name, after: null } } : {}),
      'app.tenant_role.permissions': {
        before: row.permissions,
        after: own ? null : [...shipped[row.key as Role].permissions],
      },
    },
  });
  return undefined;
};
