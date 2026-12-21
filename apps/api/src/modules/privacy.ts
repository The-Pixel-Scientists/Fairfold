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
  consentPurposesIn,
  partyConsentCounts,
  partyConsentHistory,
} from '@pixel-scientists/party/server';
import { privacyRoutes as routes, subjectActionRoutes } from '@pixel-scientists/privacy/contracts';
import {
  overviewHandlers,
  privacyErasure,
  privacyHandlers,
  privacyRepoint,
  privacySubjectData,
  privacySubjectRules,
  type SubjectRights,
} from '@pixel-scientists/privacy/server';

import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { daysOffOf } from '../platform/days-off.ts';
import { readErasureRequestHandler, requestErasureHandler } from '../platform/erasure/request.ts';
import { ApiError } from '../problems.ts';
import { route } from '../routes/register.ts';
import { startSubjectExport, subjectExportStatus } from './privacy-subject-export.ts';
import type { ModuleFactory } from './types.ts';

/**
 * The module composed with `now` as the server clock every deadline is judged
 * by, so a test can fix it. A due date moves past a weekend and past the
 * funder's own days off (migration 0382).
 */
export const privacyCompositionAt =
  (now: () => Date): ModuleFactory =>
  ({ platform, jobs }) => {
    const deps = {
      notFound: platform.notFound,
      refuse: platform.refuse,
      tenantTimeZone: platform.tenantTimeZone,
      now,
      nonWorkingDates: async (tx: TenantTransaction, tenant: string) =>
        new Set(await daysOffOf(tx, tenant)),
    };
    const handlers = privacyHandlers(deps);
    const overview = overviewHandlers({
      ...deps,
      consent: { ...partyConsentCounts, purposes: consentPurposesIn },
    });
    const startErasure = requestErasureHandler(jobs);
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

    return {
      routes: [
        route(routes.listRightsRequests, handlers.listRightsRequests),
        route(routes.createRightsRequest, handlers.createRightsRequest, {
          replay: handlers.replayRequest,
        }),
        route(routes.getRightsRequest, handlers.getRightsRequest),
        route(routes.updateRightsRequest, handlers.updateRightsRequest),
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
        route(routes.listRequestTasks, handlers.listRequestTasks),
        route(routes.createRequestTask, handlers.createRequestTask, {
          replay: handlers.replayRequestTask,
        }),
        route(routes.updateRequestTask, handlers.updateRequestTask),
        route(routes.completeRequestTask, handlers.completeRequestTask, {
          replay: handlers.replayRequestTask,
        }),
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
        route(routes.listBreaches, handlers.listBreaches),
        route(routes.createBreach, handlers.createBreach, { replay: handlers.replayCreatedBreach }),
        route(routes.getBreach, handlers.getBreach),
        route(routes.updateBreach, handlers.updateBreach),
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
        route(routes.updateDpia, handlers.updateDpia),
        route(routes.signOffDpia, handlers.signOffDpia, { replay: handlers.replayDpia }),
        route(routes.getProcessingRecord, handlers.getProcessingRecord),
        route(routes.listProcessingActivities, handlers.listProcessingActivities),
        route(routes.createProcessingActivity, handlers.createProcessingActivity, {
          replay: handlers.replayActivity,
        }),
        route(routes.getProcessingActivity, handlers.getProcessingActivity),
        route(routes.updateProcessingActivity, handlers.updateProcessingActivity),
        route(routes.listProcessors, handlers.listProcessors),
        route(routes.createProcessor, handlers.createProcessor, {
          replay: handlers.replayProcessor,
        }),
        route(routes.updateProcessor, handlers.updateProcessor),
        route(routes.getRequestOverview, overview.getRequestOverview),
        route(routes.getBreachOverview, overview.getBreachOverview),
        route(routes.getDpiaOverview, overview.getDpiaOverview),
        route(routes.getConsentOverview, overview.getConsentOverview),
      ],
      erasure: [privacyErasure],
      subjectData: [privacySubjectData],
      repoints: [privacyRepoint],
      subjectRules: privacySubjectRules,
    };
  };

export const privacyComposition: ModuleFactory = privacyCompositionAt(() => new Date());
