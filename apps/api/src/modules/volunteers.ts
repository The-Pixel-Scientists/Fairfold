// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Volunteers composition (ADR 0016, ADR 0076): its routes, the worker's
// reminders and emails to volunteers, and its erasure, merge, subject access
// and warehouse contributions. Every signed-in handler runs in the request's
// transaction, so row-level security keeps each answer in the caller's
// organisation, and the platform has checked the module switch, the
// permission and the step-up window before it runs. The two public routes set
// no tenant: they read through volunteers.public_roles() alone (migration
// 0412), and everything that must read as not found gets the same 404.
//
// Names come through the party module's server and members' names from their
// own person records. The forms a role may ask for are read as a mailing's
// are (forms-invitations.ts): published, open and answered signed in.

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  ensurePersonForUser,
  peopleByEmail,
  peopleByIds,
  peopleByName,
  peopleByUserIds,
  peopleMatching,
  personIdForUser,
} from '@pixel-scientists/party/server';
import type { Kysely } from '@pixel-scientists/db';
import {
  peopleIn,
  portalVolunteerRoutes as portal,
  publicVolunteerRoleListSchema,
  publicVolunteerRoutes,
  shiftEntry,
  volunteersRoutes as routes,
  type Named,
  type PublicVolunteerRoleList,
} from '@pixel-scientists/volunteers/contracts';
import {
  attendanceChange,
  scanVolunteerReminders,
  sendVolunteerNotice,
  sendVolunteerReminder,
  volunteersErasure,
  volunteersHandlers,
  volunteersRepoint,
  volunteersSubjectData,
  volunteersSubjectRules,
  volunteersWarehouse,
} from '@pixel-scientists/volunteers/server';
import { z } from 'zod';

import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { membersWith } from '../platform/members.ts';
import { consoleLink, memberContact } from '../platform/members/contact.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { formInvitations, latestResponse } from './forms-invitations.ts';
import { settingsChange } from './last-changes.ts';
import { newPeople } from './new-people.ts';
import { personEmails } from './person-email.ts';
import type { ModuleFactory } from './types.ts';

/** Migration 0411's queues: the morning scan holds a slot, the send one reminder row's id. */
export const volunteerReminderScanQueue = defineQueue(
  'volunteers.reminder_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

/** Migration 0429's queue: one notice row's id. */
export const volunteerNoticeQueue = defineQueue(
  'volunteers.notice_send',
  'tenant',
  z.strictObject({ noticeId: idSchema }),
);

export const volunteerReminderSendQueue = defineQueue(
  'volunteers.reminder_send',
  'tenant',
  z.strictObject({ reminderId: idSchema }),
);

/** Mail server failures worth another try. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

const MANAGE = 'volunteers.records.manage';

/** A file of 500 volunteers is more than the API takes by default. The proxy lets 1 MiB through. */
const IMPORT_BODY = { bodyLimit: 500_000 };

type Tables = {
  'app.membership': { id: string; user_id: string };
  'app.tenant_module': { module: string; enabled: boolean };
  'volunteers.volunteer': { id: string; person_id: string | null };
};

/** Each member's name on their own person record, by membership id. */
async function memberNames(
  tx: TenantTransaction,
  membershipIds: readonly string[],
): Promise<ReadonlyMap<string, string | null>> {
  if (membershipIds.length === 0) return new Map();
  const members = await tx
    .$extendTables<Tables>()
    .selectFrom('app.membership')
    .select(['id', 'user_id'])
    .where('id', 'in', [...membershipIds])
    .execute();
  const people = await peopleByUserIds(
    tx,
    members.map((member) => member.user_id),
  );
  return new Map(
    members.map((member) => {
      const person = people.get(member.user_id);
      const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
      return [member.id, name === '' ? null : name];
    }),
  );
}

/** The members who may look after a role, by name. One with no name yet cannot be told apart, so is left out. */
async function leads(tx: TenantTransaction): Promise<readonly Named[]> {
  const names = await memberNames(tx, await membersWith(tx, MANAGE));
  return [...names]
    .flatMap(([id, name]) => (name === null ? [] : [{ id, name }]))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

interface PublicRoleRow {
  role_id: string;
  title: string;
  summary: string;
  description: string;
  place: string;
  commitment: string;
  closes_on: string | null;
  intro: string;
}

/** An organisation's open roles, or null for every case that reads as not found. */
async function publicRoles(
  pool: Kysely<unknown>,
  slug: string,
): Promise<PublicVolunteerRoleList | null> {
  const rows = await pool
    .selectFrom((eb) =>
      eb.fn<PublicRoleRow>('volunteers.public_roles', [eb.val(slug)]).as('open_role'),
    )
    .select((eb) => [
      'role_id',
      'title',
      'summary',
      'description',
      'place',
      'commitment',
      eb.cast<string | null>('closes_on', 'text').as('closes_on'),
      'intro',
    ])
    .execute();
  const [first] = rows;
  if (first === undefined) return null;
  const parsed = publicVolunteerRoleListSchema.safeParse({
    intro: first.intro,
    roles: rows.map((row) => ({
      id: row.role_id,
      title: row.title,
      summary: row.summary,
      description: row.description,
      place: row.place,
      commitment: row.commitment,
      closesOn: row.closes_on,
    })),
  });
  // The row's own words stay out of the log: a schema message can quote a value.
  if (!parsed.success) throw new Error('A public volunteering role did not pass its schema.');
  return parsed.data;
}

/** The module composed with `now` as the server clock, so a test can fix it. */
export const volunteersCompositionAt =
  (now: () => Date): ModuleFactory =>
  ({ platform, database, jobs, mail }) => {
    const strangers = newPeople(platform);
    const handlers = volunteersHandlers({
      notFound: platform.notFound,
      refuse: platform.refuse,
      people: peopleByIds,
      peopleMatching,
      peopleByEmail,
      peopleNamed: peopleByName,
      mayAddPeople: strangers.mayAdd,
      addPeople: strangers.addEach,
      personFor: personIdForUser,
      ensurePerson: ensurePersonForUser,
      memberNames,
      leads,
      forms: { ...formInvitations, latestResponse },
      queueNotice: async (tx, noticeId, by) => {
        await sendJob(
          tx,
          volunteerNoticeQueue,
          { noticeId },
          { sender: jobs, requestId: by.requestId, causingUserId: by.membershipId },
          { singletonOn: ['noticeId'] },
        );
      },
      recordConfig: async (tx, authorId, entityType, entityId, changes) => {
        await platform.recordConfig(tx, authorId, entityType, entityId, changes);
      },
      now,
    });
    const { created } = platform;

    /** A volunteer's history is every event in the tool about them, not only those on their own row. */
    const aboutPerson = recordHistory('party.party', 'partyId', { module: 'volunteers' });

    const reminderScanJob: ModuleJob = {
      queue: volunteerReminderScanQueue,
      handler: async (trx, job) => {
        if (!volunteerReminderScanQueue.data.safeParse(job.data).success) {
          throw new JobError('invalid_payload');
        }
        const on = await trx
          .$extendTables<Tables>()
          .selectFrom('app.tenant_module')
          .select('enabled')
          .where('module', '=', 'volunteers')
          .executeTakeFirst();
        if (on?.enabled !== true) return;
        await scanVolunteerReminders(
          trx,
          { now: now(), recipients: await membersWith(trx, MANAGE) },
          async (tx, reminderId) => {
            await sendJob(tx, volunteerReminderSendQueue, { reminderId }, job.context, {
              singletonOn: ['reminderId'],
            });
          },
        );
      },
    };
    const sendReminder = sendVolunteerReminder({
      recipient: (tx, membershipId) => memberContact(tx, membershipId, MANAGE),
      listLink: (tx, state) =>
        consoleLink(tx, mail.consoleAddress ?? null, `/volunteers/checks?state=${state}`),
      send: (email) => mail.sender.send(email),
      transient: (code) => TRANSIENT.has(code),
    });
    const reminderSendJob: ModuleJob = {
      queue: volunteerReminderSendQueue,
      handler: async (trx, job) => {
        const payload = volunteerReminderSendQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        const outcome = await sendReminder(trx, {
          reminderId: payload.data.reminderId,
          requestId: job.context.requestId,
        });
        if (outcome === 'missing') throw new JobError('not_found');
        if (outcome === 'retry') throw new JobError('internal');
      },
    };

    const sendNotice = sendVolunteerNotice(personEmails(mail, 'volunteering'));
    const noticeJob: ModuleJob = {
      queue: volunteerNoticeQueue,
      handler: async (trx, job) => {
        const payload = volunteerNoticeQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        const outcome = await sendNotice(trx, {
          noticeId: payload.data.noticeId,
          requestId: job.context.requestId,
        });
        if (outcome === 'missing') throw new JobError('not_found');
        if (outcome === 'retry') throw new JobError('internal');
      },
    };

    return {
      calendars: [
        {
          like: portal.listMyShifts,
          entries: async ({ tx, context }) =>
            (await handlers.listMyShifts({ tx, context, input: undefined })).shifts
              .filter((shift) => shift.mine && !shift.cancelled)
              .map((shift) => shiftEntry(shift, '/volunteering/shifts')),
        },
      ],
      routes: [
        route(publicVolunteerRoutes.listPublicVolunteerRoles, async ({ input }) => {
          const list = await publicRoles(database.pool, input.params.slug);
          if (list === null) throw platform.notFound();
          return list;
        }),
        route(publicVolunteerRoutes.getPublicVolunteerRole, async ({ input }) => {
          const list = await publicRoles(database.pool, input.params.slug);
          const role = list?.roles.find((found) => found.id === input.params.roleId);
          if (role === undefined) throw platform.notFound();
          return role;
        }),

        route(routes.getVolunteerOverview, handlers.getVolunteerOverview),
        route(routes.getVolunteerFigures, handlers.getVolunteerFigures),
        route(routes.getVolunteerSettings, handlers.getVolunteerSettings),
        route(routes.countVolunteersToClear, handlers.countVolunteersToClear),
        route(routes.setUpVolunteering, handlers.setUpVolunteering),
        route(
          routes.saveVolunteerSettings,
          handlers.saveVolunteerSettings,
          settingsChange('volunteers.setting'),
        ),

        route(routes.listVolunteerRoles, handlers.listVolunteerRoles),
        route(routes.getVolunteerRoleChoices, handlers.getVolunteerRoleChoices),
        route(routes.createVolunteerRole, handlers.createVolunteerRole, {
          replay: ({ tx, context, id }) =>
            handlers.getVolunteerRole({ tx, context, input: { params: { roleId: created(id) } } }),
        }),
        route(routes.getVolunteerRole, handlers.getVolunteerRole),
        route(
          routes.updateVolunteerRole,
          handlers.updateVolunteerRole,
          changeOf('volunteers.role', 'roleId'),
        ),
        route(routes.setVolunteerRoleStatus, handlers.setVolunteerRoleStatus),
        route(routes.removeVolunteerRole, handlers.removeVolunteerRole),
        route(routes.getVolunteerRoleHistory, recordHistory('volunteers.role', 'roleId')),

        route(routes.listVolunteers, handlers.listVolunteers),
        route(routes.addVolunteer, handlers.addVolunteer, {
          replay: ({ tx, context, id }) =>
            handlers.getVolunteer({
              tx,
              context,
              input: { params: { volunteerId: created(id) } },
            }),
        }),
        route(routes.checkVolunteerImport, handlers.checkVolunteerImport, IMPORT_BODY),
        route(routes.importVolunteers, handlers.importVolunteers, {
          // Either every row was added or none was, but for anyone here before, whom the check says.
          replay: ({ input }) => Promise.resolve({ people: peopleIn(input.body.rows), skipped: 0 }),
          ...IMPORT_BODY,
        }),
        route(routes.getVolunteer, handlers.getVolunteer),
        route(
          routes.updateVolunteer,
          handlers.updateVolunteer,
          changeOf('volunteers.volunteer', 'volunteerId'),
        ),
        route(routes.recordVolunteerLeft, handlers.recordVolunteerLeft),
        route(routes.recordVolunteerBack, handlers.recordVolunteerBack),
        route(routes.addVolunteerToRole, handlers.addVolunteerToRole),
        route(routes.readPersonVolunteering, handlers.readPersonVolunteering),
        route(routes.getVolunteerHistory, async ({ tx, context, input }) => {
          const row = await tx
            .$extendTables<Tables>()
            .selectFrom('volunteers.volunteer')
            .select('person_id')
            .where('id', '=', input.params.volunteerId)
            .executeTakeFirst();
          if (row === undefined || row.person_id === null) throw platform.notFound();
          return aboutPerson({
            tx,
            context,
            input: { params: { partyId: row.person_id }, query: input.query },
          });
        }),

        route(routes.listVolunteerApplications, handlers.listVolunteerApplications),
        route(routes.moveVolunteer, handlers.moveVolunteer),
        route(routes.listVolunteerEvidence, handlers.listVolunteerEvidence),
        route(routes.recordEvidence, handlers.recordEvidence),
        route(
          routes.changeEvidence,
          handlers.changeEvidence,
          changeOf('volunteers.evidence', 'evidenceId'),
        ),
        route(routes.removeEvidence, handlers.removeEvidence),
        route(routes.giveThanks, handlers.giveThanks),
        route(routes.removeThanks, handlers.removeThanks),

        route(routes.listVolunteerShifts, handlers.listVolunteerShifts),
        route(routes.createVolunteerShifts, handlers.createVolunteerShifts, {
          replay: handlers.replayShifts,
        }),
        route(routes.getVolunteerShift, handlers.getVolunteerShift),
        route(
          routes.updateVolunteerShift,
          handlers.updateVolunteerShift,
          changeOf('volunteers.shift', 'shiftId'),
        ),
        route(routes.cancelVolunteerShift, handlers.cancelVolunteerShift),
        route(routes.bookVolunteer, handlers.bookVolunteer),
        route(routes.recordAttendance, handlers.recordAttendance, {
          lastChange: (tx, { shiftId = '' }) => attendanceChange(tx, shiftId),
        }),
        route(
          routes.getVolunteerShiftHistory,
          recordHistory('volunteers.shift', 'shiftId', {
            parts: [{ table: 'volunteers.booking', column: 'shift_id' }],
          }),
        ),

        route(routes.listVolunteerHours, handlers.listVolunteerHours),
        route(routes.logVolunteerHours, handlers.logVolunteerHours, {
          replay: ({ tx, context, id }) => handlers.replayHours(tx, context, created(id)),
        }),
        route(
          routes.changeVolunteerHours,
          handlers.changeVolunteerHours,
          changeOf('volunteers.hours', 'hoursId'),
        ),
        route(routes.removeVolunteerHours, handlers.removeVolunteerHours),
        route(routes.settleVolunteerHours, handlers.settleVolunteerHours),

        route(routes.listExpenseClaims, handlers.listExpenseClaims),
        route(routes.makeExpenseClaim, handlers.makeExpenseClaim, {
          replay: ({ tx, context, id }) =>
            handlers.getExpenseClaim({ tx, context, input: { params: { claimId: created(id) } } }),
        }),
        route(routes.getExpenseClaim, handlers.getExpenseClaim),
        route(
          routes.changeExpenseClaim,
          handlers.changeExpenseClaim,
          changeOf('volunteers.expense_claim', 'claimId'),
        ),
        route(routes.addClaimReceipt, handlers.addClaimReceipt, {
          replay: ({ tx, input, id }) =>
            handlers.readReceiptAgain(tx, { ...input.params, fileId: created(id) }),
        }),
        route(routes.downloadClaimReceipt, handlers.downloadClaimReceipt),
        route(routes.removeClaimReceipt, handlers.removeClaimReceipt),
        route(routes.returnExpenseClaim, handlers.returnExpenseClaim),
        route(routes.checkExpenseClaim, handlers.checkExpenseClaim),
        route(routes.decideExpenseClaim, handlers.decideExpenseClaim),
        route(routes.takeBackExpenseClaim, handlers.takeBackExpenseClaim),
        route(routes.payExpenseClaim, handlers.payExpenseClaim),
        route(routes.getExpenseClaimHistory, recordHistory('volunteers.expense_claim', 'claimId')),

        route(portal.getMyVolunteering, handlers.getMyVolunteering),
        route(portal.getApplyState, handlers.getApplyState),
        route(portal.applyToVolunteer, handlers.applyToVolunteer),
        route(portal.withdrawMyRole, handlers.withdrawMyRole),
        route(portal.listMyShifts, handlers.listMyShifts),
        route(portal.takeShift, handlers.takeShift),
        route(portal.giveUpShift, handlers.giveUpShift),
        route(portal.listMyHours, handlers.listMyHours),
        route(portal.logMyHours, handlers.logMyHours),
        route(portal.changeMyHours, handlers.changeMyHours, {
          lastChange: (tx, { hoursId = '' }, _, { session }) =>
            handlers.changed.hours(tx, session, hoursId),
        }),
        route(portal.removeMyHours, handlers.removeMyHours),
        route(portal.listMyClaims, handlers.listMyClaims),
        route(portal.makeMyClaim, handlers.makeMyClaim),
        route(portal.changeMyClaim, handlers.changeMyClaim, {
          lastChange: (tx, { claimId = '' }, _, { session }) =>
            handlers.changed.claim(tx, session, claimId),
        }),
        route(portal.withdrawMyClaim, handlers.withdrawMyClaim),
        route(portal.addMyReceipt, handlers.addMyReceipt, {
          replay: ({ tx, context, input, id }) =>
            handlers.readMyReceiptAgain(tx, context, { ...input.params, fileId: created(id) }),
        }),
        route(portal.getMyReceipt, handlers.getMyReceipt),
        route(portal.removeMyReceipt, handlers.removeMyReceipt),
      ],
      jobs: [reminderScanJob, reminderSendJob, noticeJob],
      erasure: [volunteersErasure],
      warehouse: [volunteersWarehouse],
      subjectData: [volunteersSubjectData],
      repoints: [volunteersRepoint],
      subjectRules: volunteersSubjectRules,
      openToAll: [
        {
          module: 'volunteers',
          open: async (slug) => (await publicRoles(database.pool, slug)) !== null,
        },
      ],
    };
  };

export const volunteersComposition: ModuleFactory = volunteersCompositionAt(() => new Date());
