// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's lifecycle status and staff roles over time (#205), matched with
// their contracts in apps/api/src/modules.ts. Statuses are only ever added;
// roles are only ever added or ended. Each change is audited with the key,
// the member's id and the dates.

import { funderToday } from '@pixel-scientists/db';
import type { Permission } from '@pixel-scientists/domain/platform';

import type { Lifecycle, RoleInput, StatusInput } from '../../contracts/index.ts';
import { lifecycleMessages } from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { MessageDependencies } from '../messages/context.ts';
import type { Tx } from '../programme/tables.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import { awardDb, currentAward } from './tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type LifecycleTables = {
  'grants.grant_status': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    status: string;
    effective_on: string;
    recorded_by: string;
    created_at: Generated<Date>;
  };
  'grants.grant_role': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    role: string;
    membership_id: string;
    starts_on: string;
    ends_on: string | null;
    created_by: string;
    created_at: Generated<Date>;
  };
};

const lifecycleDb = (tx: Tx) => tx.$extendTables<LifecycleTables>();

// The audited fields, by their classified column ids.
const STATUS = 'grants.grant_status.status';
const EFFECTIVE_ON = 'grants.grant_status.effective_on';
const ROLE = 'grants.grant_role.role';
const MEMBER = 'grants.grant_role.membership_id';
const STARTS_ON = 'grants.grant_role.starts_on';
const ENDS_ON = 'grants.grant_role.ends_on';

type Submission = { params: { submissionId: string } };

const DAY = 24 * 60 * 60 * 1000;

/** The day before `day`, as `YYYY-MM-DD`. */
export const dayBefore = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString().slice(0, 10);

export function lifecycleHandlers(
  deps: Pick<MessageDependencies, 'notFound' | 'refuse'> &
    Pick<GrantsDependencies, 'payments'> & {
      readonly membersWith: (tx: Tx, permission: Permission) => Promise<readonly string[]>;
    },
) {
  async function grantOf(tx: Tx, submissionId: string, lock = false) {
    const application = await submittedApplication(tx, submissionId, { lock });
    if (application === undefined) throw deps.notFound();
    return application;
  }

  async function awarded(tx: Tx, submissionId: string) {
    const application = await grantOf(tx, submissionId, true);
    if ((await currentAward(tx, application.id)).awardMinor === null) {
      throw deps.refuse(409, lifecycleMessages.notAwarded);
    }
    return application;
  }

  /** Whether Payments still holds a payment of the grant, which it would go on to pay (#1129). */
  async function isBeingPaid(tx: Tx, applicationId: string): Promise<boolean> {
    if (deps.payments === undefined) return false;
    const sent = await awardDb(tx)
      .selectFrom('grants.payment')
      .select('id')
      .where('application_id', '=', applicationId)
      .where('requested_at', 'is not', null)
      .execute();
    if (sent.length === 0) return false;
    const states = await deps.payments.states(
      tx,
      sent.map((row) => row.id),
    );
    return [...states.values()].some((state) => state.status !== 'paid');
  }

  async function view(tx: Tx, applicationId: string): Promise<Lifecycle> {
    const db = lifecycleDb(tx);
    const today = await funderToday(tx);
    const [statuses, roles] = await Promise.all([
      db
        .selectFrom('grants.grant_status')
        .select(['id', 'status', 'recorded_by', 'created_at'])
        .select((eb) => eb.cast<string>('effective_on', 'text').as('effective_on'))
        .where('application_id', '=', applicationId)
        .orderBy('effective_on', 'desc')
        .orderBy('created_at', 'desc')
        .execute(),
      db
        .selectFrom('grants.grant_role')
        .select(['id', 'role', 'membership_id'])
        .select((eb) => [
          eb.cast<string>('starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        ])
        .where('application_id', '=', applicationId)
        .execute(),
    ]);
    const names = await namesOf(tx, [
      ...statuses.map((row) => row.recorded_by),
      ...roles.map((row) => row.membership_id),
    ]);
    // Newest first, so the one in force is the first whose day has come (#1134).
    const current = statuses.find((row) => row.effective_on <= today);
    const soonest = statuses.findLast((row) => row.effective_on > today)?.effective_on;
    const next = statuses.find((row) => row.effective_on === soonest);
    const dated = (row: (typeof statuses)[number] | undefined) =>
      row === undefined
        ? null
        : {
            status: row.status as Lifecycle['history'][number]['status'],
            effectiveOn: row.effective_on,
          };
    return {
      status: dated(current),
      next: dated(next),
      history: statuses.map((row) => ({
        id: row.id,
        status: row.status as Lifecycle['history'][number]['status'],
        effectiveOn: row.effective_on,
        recordedBy: { membershipId: row.recorded_by, name: names.get(row.recorded_by) ?? null },
        recordedAt: row.created_at.toISOString(),
      })),
      roles: roles
        .map((row) => ({
          id: row.id,
          role: row.role,
          member: { membershipId: row.membership_id, name: names.get(row.membership_id) ?? null },
          startsOn: row.starts_on,
          endsOn: row.ends_on,
        }))
        .sort(
          (a, b) =>
            Number(a.endsOn !== null) - Number(b.endsOn !== null) ||
            (b.endsOn ?? '').localeCompare(a.endsOn ?? '') ||
            a.role.localeCompare(b.role),
        ),
    };
  }

  async function getLifecycle({ tx, input }: NoteArgs<Submission>): Promise<Lifecycle> {
    const application = await grantOf(tx, input.params.submissionId);
    return view(tx, application.id);
  }

  async function setGrantStatus({
    tx,
    context,
    input,
  }: NoteArgs<Submission & { body: StatusInput }>): Promise<Lifecycle> {
    const application = await awarded(tx, input.params.submissionId);
    if (input.body.status === 'offer_withdrawn' && (await isBeingPaid(tx, application.id))) {
      throw deps.refuse(409, lifecycleMessages.paymentsWaiting);
    }
    const db = lifecycleDb(tx);
    const before = await db
      .selectFrom('grants.grant_status')
      .select('status')
      .where('application_id', '=', application.id)
      // What the new status follows, which is not one from a later day.
      .where('effective_on', '<=', input.body.effectiveOn)
      .orderBy('effective_on', 'desc')
      .orderBy('created_at', 'desc')
      .executeTakeFirst();
    await db
      .insertInto('grants.grant_status')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        status: input.body.status,
        effective_on: input.body.effectiveOn,
        recorded_by: context.membership.id,
      }))
      .execute();
    await context.audit.record({
      action: 'grants.application.status_changed',
      entityId: application.id,
      changes: {
        [STATUS]: { before: before?.status ?? null, after: input.body.status },
        [EFFECTIVE_ON]: { before: null, after: input.body.effectiveOn },
      },
    });
    return view(tx, application.id);
  }

  async function giveGrantRole({
    tx,
    context,
    input,
  }: NoteArgs<Submission & { body: RoleInput }>): Promise<Lifecycle> {
    const application = await awarded(tx, input.params.submissionId);
    const { role, membershipId, startsOn } = input.body;
    if (!(await deps.membersWith(tx, 'grants.applications.read')).includes(membershipId)) {
      throw deps.refuse(400, lifecycleMessages.memberCannotView, [
        { field: 'body.membershipId', message: lifecycleMessages.memberCannotView },
      ]);
    }
    const db = lifecycleDb(tx);
    const current = await db
      .selectFrom('grants.grant_role')
      .select(['id', 'membership_id'])
      .select((eb) => eb.cast<string>('starts_on', 'text').as('starts_on'))
      .where('application_id', '=', application.id)
      .where('role', '=', role)
      .where('ends_on', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (current !== undefined) {
      if (current.membership_id === membershipId) {
        throw deps.refuse(409, lifecycleMessages.sameHolder);
      }
      if (startsOn <= current.starts_on) {
        throw deps.refuse(400, lifecycleMessages.startBeforeCurrent, [
          { field: 'body.startsOn', message: lifecycleMessages.startBeforeCurrent },
        ]);
      }
      await db
        .updateTable('grants.grant_role')
        .set({ ends_on: dayBefore(startsOn) })
        .where('id', '=', current.id)
        .execute();
    }
    await db
      .insertInto('grants.grant_role')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        role,
        membership_id: membershipId,
        starts_on: startsOn,
        created_by: context.membership.id,
      }))
      .execute();
    await context.audit.record({
      action: 'grants.application.role_changed',
      entityId: application.id,
      changes: {
        [ROLE]: { before: null, after: role },
        [MEMBER]: { before: current?.membership_id ?? null, after: membershipId },
        [STARTS_ON]: { before: null, after: startsOn },
      },
    });
    return view(tx, application.id);
  }

  async function endGrantRole({
    tx,
    context,
    input,
  }: NoteArgs<{
    params: { submissionId: string; roleId: string };
    body: { endsOn: string };
  }>): Promise<Lifecycle> {
    const application = await grantOf(tx, input.params.submissionId, true);
    const db = lifecycleDb(tx);
    const role = await db
      .selectFrom('grants.grant_role')
      .select(['id', 'role', 'membership_id'])
      .select((eb) => [
        eb.cast<string>('starts_on', 'text').as('starts_on'),
        eb.cast<string | null>('ends_on', 'text').as('ends_on'),
      ])
      .where('id', '=', input.params.roleId)
      .where('application_id', '=', application.id)
      .forUpdate()
      .executeTakeFirst();
    if (role === undefined) throw deps.notFound();
    if (role.ends_on !== null) throw deps.refuse(409, lifecycleMessages.roleEnded);
    if (input.body.endsOn < role.starts_on) {
      throw deps.refuse(400, lifecycleMessages.endBeforeStart, [
        { field: 'body.endsOn', message: lifecycleMessages.endBeforeStart },
      ]);
    }
    await db
      .updateTable('grants.grant_role')
      .set({ ends_on: input.body.endsOn })
      .where('id', '=', role.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.role_changed',
      entityId: application.id,
      changes: {
        [ROLE]: { before: role.role, after: role.role },
        [MEMBER]: { before: role.membership_id, after: null },
        [ENDS_ON]: { before: null, after: input.body.endsOn },
      },
    });
    return view(tx, application.id);
  }

  return { getLifecycle, setGrantStatus, giveGrantRole, endGrantRole };
}
