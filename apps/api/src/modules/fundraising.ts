// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's composition (ADR 0016, ADR 0075): its routes, audit rules
// and the thank-you email job, built from the platform's dependencies.
// Every handler runs in the request's transaction, so row-level security
// keeps each answer in the caller's organisation, and the platform has
// checked the module switch, the permission and the step-up window before
// it runs.

import { fundraisingRoutes } from '@pixel-scientists/fundraising/contracts';
import {
  askTasks,
  fundraisingErasure,
  fundraisingHandlers,
  fundraisingRepoint,
  fundraisingSubjectData,
  fundraisingSubjectRules,
  fundraisingWarehouse,
} from '@pixel-scientists/fundraising/server';

import { recordHistory } from '../platform/audit-log/index.ts';
import { recordTaskRouteList } from '../platform/tasks/index.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { fundraisingDependencies, letterEmailJob } from './fundraising-parts.ts';
import { paymentJobs } from './fundraising-payments.ts';
import { settingsChange } from './last-changes.ts';
import type { ModuleFactory } from './types.ts';

/**
 * A file of 1,000 gifts, a hundred letters, or every letter template is more
 * than the API takes by default. The proxy lets 1 MiB through.
 */
const LARGE_BODY = { bodyLimit: 1_000_000 };

export const fundraisingComposition: ModuleFactory = (dependencies) => {
  const { platform } = dependencies;
  const handlers = fundraisingHandlers(fundraisingDependencies(dependencies));

  return {
    routes: [
      route(fundraisingRoutes.getFundraisingOverview, handlers.getFundraisingOverview),
      route(fundraisingRoutes.getFundraisingSettings, handlers.getFundraisingSettings),
      route(fundraisingRoutes.setFundraisingSettings, handlers.setFundraisingSettings, {
        ...LARGE_BODY,
        ...settingsChange('fundraising.settings'),
      }),
      route(fundraisingRoutes.getFundraisingChoices, handlers.getFundraisingChoices),
      route(fundraisingRoutes.listSupporters, handlers.listSupporters),
      route(fundraisingRoutes.getSupporter, handlers.getSupporter),
      route(fundraisingRoutes.listGifts, handlers.listGifts),
      route(fundraisingRoutes.recordGift, handlers.recordGift, {
        replay: ({ tx, id }) => handlers.readGift(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.getGift, handlers.getGift),
      route(
        fundraisingRoutes.updateGift,
        handlers.updateGift,
        changeOf('fundraising.gift', 'giftId'),
      ),
      route(fundraisingRoutes.voidGift, handlers.voidGift),
      route(fundraisingRoutes.getGiftHistory, recordHistory('fundraising.gift', 'giftId')),
      route(fundraisingRoutes.checkGiftImport, handlers.checkGiftImport, LARGE_BODY),
      route(fundraisingRoutes.importGifts, handlers.importGifts, {
        ...LARGE_BODY,
        replay: ({ tx, id }) => handlers.readGiftImport(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.listGiftImports, handlers.listGiftImports),
      route(fundraisingRoutes.takePaymentFile, handlers.takePaymentFile, {
        ...LARGE_BODY,
        replay: ({ tx, id }) => handlers.readPaymentFile(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.listPaymentFiles, handlers.listPaymentFiles),
      route(fundraisingRoutes.listPaymentSources, handlers.listPaymentSources),
      route(fundraisingRoutes.connectPaymentSource, handlers.connectPaymentSource, {
        replay: ({ tx, id }) => handlers.readSource(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.getPaymentSource, handlers.getPaymentSource),
      route(
        fundraisingRoutes.updatePaymentSource,
        handlers.updatePaymentSource,
        changeOf('fundraising.payment_source', 'paymentSourceId'),
      ),
      route(fundraisingRoutes.setPaymentSourceKey, handlers.setPaymentSourceKey),
      route(fundraisingRoutes.endPaymentSource, handlers.endPaymentSource),
      route(fundraisingRoutes.readPaymentSource, handlers.readPaymentSource),
      route(
        fundraisingRoutes.getPaymentSourceHistory,
        recordHistory('fundraising.payment_source', 'paymentSourceId'),
      ),
      route(fundraisingRoutes.listPayments, handlers.listPayments),
      route(fundraisingRoutes.recordPayments, handlers.recordPayments, LARGE_BODY),
      route(fundraisingRoutes.leavePaymentsOut, handlers.leavePaymentsOut),
      route(fundraisingRoutes.givePaymentsBack, handlers.givePaymentsBack),
      route(fundraisingRoutes.matchPayment, handlers.matchPayment),
      route(fundraisingRoutes.bringPaymentBack, handlers.bringPaymentBack),
      route(fundraisingRoutes.listDeposits, handlers.listDeposits),
      route(fundraisingRoutes.getDeposit, handlers.getDeposit),
      route(fundraisingRoutes.listToPayIn, handlers.listToPayIn),
      route(fundraisingRoutes.payIn, handlers.payIn, {
        replay: ({ tx, id }) => handlers.readDeposit(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.undoPayIn, handlers.undoPayIn),
      route(fundraisingRoutes.listPromises, handlers.listPromises),
      route(fundraisingRoutes.createPromise, handlers.createPromise, {
        replay: ({ tx, id }) => handlers.readPromise(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.getPromise, handlers.getPromise),
      route(
        fundraisingRoutes.updatePromise,
        handlers.updatePromise,
        changeOf('fundraising.promise', 'promiseId'),
      ),
      route(fundraisingRoutes.stopPromise, handlers.stopPromise),
      route(fundraisingRoutes.resumePromise, handlers.resumePromise),
      route(fundraisingRoutes.waivePromise, handlers.waivePromise),
      route(fundraisingRoutes.getPromiseHistory, recordHistory('fundraising.promise', 'promiseId')),
      route(fundraisingRoutes.listLegacies, handlers.listLegacies),
      route(fundraisingRoutes.createLegacy, handlers.createLegacy, {
        replay: ({ tx, id }) => handlers.readLegacy(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.getLegacy, handlers.getLegacy),
      route(
        fundraisingRoutes.updateLegacy,
        handlers.updateLegacy,
        changeOf('fundraising.legacy', 'legacyId'),
      ),
      route(fundraisingRoutes.getLegacyHistory, recordHistory('fundraising.legacy', 'legacyId')),
      route(fundraisingRoutes.listCampaigns, handlers.listCampaigns),
      route(fundraisingRoutes.createCampaign, handlers.createCampaign, {
        replay: ({ tx, id }) => handlers.readCampaign(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.getCampaign, handlers.getCampaign),
      route(
        fundraisingRoutes.updateCampaign,
        handlers.updateCampaign,
        changeOf('fundraising.campaign', 'campaignId'),
      ),
      route(fundraisingRoutes.closeCampaign, handlers.closeCampaign),
      route(fundraisingRoutes.reopenCampaign, handlers.reopenCampaign),
      route(
        fundraisingRoutes.getCampaignHistory,
        recordHistory('fundraising.campaign', 'campaignId'),
      ),
      route(fundraisingRoutes.listAsks, handlers.listAsks),
      route(fundraisingRoutes.createAsk, handlers.createAsk, {
        replay: ({ tx, id }) => handlers.readAsk(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.getAsk, handlers.getAsk),
      route(fundraisingRoutes.updateAsk, handlers.updateAsk, changeOf('fundraising.ask', 'askId')),
      route(fundraisingRoutes.moveAsk, handlers.moveAsk, changeOf('fundraising.ask', 'askId')),
      route(fundraisingRoutes.getAskHistory, recordHistory('fundraising.ask', 'askId')),
      route(fundraisingRoutes.recordDeclaration, handlers.recordDeclaration, {
        replay: ({ tx, id }) => handlers.readDeclaration(tx, platform.created(id)),
      }),
      route(
        fundraisingRoutes.updateDeclaration,
        handlers.updateDeclaration,
        changeOf('fundraising.declaration', 'declarationId'),
      ),
      route(fundraisingRoutes.endDeclaration, handlers.endDeclaration),
      route(fundraisingRoutes.getGiftAid, handlers.getGiftAid),
      route(fundraisingRoutes.startClaim, handlers.startClaim, {
        replay: ({ tx, id }) => handlers.readClaim(tx, platform.created(id)),
      }),
      route(fundraisingRoutes.getClaim, handlers.getClaim),
      route(fundraisingRoutes.deleteClaim, handlers.deleteClaim),
      route(fundraisingRoutes.removeClaimLine, handlers.removeClaimLine),
      route(fundraisingRoutes.getSmallDonations, handlers.getSmallDonations),
      route(
        fundraisingRoutes.setClaimSmallDonations,
        handlers.setClaimSmallDonations,
        changeOf('fundraising.claim', 'claimId'),
      ),
      route(fundraisingRoutes.downloadClaimSchedule, handlers.downloadClaimSchedule),
      route(fundraisingRoutes.sendClaim, handlers.sendClaim),
      route(fundraisingRoutes.settleClaim, handlers.settleClaim),
      route(fundraisingRoutes.stepClaimBack, handlers.stepClaimBack),
      route(fundraisingRoutes.getClaimHistory, recordHistory('fundraising.claim', 'claimId')),
      route(fundraisingRoutes.listThanks, handlers.listThanks),
      route(fundraisingRoutes.thankDonors, handlers.thankDonors, {
        ...LARGE_BODY,
        // Asked for twice, the letters are written once and the answer is the same.
        replay: ({ input }) =>
          Promise.resolve({
            letters: input.body.letters.length,
            gifts: input.body.letters.flatMap(({ giftIds }) => giftIds).length,
          }),
      }),
      route(fundraisingRoutes.listLetters, handlers.listLetters),
      route(fundraisingRoutes.getLetter, handlers.getLetter),
      ...recordTaskRouteList(
        { list: fundraisingRoutes.listAskTasks, add: fundraisingRoutes.addAskTask },
        'askId',
        askTasks,
      ),
    ],
    jobs: [letterEmailJob(dependencies), ...paymentJobs(dependencies)],
    subjectRules: fundraisingSubjectRules,
    taskOwners: [askTasks],
    repoints: [fundraisingRepoint],
    warehouse: [fundraisingWarehouse],
    erasure: [fundraisingErasure],
    subjectData: [fundraisingSubjectData],
  };
};
