// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The privacy module's composition (ADR 0016): its routes, its erasure and
// party re-point contributions, built from the platform's dependencies. Every
// handler runs in the request's transaction, so row-level security keeps each
// answer in the caller's tenant, and the platform has checked the module
// switch, the permission and the step-up window before it runs. The module's
// audit subject rules are part of its composition, which the audit writer
// reads.
//
// Erasure from a request starts the platform's own erasure (the same handlers
// as POST /console/erasure-requests), as the session's member in the request's
// transaction. An export from a request writes the platform's subject access
// job request the same way (privacy-subject-export.ts); the platform's worker
// job makes the file, with privacy's own subject data among the rows. The
// consent history is party's read, which checks its own permission again.

import {
  ALL_MARKETING,
  consentPurposesIn,
  partyConsentCounts,
  partyConsentHistory,
  partiesGone,
  partyErasureTarget,
  peopleByIds,
  recordStop,
} from '@pixel-scientists/party/server';
import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { LANGUAGE, readWording, wordFor } from '@pixel-scientists/domain/platform';
import type { Permission, Wording } from '@pixel-scientists/domain/platform';
import {
  calendarDateIn,
  privacyRoutes as routes,
  subjectActionRoutes,
  type RequestColleague,
} from '@pixel-scientists/privacy/contracts';
import {
  overviewHandlers,
  privacyErasure,
  privacyHandlers,
  privacyHold,
  privacyRepoint,
  privacySubjectData,
  privacyWarehouse,
  privacySubjectRules,
  scanDeadlineReminders,
  scanRequestReminders,
  sendDeadlineReminder,
  sendRequestReminder,
  type DeadlineSubject,
  type SubjectRights,
} from '@pixel-scientists/privacy/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { daysOffOf } from '../platform/days-off.ts';
import { membersWith } from '../platform/members.ts';
import { consoleLink, memberContact } from '../platform/members/contact.ts';
import { memberNames } from '../platform/members/names.ts';
import { readErasureRequestHandler, requestErasureHandler } from '../platform/erasure/request.ts';
import { teamMemberships } from '../platform/team/read.ts';
import { ApiError } from '../problems.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { startSubjectExport, subjectExportStatus } from './privacy-subject-export.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { stopHasher } from './consent.ts';
import { settingsChange } from './last-changes.ts';
import { ownPerson } from './own-person.ts';
import type { ModuleFactory } from './types.ts';

/** Migration 0390's queues: the morning scan holds a slot, the send one reminder row's id. */
export const requestReminderScanQueue = defineQueue(
  'privacy.request_reminder_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const requestReminderSendQueue = defineQueue(
  'privacy.request_reminder_send',
  'tenant',
  z.strictObject({ reminderId: idSchema }),
);

/** Migration 0469's: one email about a breach's 72 hours, or a review of an impact assessment or a hold. */
export const deadlineReminderSendQueue = defineQueue(
  'privacy.deadline_reminder_send',
  'tenant',
  z.strictObject({ reminderId: idSchema }),
);

/** Mail server failures worth another try. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

const MANAGE = 'privacy.requests.manage';
const SEND = 'privacy.requests.send';

/** What someone needs to be emailed about each kind of record, and to open it. */
const MANAGES = {
  breach: 'privacy.breaches.manage',
  dpia: 'privacy.dpias.manage',
  hold: 'privacy.holds.manage',
} as const satisfies Record<DeadlineSubject, Permission>;

type WorkerTables = {
  'app.tenant': { timezone: string; name: string; slug: string; wording: unknown };
  'app.tenant_module': { module: string; enabled: boolean };
};

const timeZoneOf = async (tx: TenantTransaction): Promise<string> =>
  (
    await tx
      .$extendTables<WorkerTables>()
      .selectFrom('app.tenant')
      .select('timezone')
      .executeTakeFirstOrThrow()
  ).timezone;

/** The words the tenant uses in place of the shipped ones. */
const ownWords = async (tx: TenantTransaction): Promise<Wording> =>
  readWording(
    (
      await tx
        .$extendTables<WorkerTables>()
        .selectFrom('app.tenant')
        .select('wording')
        .executeTakeFirstOrThrow()
    ).wording,
  );

/** The team's active members by name, those with no name last. An applicant is never on it. */
async function colleagues(tx: TenantTransaction): Promise<RequestColleague[]> {
  const active = (await teamMemberships(tx, { lock: false })).filter(
    ({ status }) => status === 'active',
  );
  const names = await memberNames(
    tx,
    active.map(({ id }) => id),
  );
  return active
    .map(({ id }) => ({ id, name: names.get(id) ?? null }))
    .sort((one, other) =>
      one.name === null || other.name === null
        ? Number(one.name === null) - Number(other.name === null)
        : one.name.localeCompare(other.name, LANGUAGE),
    );
}

/** Whether Data Protection is on for the tenant. */
async function isOn(tx: TenantTransaction): Promise<boolean> {
  const db = tx.$extendTables<WorkerTables>();
  const on = await db
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'privacy')
    .executeTakeFirst();
  return on?.enabled === true;
}

/**
 * The module composed with `now` as the server clock every deadline is judged
 * by, so a test can fix it. A due date moves past a weekend and past the
 * funder's own days off (migration 0382).
 */
export const privacyCompositionAt =
  (now: () => Date): ModuleFactory =>
  ({ platform, jobs, mail, erasure, auth, settings }) => {
    const hashAddress = stopHasher({ settings });
    const deps = {
      notFound: platform.notFound,
      refuse: platform.refuse,
      tenantTimeZone: platform.tenantTimeZone,
      now,
      nonWorkingDates: async (tx: TenantTransaction, tenant: string) =>
        new Set(await daysOffOf(tx, tenant)),
      ownPerson,
      requestManagers: (tx: TenantTransaction) => membersWith(tx, MANAGE),
      colleagues,
      queueReminder: async (
        tx: TenantTransaction,
        context: { readonly requestId: string; readonly membership: { readonly id: string } },
        reminderId: string,
      ) => {
        await sendJob(
          tx,
          requestReminderSendQueue,
          { reminderId },
          { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
          { singletonOn: ['reminderId'] },
        );
      },
      breachManagers: (tx: TenantTransaction) => membersWith(tx, MANAGES.breach),
      queueDeadlineReminder: async (
        tx: TenantTransaction,
        context: { readonly requestId: string; readonly membership: { readonly id: string } },
        reminderId: string,
      ) => {
        await sendJob(
          tx,
          deadlineReminderSendQueue,
          { reminderId },
          { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
          { singletonOn: ['reminderId'] },
        );
      },
      stopMarketing: async (
        tx: TenantTransaction,
        { requestId, membership }: { requestId: string; membership: { id: string } },
        personId: string,
      ) => {
        // Nothing more is recorded about somebody erased while the request was open: no email reaches them.
        if ((await partiesGone(tx, [personId])).has(personId)) return;
        await recordStop(
          tx,
          {
            membership,
            audit: {
              record: (event) =>
                recordAudit(
                  tx,
                  { kind: 'user', membershipId: membership.id, requestId },
                  { ...event, subjectPartyId: personId },
                ),
            },
          },
          personId,
          ALL_MARKETING,
          hashAddress,
        );
      },
      personNames: async (tx: TenantTransaction, personIds: readonly string[]) =>
        new Map([...(await peopleByIds(tx, personIds))].map(([id, { name }]) => [id, name])),
    };
    const handlers = privacyHandlers(deps);
    const overview = overviewHandlers({
      ...deps,
      consent: { ...partyConsentCounts, purposes: consentPurposesIn },
    });
    const startErasure = requestErasureHandler(jobs, privacyHold, auth);
    const startExport = startSubjectExport(jobs);
    const consent = partyConsentHistory({ forbidden: platform.forbidden });

    /** The platform's erasure, asked for the request's subject by the session's member. */
    const withRights = (tx: TenantTransaction, context: MemberContext) => {
      const subjectRights: SubjectRights = {
        startExport: (personId) => startExport(tx, context, personId),
        exportStatus: (jobRequestId) => subjectExportStatus(tx, jobRequestId, now()),
        consentHistory: (personId) =>
          consent.consentHistory({ tx, membership: context.membership }, personId),
        startErasure: async (personId) =>
          (
            await startErasure({
              tx,
              context,
              input: { body: { partyId: personId, reason: 'subject_request', confirm: true } },
            })
          ).requestId,
        erasurePreview: async (personId) => {
          const parties = (await partyErasureTarget(tx, personId))?.subjects.map(
            (subject) => subject.partyId,
          ) ?? [personId];
          const kept = [];
          for (const module of erasure()) kept.push(...((await module.kept?.(tx, parties)) ?? []));
          return { onHold: await privacyHold(tx, parties), kept };
        },
        erasureStatus: async (requestId) => {
          try {
            return await readErasureRequestHandler({
              tx,
              context,
              input: { params: { requestId } },
            });
          } catch (error) {
            if (error instanceof ApiError && error.status === 404) return null;
            throw error;
          }
        },
      };
      return { ...context, subjectRights };
    };

    // Emailed reminders of a request's due date (migration 0390), a breach's 72
    // hours, and reviews (0469). A member who may no longer manage the record
    // is sent nothing.
    const reminderScanJob: ModuleJob = {
      queue: requestReminderScanQueue,
      handler: async (trx, job) => {
        if (!requestReminderScanQueue.data.safeParse(job.data).success) {
          throw new JobError('invalid_payload');
        }
        if (!(await isOn(trx))) return;
        const at = now();
        const timeZone = await timeZoneOf(trx);
        const send =
          (queue: typeof requestReminderSendQueue | typeof deadlineReminderSendQueue) =>
          async (tx: TenantTransaction, reminderId: string) => {
            await sendJob(tx, queue, { reminderId }, job.context, { singletonOn: ['reminderId'] });
          };
        await scanRequestReminders(
          trx,
          {
            today: calendarDateIn(at.toISOString(), timeZone),
            recipients: await membersWith(trx, MANAGE),
          },
          send(requestReminderSendQueue),
        );
        await scanDeadlineReminders(
          trx,
          {
            now: at,
            timeZone,
            recipients: {
              breach: await membersWith(trx, MANAGES.breach),
              dpia: await membersWith(trx, MANAGES.dpia),
              hold: await membersWith(trx, MANAGES.hold),
            },
          },
          send(deadlineReminderSendQueue),
        );
      },
    };
    const sendReminder = sendRequestReminder({
      recipient: (tx, membershipId) => memberContact(tx, membershipId, MANAGE),
      sender: async (tx, membershipId, requestId) => {
        const contact = await memberContact(tx, membershipId, SEND);
        if (contact === null) return null;
        const { name, slug } = await tx
          .$extendTables<WorkerTables>()
          .selectFrom('app.tenant')
          .select(['name', 'slug'])
          .executeTakeFirstOrThrow();
        return {
          ...contact,
          funder: name,
          link: `${mail.portalOrigin}/${encodeURIComponent(slug)}/your-data/${requestId}`,
        };
      },
      requestLink: (tx, requestId) =>
        consoleLink(tx, mail.consoleAddress ?? null, `/privacy?view=request&id=${requestId}`),
      send: (email) => mail.sender.send(email),
      transient: (code) => TRANSIENT.has(code),
    });
    const reminderSendJob: ModuleJob = {
      queue: requestReminderSendQueue,
      handler: async (trx, job) => {
        const payload = requestReminderSendQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        const outcome = await sendReminder(trx, {
          reminderId: payload.data.reminderId,
          requestId: job.context.requestId,
        });
        if (outcome === 'missing') throw new JobError('not_found');
        if (outcome === 'retry') throw new JobError('internal');
      },
    };

    const sendDeadline = sendDeadlineReminder({
      recipient: (tx, membershipId, subject) => memberContact(tx, membershipId, MANAGES[subject]),
      link: (tx, subject, id) =>
        consoleLink(tx, mail.consoleAddress ?? null, `/privacy?view=${subject}&id=${id}`),
      timeZone: timeZoneOf,
      regulator: async (tx) => wordFor(await ownWords(tx), 'regulator.short'),
      now,
      send: (email) => mail.sender.send(email),
      transient: (code) => TRANSIENT.has(code),
    });
    const deadlineSendJob: ModuleJob = {
      queue: deadlineReminderSendQueue,
      handler: async (trx, job) => {
        const payload = deadlineReminderSendQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        const outcome = await sendDeadline(trx, {
          reminderId: payload.data.reminderId,
          requestId: job.context.requestId,
        });
        if (outcome === 'missing') throw new JobError('not_found');
        if (outcome === 'retry') throw new JobError('internal');
      },
    };

    return {
      jobs: [reminderScanJob, reminderSendJob, deadlineSendJob],
      routes: [
        route(routes.listRightsRequests, handlers.listRightsRequests),
        route(routes.createRightsRequest, handlers.createRightsRequest, {
          replay: handlers.replayRequest,
        }),
        route(routes.getRightsRequest, handlers.getRightsRequest),
        route(routes.getRightsRequestHistory, recordHistory('privacy.rights_request', 'requestId')),
        route(
          routes.updateRightsRequest,
          handlers.updateRightsRequest,
          changeOf('privacy.rights_request', 'requestId'),
        ),
        route(routes.pauseRightsRequest, handlers.pauseRightsRequest, {
          replay: handlers.replayRequest,
        }),
        route(routes.resumeRightsRequest, handlers.resumeRightsRequest, {
          replay: handlers.replayRequest,
        }),
        route(routes.extendRightsRequest, handlers.extendRightsRequest, {
          replay: handlers.replayRequest,
        }),
        route(routes.closeRightsRequest, handlers.closeRightsRequest, {
          replay: handlers.replayRequest,
        }),
        route(routes.listRequestColleagues, handlers.listRequestColleagues),
        route(routes.listRequestTasks, handlers.listRequestTasks),
        route(routes.createRequestTask, handlers.createRequestTask, {
          replay: handlers.replayRequestTask,
        }),
        route(
          routes.updateRequestTask,
          handlers.updateRequestTask,
          changeOf('privacy.request_task', 'taskId'),
        ),
        route(routes.completeRequestTask, handlers.completeRequestTask, {
          replay: handlers.replayRequestTask,
        }),
        route(subjectActionRoutes.getErasurePreview, ({ tx, context, input }) =>
          handlers.getErasurePreview({ tx, context: withRights(tx, context), input }),
        ),
        route(
          subjectActionRoutes.startRequestErasure,
          ({ tx, context, input }) =>
            handlers.startRequestErasure({ tx, context: withRights(tx, context), input }),
          { replay: handlers.replayStartRequestErasure },
        ),
        route(subjectActionRoutes.getRequestErasure, ({ tx, context, input }) =>
          handlers.getRequestErasure({ tx, context: withRights(tx, context), input }),
        ),
        route(
          subjectActionRoutes.startRequestExport,
          ({ tx, context, input }) =>
            handlers.startRequestExport({ tx, context: withRights(tx, context), input }),
          { replay: handlers.replayStartRequestExport },
        ),
        route(subjectActionRoutes.getRequestExport, ({ tx, context, input }) =>
          handlers.getRequestExport({ tx, context: withRights(tx, context), input }),
        ),
        route(routes.getConsentHistory, ({ tx, context, input }) =>
          handlers.getConsentHistory({ tx, context: withRights(tx, context), input }),
        ),
        route(routes.listPortalRequests, handlers.listPortalRequests),
        route(routes.sendPortalRequest, handlers.sendPortalRequest, {
          replay: handlers.replaySentRequest,
        }),
        route(routes.getPortalRequest, handlers.getPortalRequest),
        route(routes.writePortalMessage, handlers.writePortalMessage, {
          replay: handlers.replayPortalRequest,
        }),
        route(routes.withdrawPortalRequest, handlers.withdrawPortalRequest, {
          replay: handlers.replayPortalRequest,
        }),
        route(routes.listRequestMessages, handlers.listRequestMessages),
        route(routes.writeRequestMessage, handlers.writeRequestMessage, {
          replay: handlers.replayRequestMessage,
        }),
        route(routes.listRequestFiles, handlers.listRequestFiles),
        route(routes.addRequestFile, handlers.addRequestFile, {
          replay: ({ tx, context, input, id }) => {
            if (id === null) throw platform.notFound();
            return handlers.readRequestFileAgain({
              tx,
              context,
              input: { params: { ...input.params, fileId: id } },
            });
          },
        }),
        route(routes.downloadRequestFile, handlers.downloadRequestFile),
        route(routes.removeRequestFile, handlers.removeRequestFile),
        route(routes.openPortalRequestFile, handlers.openPortalRequestFile, {
          replay: handlers.openPortalRequestFile,
        }),
        route(routes.downloadPortalRequestFile, handlers.downloadPortalRequestFile),
        route(routes.getPortalSetting, handlers.getPortalSetting),
        route(
          routes.updatePortalSetting,
          handlers.updatePortalSetting,
          settingsChange('privacy.portal_setting'),
        ),
        route(routes.listLegalHolds, handlers.listLegalHolds),
        route(routes.placeLegalHold, handlers.placeLegalHold, { replay: handlers.replayHold }),
        route(routes.getLegalHold, handlers.getLegalHold),
        route(routes.getLegalHoldHistory, recordHistory('privacy.legal_hold', 'holdId')),
        route(
          routes.updateLegalHold,
          handlers.updateLegalHold,
          changeOf('privacy.legal_hold', 'holdId'),
        ),
        route(routes.liftLegalHold, handlers.liftLegalHold, { replay: handlers.replayHold }),
        route(routes.listBreaches, handlers.listBreaches),
        route(routes.createBreach, handlers.createBreach, { replay: handlers.replayCreatedBreach }),
        route(routes.getBreach, handlers.getBreach),
        route(routes.updateBreach, handlers.updateBreach, changeOf('privacy.breach', 'breachId')),
        route(routes.assessBreach, handlers.assessBreach, { replay: handlers.replayAssessment }),
        route(routes.recordIcoNotification, handlers.recordIcoNotification, {
          replay: handlers.replayBreach,
        }),
        route(routes.recordSubjectNotification, handlers.recordSubjectNotification, {
          replay: handlers.replayBreach,
        }),
        route(routes.listDpias, handlers.listDpias),
        route(routes.createDpia, handlers.createDpia, { replay: handlers.replayDpia }),
        route(routes.getDpia, handlers.getDpia),
        route(routes.updateDpia, handlers.updateDpia, changeOf('privacy.dpia', 'dpiaId')),
        route(routes.signOffDpia, handlers.signOffDpia, {
          replay: handlers.replayDpia,
          ...changeOf('privacy.dpia', 'dpiaId'),
        }),
        route(routes.getProcessingRecord, handlers.getProcessingRecord),
        route(routes.listProcessingActivities, handlers.listProcessingActivities),
        route(routes.createProcessingActivity, handlers.createProcessingActivity, {
          replay: handlers.replayActivity,
        }),
        route(routes.getProcessingActivity, handlers.getProcessingActivity),
        route(
          routes.updateProcessingActivity,
          handlers.updateProcessingActivity,
          changeOf('privacy.processing_activity', 'activityId'),
        ),
        route(routes.listProcessors, handlers.listProcessors),
        route(routes.createProcessor, handlers.createProcessor, {
          replay: handlers.replayProcessor,
        }),
        route(
          routes.updateProcessor,
          handlers.updateProcessor,
          changeOf('privacy.processor', 'processorId'),
        ),
        route(routes.getRequestOverview, overview.getRequestOverview),
        route(routes.getBreachOverview, overview.getBreachOverview),
        route(routes.getDpiaOverview, overview.getDpiaOverview),
        route(routes.getConsentOverview, overview.getConsentOverview),
      ],
      erasure: [privacyErasure],
      holds: [privacyHold],
      subjectData: [privacySubjectData],
      warehouse: [privacyWarehouse],
      repoints: [privacyRepoint],
      subjectRules: privacySubjectRules,
    };
  };

export const privacyComposition: ModuleFactory = privacyCompositionAt(() => new Date());
