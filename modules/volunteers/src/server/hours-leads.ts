// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who confirms hours, where the organisation asks for whoever looks after a
// role. Hours in a role nobody looks after are for anybody to confirm, and so
// are a lead's own. A lead who has left, or may no longer work with
// volunteers, holds nobody up: theirs counts as a role nobody looks after.

import type { Named } from '../contracts/index.ts';
import {
  volunteersDb,
  type Tx,
  type VolunteersContext,
  type VolunteersDependencies,
} from './context.ts';
import { readRules } from './settings.ts';

export const hoursRows = (tx: Tx) => volunteersDb(tx).selectFrom('volunteers.hours as h');

type HoursRows = ReturnType<typeof hoursRows>;

export interface HoursLeads {
  /** Whether the organisation asks for a role's lead at all. */
  readonly asked: boolean;
  /** The lead this volunteer's hours in the role wait for, or null where the caller will do. */
  waitsFor(roleId: string, volunteerId: string): Named | null;
  /** The logged hours the caller can confirm: not their own, and not another lead's to confirm. */
  confirmable(rows: HoursRows): HoursRows;
}

export async function readHoursLeads(
  deps: VolunteersDependencies,
  tx: Tx,
  context: VolunteersContext,
): Promise<HoursLeads> {
  const db = volunteersDb(tx);
  const me = context.membership.id;
  const rules = await readRules(tx);
  const asked = rules !== null && rules.hours_need_confirming && rules.lead_confirms_hours;
  const roles = asked
    ? await db
        .selectFrom('volunteers.role as r')
        .innerJoin('app.membership as m', 'm.id', 'r.lead_id')
        .select(['r.id', 'r.lead_id', 'm.user_id'])
        .where('r.lead_id', '!=', me)
        .execute()
    : [];
  const members = new Map(
    roles.length === 0 ? [] : (await deps.leads(tx)).map((member) => [member.id, member]),
  );

  /** The volunteer record of an account's own person, for each account asked about. */
  const own = new Map<string, string | null>();
  for (const userId of new Set([context.session.userId, ...roles.map((role) => role.user_id)])) {
    const personId = await deps.personFor(tx, userId);
    const row =
      personId === null
        ? undefined
        : await db
            .selectFrom('volunteers.volunteer')
            .select('id')
            .where('person_id', '=', personId)
            .executeTakeFirst();
    own.set(userId, row?.id ?? null);
  }

  const held = new Map(
    roles.flatMap((role) => {
      const lead = role.lead_id === null ? undefined : members.get(role.lead_id);
      const leads = own.get(role.user_id) ?? null;
      return lead === undefined ? [] : [[role.id, { lead, own: leads }] as const];
    }),
  );
  const mine = own.get(context.session.userId) ?? null;

  return {
    asked,
    waitsFor(roleId, volunteerId) {
      const role = held.get(roleId);
      return role === undefined || role.own === volunteerId ? null : role.lead;
    },
    confirmable(rows) {
      let left = rows.where('h.status', '=', 'logged');
      if (mine !== null) left = left.where('h.volunteer_id', '!=', mine);
      for (const [roleId, role] of held) {
        left = left.where((eb) =>
          eb.or([
            eb('h.role_id', '!=', roleId),
            ...(role.own === null ? [] : [eb('h.volunteer_id', '=', role.own)]),
          ]),
        );
      }
      return left;
    },
  };
}
