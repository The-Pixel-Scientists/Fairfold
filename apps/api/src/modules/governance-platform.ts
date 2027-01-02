// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Governance's registers and trustees' pages need of the platform and
// the shared record (#394, ADR 0069), and the check of reviewers' declared
// interests that Grants asks for. Governance never reads a membership, a
// task or an account itself (ADR 0016).

import type { JobSender } from '@pixel-scientists/db/jobs';
import { isRoleOf, moduleOn, productName } from '@pixel-scientists/domain/platform';
import type { Role } from '@pixel-scientists/domain/platform';
import {
  isTrustee,
  reviewConflicts,
  type GovernanceDependencies,
  type MemberLabel,
} from '@pixel-scientists/governance/server';
import { tellOfInterest } from '@pixel-scientists/grants/server';
import { peopleByUserIds, personAccounts } from '@pixel-scientists/party/server';

import { recordAudit } from '../audit/writer.ts';
import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { openTo } from '../membership-status.ts';
import { membersWith } from '../platform/members.ts';
import { memberNames } from '../platform/members/names.ts';
import { tasksPlatform } from '../platform/tasks/index.ts';
import { ApiError } from '../problems.ts';
import { emailAboutComment, emailAboutProposal } from './governance-emails.ts';
import { ownPerson } from './own-person.ts';
import type { Mail } from './types.ts';

type Tables = {
  'app.membership': {
    id: string;
    user_id: string;
    roles: string[];
    status: string;
    updated_by: string;
  };
  'app.task': { id: string; status: string };
  'app.tenant': { slug: string; name: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

const tables = (tx: TenantTransaction) => tx.$extendTables<Tables>();

const TRUSTEE = 'trustee' satisfies Role;

async function members(tx: TenantTransaction): Promise<MemberLabel[]> {
  const rows = await tables(tx)
    .selectFrom('app.membership')
    .select(['id', 'user_id', 'roles', 'status'])
    .where(openTo('portal'))
    .orderBy('id')
    .execute();
  const labelled = rows
    .map((row) => ({
      id: row.id,
      userId: row.user_id,
      staff: row.status === 'active' && row.roles.some((role) => isRoleOf(role, 'console')),
      trustee: row.roles.includes(TRUSTEE),
    }))
    .filter(({ staff, trustee }) => staff || trustee);
  const people = await peopleByUserIds(
    tx,
    labelled.map(({ userId }) => userId),
  );
  return labelled.map(({ userId, ...member }) => {
    const person = people.get(userId);
    const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
    return { ...member, name: name === '' ? null : name };
  });
}

async function openTasks(tx: TenantTransaction, taskIds: readonly string[]): Promise<Set<string>> {
  if (taskIds.length === 0) return new Set();
  const rows = await tables(tx)
    .selectFrom('app.task')
    .select('id')
    .where('id', 'in', [...taskIds])
    .where('status', '=', 'open')
    .execute();
  return new Set(rows.map((row) => row.id));
}

function trustees(mail: Mail): GovernanceDependencies['trustees'] {
  return {
    ownPerson,
    async membershipOf(tx, personId) {
      const userId = (await personAccounts(tx, [personId])).get(personId)?.userId ?? null;
      return userId === null ? null : activeMembership(tx, userId);
    },
    async emails(tx, personIds) {
      const accounts = await personAccounts(tx, personIds);
      return new Map([...accounts].map(([id, { email }]) => [id, email]));
    },
    async setRole(tx, { membership, requestId }, membershipId, holds) {
      const { roles: before } = await tables(tx)
        .selectFrom('app.membership')
        .select('roles')
        .where('id', '=', membershipId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const others = before.filter((role) => role !== TRUSTEE);
      const after = holds ? [...others, TRUSTEE] : others;
      // The database keeps no membership without a role; one with no other stays as it is.
      if (before.includes(TRUSTEE) === holds || after.length === 0) return;
      await tables(tx)
        .updateTable('app.membership')
        .set({ roles: after, updated_by: membership.id })
        .where('id', '=', membershipId)
        .execute();
      await recordAudit(
        tx,
        { kind: 'user', membershipId: membership.id, requestId },
        {
          action: 'platform.membership.roles_changed',
          entityId: membershipId,
          changes: { 'app.membership.roles': { before, after } },
        },
      );
    },
    async invite(tx, { requestId }, to, token) {
      const tenant = await tables(tx)
        .selectFrom('app.tenant')
        .select(['slug', 'name'])
        .executeTakeFirstOrThrow();
      const sent = await mail.sender.send({
        to,
        subject: `Your board papers at ${tenant.name}`,
        text: [
          `${tenant.name} has invited you to see your meetings, board papers, decisions and declarations on ${productName}.`,
          'To accept, open this link within 14 days:',
          `${mail.portalOrigin}/${encodeURIComponent(tenant.slug)}/board/join#token=${token}`,
          'You will need to sign in, or create an account with this email address, first. If you did not expect this invitation, ignore this email.',
        ].join('\n\n'),
        requestId,
      });
      if (!sent.sent) {
        throw new ApiError(503, 'The invitation could not be sent. Try again in a few minutes.', {
          reason: sent.code,
        });
      }
    },
  };
}

/** An account's membership at the transaction's tenant, while it opens the portal. */
const activeMembership = async (tx: TenantTransaction, userId: string): Promise<string | null> =>
  (
    await tables(tx)
      .selectFrom('app.membership')
      .select('id')
      .where('user_id', '=', userId)
      .where(openTo('portal'))
      .executeTakeFirst()
  )?.id ?? null;

/**
 * The trustees' pages (ADR 0004, ADR 0069): only for an account the tenant has let in. Which
 * groups they sit on today, and so which meeting they may open, is checked by each handler.
 */
export const governanceResolvers = {
  own_board: async ({
    tx,
    userId,
  }: {
    tx: TenantTransaction;
    userId: string;
  }): Promise<boolean> => {
    const membership = await activeMembership(tx, userId);
    return membership !== null && isTrustee(tx, membership);
  },
};

/** What Governance's registers and trustees' pages are given. */
export const governancePlatform = (
  mail: Mail,
  jobs: JobSender,
): Pick<
  GovernanceDependencies,
  | 'memberNames'
  | 'members'
  | 'membersWith'
  | 'openTasks'
  | 'trustees'
  | 'emailAboutProposal'
  | 'emailAboutComment'
  | 'tellOfReviews'
> => ({
  memberNames,
  members,
  membersWith,
  openTasks,
  trustees: trustees(mail),
  emailAboutProposal: emailAboutProposal(jobs),
  emailAboutComment: emailAboutComment(jobs),
  async tellOfReviews(tx, context, { personId, membershipIds, organisationId }) {
    const own = await trustees(mail).membershipOf(tx, personId);
    await tellOfInterest(
      tx,
      tasksPlatform,
      // The context is the request's own; the audit's actions are its caller's to name.
      (context as unknown as MemberContext).audit,
      [...membershipIds, ...(own === null ? [] : [own])],
      organisationId,
    );
  },
});

/** Which reviewers have declared an interest in an applicant; none where Governance is off. */
export const reviewerInterests =
  (today: (tx: TenantTransaction) => Promise<string>) =>
  async (
    tx: TenantTransaction,
    membershipIds: readonly string[],
    organisationIds: readonly string[],
  ) => {
    const stored = await tables(tx)
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'governance')
      .executeTakeFirst();
    if (!moduleOn('governance', stored?.enabled) || membershipIds.length === 0) {
      return { rule: 'warn' as const, interests: [] };
    }
    const memberships = await tables(tx)
      .selectFrom('app.membership')
      .select(['id', 'user_id'])
      .where('id', 'in', [...membershipIds])
      .execute();
    const people = await peopleByUserIds(
      tx,
      memberships.map((row) => row.user_id),
    );
    const personOf = new Map(
      memberships.flatMap((row) => {
        const person = people.get(row.user_id);
        return person === undefined ? [] : [[row.id, person.personId] as const];
      }),
    );
    return reviewConflicts(tx, {
      personOf,
      membershipIds,
      organisationIds,
      today: await today(tx),
    });
  };
