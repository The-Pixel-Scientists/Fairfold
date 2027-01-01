// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Membership composition (ADR 0016, ADR 0078): its routes, the worker's
// jobs, and its erasure, merge, subject access and warehouse contributions.
// Every signed-in handler runs in the request's transaction, so row-level
// security keeps each answer in the caller's organisation, and the platform
// has checked the module switch, the permission and the step-up window
// before it runs. The two public routes set no tenant: they read through
// membership.public_grades() and membership.public_directory() alone
// (migration 0451), and an organisation with nothing to show reads the same
// as one that does not exist.
//
// Names come through the party module's server, and staff's names from their
// own person records. Members' events are rows in the record Communications
// keeps, read and written through the engage module, so an event is never
// kept twice. The forms a grade may ask for are read as a mailing's are
// (forms-invitations.ts): published, open and answered signed in.
//
// The worker asks members to renew and reminds them. It never ends a
// membership, starts one or takes money.

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { sharedEvents } from '@pixel-scientists/engage/server';
import {
  applicantsMatching,
  contactDetails,
  contactsOfEach,
  ensurePersonForUser,
  isCurrentContact,
  organisationNames,
  organisationsByName,
  organisationsOfContact,
  partiesGone,
  peopleByEmail,
  peopleByIds,
  peopleByName,
  personIdForUser,
} from '@pixel-scientists/party/server';
import {
  memberEventEntry,
  membershipRoutes as routes,
  portalMembershipRoutes as portal,
  publicMembershipRoutes,
} from '@pixel-scientists/membership/contracts';
import {
  memberAttendanceChange,
  membershipErasure,
  membershipHandlers,
  membershipRepoint,
  membershipSubjectData,
  membershipSubjectRules,
  membershipWarehouse,
  publicDirectory,
  publicMembership,
  reviewDecisionChange,
  scanMemberships,
  sendMemberNotice,
} from '@pixel-scientists/membership/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { memberNames } from '../platform/members/names.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { jobActor } from '../worker/job-actor.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { memberEventChange, settingsChange, within } from './last-changes.ts';
import { certificatePdf } from './membership-certificate.ts';
import { formInvitations, formResponse, latestResponse } from './forms-invitations.ts';
import { newPeople } from './new-people.ts';
import { personEmails } from './person-email.ts';
import type { ModuleFactory } from './types.ts';

/** Migration 0449's queues: the daily scan holds a slot, the send one notice row's id. */
export const membershipDailyQueue = defineQueue(
  'membership.daily_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const memberNoticeQueue = defineQueue(
  'membership.notice_send',
  'tenant',
  z.strictObject({ noticeId: idSchema }),
);

/** A file of 500 members, or a statement of 1,000 payments, is more than the API takes by default. The proxy lets 1 MiB through. */
const IMPORT_BODY = { bodyLimit: 500_000 };

type Tables = { 'app.tenant_module': { module: string; enabled: boolean } };

/** Organisations by name, with whether each is still current, as people are read. */
async function organisationLabels(tx: TenantTransaction, ids: readonly string[]) {
  const names = await organisationNames(tx, ids);
  const gone = await partiesGone(tx, [...names.keys()]);
  return new Map([...names].map(([id, name]) => [id, { name, current: !gone.has(id) }]));
}

/** The module composed with `now` as the server clock, so a test can fix it. */
export const membershipCompositionAt =
  (now: () => Date): ModuleFactory =>
  ({ platform, database, jobs, mail }) => {
    const people = newPeople(platform);
    const handlers = membershipHandlers({
      notFound: platform.notFound,
      refuse: platform.refuse,
      people: peopleByIds,
      organisations: organisationLabels,
      partiesMatching: applicantsMatching,
      peopleByEmail,
      partiesNamed: (tx, kind, names) =>
        (kind === 'person' ? peopleByName : organisationsByName)(tx, names),
      mayAddPeople: people.mayAdd,
      addPeople: people.addEach,
      contactsOf: contactsOfEach,
      isContact: isCurrentContact,
      organisationsOf: async (tx, personId) =>
        (await organisationsOfContact(tx, personId)).map(({ id, name }) => ({ id, name })),
      emailOf: async (tx, personId) => (await contactDetails(tx, personId))?.email ?? null,
      personFor: personIdForUser,
      ensurePerson: ensurePersonForUser,
      memberNames,
      certificatePdf: certificatePdf(now),
      forms: {
        options: (tx) => formInvitations.options(tx),
        takes: (tx, formId) => formInvitations.takes(tx, formId),
        latestResponse,
        response: formResponse,
      },
      events: sharedEvents,
      queueNotice: async (tx, noticeId, by) => {
        await sendJob(
          tx,
          memberNoticeQueue,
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

    const dailyJob: ModuleJob = {
      queue: membershipDailyQueue,
      handler: async (trx, job) => {
        if (!membershipDailyQueue.data.safeParse(job.data).success) {
          throw new JobError('invalid_payload');
        }
        const on = await trx
          .$extendTables<Tables>()
          .selectFrom('app.tenant_module')
          .select('enabled')
          .where('module', '=', 'membership')
          .executeTakeFirst();
        if (on?.enabled !== true) return;
        await scanMemberships(trx, {
          now: now(),
          isContact: isCurrentContact,
          queue: async (tx, noticeId) => {
            await sendJob(tx, memberNoticeQueue, { noticeId }, job.context, {
              singletonOn: ['noticeId'],
            });
          },
          record: (tx, event) => recordAudit(tx, jobActor(job), event),
        });
      },
    };
    const sendNotice = sendMemberNotice(personEmails(mail, 'my-membership'));
    const noticeJob: ModuleJob = {
      queue: memberNoticeQueue,
      handler: async (trx, job) => {
        const payload = memberNoticeQueue.data.safeParse(job.data);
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
          like: portal.listMyEvents,
          entries: async ({ tx, context }) => {
            const { coming } = await handlers.listMyEvents({ tx, context, input: undefined });
            return coming
              .filter((event) => event.mine !== null && !event.over && !event.cancelled)
              .map((event) => memberEventEntry(event, '/my-membership/events'));
          },
        },
      ],
      routes: [
        route(publicMembershipRoutes.getPublicMembership, async ({ input }) => {
          const found = await publicMembership(database.pool, input.params.slug);
          if (found === null) throw platform.notFound();
          return found;
        }),
        route(publicMembershipRoutes.searchPublicDirectory, async ({ input }) => {
          const page = await publicDirectory(database.pool, input.params.slug, input.body);
          if (page === null) throw platform.notFound();
          return page;
        }),

        route(routes.getMembershipOverview, handlers.getMembershipOverview),
        route(routes.getMembershipFigures, handlers.getMembershipFigures),
        route(routes.getMembershipSettings, handlers.getMembershipSettings),
        route(routes.setUpMembership, handlers.setUpMembership),
        route(
          routes.saveMembershipSettings,
          handlers.saveMembershipSettings,
          settingsChange('membership.setting'),
        ),
        route(routes.countMembersToClear, handlers.countMembersToClear),

        route(routes.searchMembers, handlers.searchMembers),
        route(routes.getMemberChoices, handlers.getMemberChoices),
        route(routes.findOrganisationsToJoin, handlers.findOrganisationsToJoin),
        route(routes.listOrganisationContacts, handlers.listOrganisationContacts),
        route(routes.addMembershipMember, handlers.addMembershipMember, {
          replay: ({ tx, context, id }) =>
            handlers.getMembershipMember({
              tx,
              context,
              input: { params: { memberId: created(id) } },
            }),
        }),
        route(routes.checkMemberImport, handlers.checkMemberImport, IMPORT_BODY),
        route(routes.importMembers, handlers.importMembers, {
          // Either every row was added or none was, but for anyone here before, whom the check says.
          replay: ({ input }) => Promise.resolve({ done: input.body.rows.length, skipped: 0 }),
          ...IMPORT_BODY,
        }),
        route(routes.getMembershipMember, handlers.getMembershipMember),
        route(routes.downloadMemberCertificate, handlers.downloadMemberCertificate),
        route(
          routes.updateMembershipMember,
          handlers.updateMembershipMember,
          changeOf('membership.member', 'memberId'),
        ),
        route(routes.changeMemberGrade, handlers.changeMemberGrade),
        route(routes.recordMemberLeaving, handlers.recordMemberLeaving),
        route(routes.renewMembers, handlers.renewMembers),
        route(routes.lapseMembers, handlers.lapseMembers),
        route(
          routes.getMembershipMemberHistory,
          recordHistory('membership.member', 'memberId', {
            parts: [
              ...['application', 'charge', 'booking', 'directory_entry'].map((table) => ({
                table: `membership.${table}`,
                column: 'member_id',
              })),
              // Their development has its own page, with its own permission.
              ...['plan', 'activity', 'review_member'].map((table) => ({
                table: `membership.${table}`,
                column: 'member_id',
                permission: 'membership.development.read' as const,
              })),
            ],
          }),
        ),
        route(routes.readPartyMembership, handlers.readPartyMembership),

        route(routes.searchMembershipApplications, handlers.searchMembershipApplications),
        route(routes.addMembershipApplication, handlers.addMembershipApplication, {
          replay: ({ tx, context, id }) =>
            handlers.getMembershipApplication({
              tx,
              context,
              input: { params: { applicationId: created(id) } },
            }),
        }),
        route(routes.getMembershipApplication, handlers.getMembershipApplication),
        route(routes.askMembershipApproval, handlers.askMembershipApproval),
        route(routes.takeBackMembershipApproval, handlers.takeBackMembershipApproval),
        route(routes.decideMembershipApplication, handlers.decideMembershipApplication),

        route(routes.searchMembershipCharges, handlers.searchMembershipCharges),
        route(routes.addMembershipCharges, handlers.addMembershipCharges, {
          // One request asks many members, and either all of them were asked or none.
          replay: ({ input }) => Promise.resolve({ done: input.body.memberIds.length, skipped: 0 }),
        }),
        route(routes.payMembershipCharges, handlers.payMembershipCharges),
        route(routes.checkStatement, handlers.checkStatement, IMPORT_BODY),
        route(routes.recordStatement, handlers.recordStatement, {
          // Either every payment was recorded or none was.
          replay: ({ input }) => Promise.resolve({ done: input.body.rows.length, skipped: 0 }),
        }),
        route(routes.writeOffMembershipCharges, handlers.writeOffMembershipCharges),
        route(routes.getMembershipCharge, handlers.getMembershipCharge),
        route(
          routes.changeMembershipCharge,
          handlers.changeMembershipCharge,
          within('membership.member', 'member_id', ['membership.charge', 'chargeId']),
        ),
        route(routes.cancelMembershipCharge, handlers.cancelMembershipCharge),
        route(routes.recordMembershipPayment, handlers.recordMembershipPayment, {
          replay: ({ tx, context, input }) =>
            handlers.getMembershipCharge({ tx, context, input: { params: input.params } }),
        }),
        route(routes.refundMembershipCharge, handlers.refundMembershipCharge, {
          replay: ({ tx, context, input }) =>
            handlers.getMembershipCharge({ tx, context, input: { params: input.params } }),
        }),
        route(routes.takeBackMembershipPayment, handlers.takeBackMembershipPayment),
        route(
          routes.getMembershipChargeHistory,
          recordHistory('membership.charge', 'chargeId', {
            parts: { table: 'membership.payment', column: 'charge_id' },
          }),
        ),

        route(routes.listMemberEvents, handlers.listMemberEvents),
        route(routes.createMemberEvent, handlers.createMemberEvent, {
          replay: ({ tx, context, id }) =>
            handlers.getMemberEvent({ tx, context, input: { params: { eventId: created(id) } } }),
        }),
        route(routes.getMemberEvent, handlers.getMemberEvent),
        route(routes.updateMemberEvent, handlers.updateMemberEvent, memberEventChange),
        route(routes.cancelMemberEvent, handlers.cancelMemberEvent),
        route(routes.bookMemberPlace, handlers.bookMemberPlace),
        route(routes.cancelMemberPlace, handlers.cancelMemberPlace),
        route(routes.recordMemberAttendance, handlers.recordMemberAttendance, {
          lastChange: (tx, { eventId = '' }) =>
            memberAttendanceChange(tx, { events: sharedEvents }, eventId),
        }),

        route(routes.searchMemberDevelopment, handlers.searchMemberDevelopment),
        route(routes.getMemberDevelopment, handlers.getMemberDevelopment),
        route(routes.downloadMemberEvidence, handlers.downloadMemberEvidence),
        route(routes.listDevelopmentReviews, handlers.listDevelopmentReviews),
        route(routes.countReviewPool, handlers.countReviewPool),
        route(routes.drawDevelopmentReview, handlers.drawDevelopmentReview, {
          replay: ({ tx, context, id }) =>
            handlers.getDevelopmentReview({
              tx,
              context,
              input: { params: { reviewId: created(id) } },
            }),
        }),
        route(routes.getDevelopmentReview, handlers.getDevelopmentReview),
        route(routes.decideDevelopmentReview, handlers.decideDevelopmentReview, {
          lastChange: (tx, { reviewId = '', memberId = '' }) =>
            reviewDecisionChange(tx, reviewId, memberId),
        }),
        route(routes.closeDevelopmentReview, handlers.closeDevelopmentReview),

        route(portal.getMyMemberships, handlers.getMyMemberships),
        route(portal.getJoinState, handlers.getJoinState),
        route(portal.getGradeState, handlers.getGradeState),
        route(portal.applyForMembership, handlers.applyForMembership),
        route(portal.withdrawMyMembershipApplication, handlers.withdrawMyMembershipApplication),
        route(portal.renewMyMembership, handlers.renewMyMembership),
        route(portal.leaveMyMembership, handlers.leaveMyMembership),
        route(portal.saveMyDirectoryEntry, handlers.saveMyDirectoryEntry, {
          lastChange: (tx, { memberId = '' }, _, { session }) =>
            handlers.changed.directoryEntry(tx, session, memberId),
        }),
        route(portal.searchMembersDirectory, handlers.searchMembersDirectory),
        route(portal.listMyEvents, handlers.listMyEvents),
        route(portal.bookMyPlace, handlers.bookMyPlace),
        route(portal.cancelMyPlace, handlers.cancelMyPlace),
        route(portal.getMyDevelopment, handlers.getMyDevelopment),
        route(portal.saveMyPlan, handlers.saveMyPlan, {
          lastChange: (tx, _, __, { session, query }) =>
            handlers.changed.plan(tx, session, query['year'] as number | undefined),
        }),
        route(portal.addMyGoal, handlers.addMyGoal),
        route(portal.saveMyGoal, handlers.saveMyGoal, {
          lastChange: (tx, { goalId = '' }, _, { session }) =>
            handlers.changed.goal(tx, session, goalId),
        }),
        route(portal.removeMyGoal, handlers.removeMyGoal),
        route(portal.logMyActivity, handlers.logMyActivity),
        route(portal.saveMyActivity, handlers.saveMyActivity, {
          lastChange: (tx, { activityId = '' }, _, { session }) =>
            handlers.changed.activity(tx, session, activityId),
        }),
        route(portal.removeMyActivity, handlers.removeMyActivity),
        route(portal.addMyEvidence, handlers.addMyEvidence, {
          replay: ({ tx, context, input, id }) =>
            handlers.readMyEvidence(tx, context, {
              activityId: input.params.activityId,
              fileId: created(id),
            }),
        }),
        route(portal.downloadMyCertificate, handlers.downloadMyCertificate),
        route(portal.getMyEvidence, handlers.getMyEvidence),
        route(portal.removeMyEvidence, handlers.removeMyEvidence),
        route(portal.sendMyReview, handlers.sendMyReview),
      ],
      jobs: [dailyJob, noticeJob],
      erasure: [membershipErasure({ events: sharedEvents })],
      warehouse: [membershipWarehouse],
      subjectData: [membershipSubjectData],
      repoints: [membershipRepoint({ events: sharedEvents })],
      subjectRules: membershipSubjectRules,
      openToAll: [
        {
          module: 'membership',
          open: async (slug) => (await publicMembership(database.pool, slug)) !== null,
        },
      ],
    };
  };

export const membershipComposition: ModuleFactory = membershipCompositionAt(() => new Date());
