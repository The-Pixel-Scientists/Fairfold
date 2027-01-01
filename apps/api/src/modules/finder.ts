// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The finder module's composition (ADR 0016, ADR 0087): its routes and its
// contributions, built from the platform's dependencies and the two tools
// beside it. Every handler runs in the request's transaction, so row-level
// security keeps each answer in the caller's tenant, and the platform has
// checked the module switch and the permission before it runs. Job payloads
// hold ids only (ADR 0009).

import { openFunderKnown, suggestFunders } from '@pixel-scientists/atlas/server';
import { funderToday } from '@pixel-scientists/db';
import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { fileRefusalMessages, fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import type { ModuleId } from '@pixel-scientists/domain/platform';
import { finderMessages, finderRoutes as routes } from '@pixel-scientists/finder/contracts';
import {
  bidCalendar,
  bidFile,
  bidTasks,
  budgetChange,
  finderErasure,
  finderHandlers,
  finderRepoint,
  finderSubjectData,
  finderSubjectRules,
  finderWarehouse,
  listChange,
  questionOrderChange,
  scanBidReminders,
  sendBidReminder,
  uploadedBidFile,
} from '@pixel-scientists/finder/server';
import { baseConverter } from '@pixel-scientists/grants/server';
import {
  organisationNames,
  partiesGone,
  partyNewRecords,
  peopleByIds,
} from '@pixel-scientists/party/server';
import { profileFacts } from '@pixel-scientists/passport/server';
import { z } from 'zod';

import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { membersWith } from '../platform/members.ts';
import { consoleLink, memberContact } from '../platform/members/contact.ts';
import { memberNames } from '../platform/members/names.ts';
import { recordTaskRouteList } from '../platform/tasks/index.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { partOf, settingsChange } from './last-changes.ts';
import type { ModuleFactory } from './types.ts';

/** Migration 0461's queues: the morning scan holds a slot, the send one reminder row's id. */
export const bidReminderScanQueue = defineQueue(
  'finder.reminder_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const bidReminderSendQueue = defineQueue(
  'finder.reminder_send',
  'tenant',
  z.strictObject({ reminderId: idSchema }),
);

/** Mail server failures worth another try. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

const MANAGE = 'finder.bids.manage';

type Tables = {
  'app.tenant': {
    id: string;
    timezone: string;
    base_currency: string;
    fiscal_year_start_month: number;
  };
  'app.tenant_module': { module: string; enabled: boolean };
};

const tenant = (tx: TenantTransaction) =>
  tx
    .$extendTables<Tables>()
    .selectFrom('app.tenant')
    .select(['timezone', 'base_currency', 'fiscal_year_start_month'])
    .where((eb) => eb('id', '=', eb.fn<string>('app.current_tenant_id', [])))
    .executeTakeFirstOrThrow();

const toolOn = async (tx: TenantTransaction, module: ModuleId): Promise<boolean> =>
  (
    await tx
      .$extendTables<Tables>()
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', module)
      .executeTakeFirst()
  )?.enabled === true;

export const finderComposition: ModuleFactory = ({ mail, platform }) => {
  const records = partyNewRecords({
    forbidden: platform.forbidden,
    invalid: () =>
      platform.refuse(400, finderMessages.email, [
        { field: 'body.newPerson.email', message: finderMessages.email },
      ]),
  });
  const handlers = finderHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    people: async (tx, ids) => {
      const people = await peopleByIds(tx, [...ids]);
      const gone = await partiesGone(tx, [...people.keys()]);
      return new Map(
        [...people].map(([id, { name }]) => [
          id,
          { name: gone.has(id) ? null : name, current: !gone.has(id) },
        ]),
      );
    },
    addPerson: async (tx, { givenName, familyName, email }, membershipId) => {
      const person = {
        kind: 'person',
        input: { givenName, familyName, email, phone: '' },
      } as const;
      const alike = await records.duplicates(tx, person);
      if (alike.some(({ signals }) => signals.includes('email'))) return null;
      return records.create(tx, person, { membershipId, permission: MANAGE });
    },
    organisations: organisationNames,
    members: memberNames,
    owners: (tx) => membersWith(tx, MANAGE),
    today: async (tx) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: (await tenant(tx)).timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date()),
    books: async (tx) => {
      const { base_currency: currency, fiscal_year_start_month: yearStart } = await tenant(tx);
      return { currency, yearStart };
    },
    converter: baseConverter,
    openData: async (tx) =>
      (await toolOn(tx, 'atlas'))
        ? {
            suggest: (about) => suggestFunders(tx, about),
            known: (funderId) => openFunderKnown(tx, funderId),
          }
        : null,
    profile: async (tx) => ((await toolOn(tx, 'passport')) ? profileFacts(tx) : null),
  });
  const { created } = platform;

  /** Stores a file a bid will keep, scanned first (ADR 0030); adding it to the bid links it. */
  const storeFile = async ({
    context,
    input,
  }: {
    context: MemberContext;
    input: { body: { name: string; bytes: Uint8Array } };
  }) => {
    const stored = await context.files.store({
      name: input.body.name,
      bytes: input.body.bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in stored) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[stored.refusal];
      context.afterCommit(() => Promise.reject(platform.refuse(400, message)));
      return undefined as never;
    }
    return stored.file;
  };

  /** Who works on bids, and who runs the settings, as roles stand now. */
  const colleagues = async (tx: TenantTransaction) => ({
    bidders: await membersWith(tx, MANAGE),
    stewards: await membersWith(tx, 'finder.settings.manage'),
  });
  const reminderScanJob: ModuleJob = {
    queue: bidReminderScanQueue,
    handler: async (trx, job) => {
      if (!bidReminderScanQueue.data.safeParse(job.data).success) {
        throw new JobError('invalid_payload');
      }
      if (!(await toolOn(trx, 'finder'))) return;
      await scanBidReminders(
        trx,
        { today: await funderToday(trx), colleagues: await colleagues(trx) },
        async (tx, reminderId) => {
          await sendJob(tx, bidReminderSendQueue, { reminderId }, job.context, {
            singletonOn: ['reminderId'],
          });
        },
      );
    },
  };
  const sendReminder = sendBidReminder({
    recipient: (tx, membershipId) => memberContact(tx, membershipId, 'finder.bids.read'),
    colleagues,
    bidLink: (tx, bidId) =>
      consoleLink(tx, mail.consoleAddress ?? null, `/bid-manager/bids/${bidId}`),
    send: (email) => mail.sender.send(email),
    transient: (code) => TRANSIENT.has(code),
  });
  const reminderSendJob: ModuleJob = {
    queue: bidReminderSendQueue,
    handler: async (trx, job) => {
      const payload = bidReminderSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await sendReminder(trx, {
        reminderId: payload.data.reminderId,
        requestId: job.context.requestId,
      });
      if (outcome === 'missing') throw new JobError('not_found');
      if (outcome === 'retry') throw new JobError('internal');
    },
  };

  return {
    jobs: [reminderScanJob, reminderSendJob],
    erasure: [finderErasure],
    warehouse: [finderWarehouse],
    repoints: [finderRepoint],
    subjectData: [finderSubjectData],
    subjectRules: finderSubjectRules,
    taskOwners: [bidTasks],
    calendars: [
      {
        like: routes.listBids,
        entries: async ({ tx, context }) =>
          bidCalendar(tx, context.membership.id, await funderToday(tx)),
      },
    ],
    routes: [
      route(routes.getOverview, handlers.getOverview),
      route(routes.getFinderTodo, handlers.getFinderTodo),
      route(routes.setUp, handlers.setUp),
      route(routes.getFigures, handlers.getFigures),
      route(routes.listFunders, handlers.listFunders),
      route(routes.listFunderNames, handlers.listFunderNames),
      route(routes.listSuggestions, handlers.listSuggestions),
      route(routes.addFunder, handlers.addFunder, {
        replay: ({ tx, id }) => handlers.readFunder(tx, created(id)),
      }),
      route(routes.getFunder, handlers.getFunder),
      route(routes.getOrganisationBids, handlers.getOrganisationBids),
      route(routes.updateFunder, handlers.updateFunder, changeOf('finder.funder', 'funderId')),
      route(routes.getFunderHistory, recordHistory('finder.funder', 'funderId')),
      route(routes.addContact, handlers.addContact, {
        replay: ({ tx, input }) => handlers.readFunder(tx, input.params.funderId),
      }),
      route(
        routes.updateContact,
        handlers.updateContact,
        changeOf('finder.funder_contact', 'contactId'),
      ),
      route(routes.removeContact, handlers.removeContact),
      route(routes.listFunds, handlers.listFunds),
      route(routes.addFund, handlers.addFund, {
        replay: ({ tx, id }) => handlers.readFund(tx, created(id)),
      }),
      route(routes.getFund, handlers.getFund),
      route(routes.updateFund, handlers.updateFund, changeOf('finder.fund', 'fundId')),
      route(routes.getFundHistory, recordHistory('finder.fund', 'fundId')),
      route(routes.checkFit, handlers.checkFit, {
        replay: ({ tx, input }) => handlers.readFund(tx, input.params.fundId),
      }),
      route(routes.listAnswers, handlers.listAnswers),
      route(routes.addAnswer, handlers.addAnswer, {
        replay: ({ tx, id }) => handlers.readAnswer(tx, created(id)),
      }),
      route(routes.getAnswer, handlers.getAnswer),
      route(routes.updateAnswer, handlers.updateAnswer, changeOf('finder.answer', 'answerId')),
      route(routes.findMaterial, handlers.findMaterial),
      route(routes.listBids, handlers.listBids),
      route(routes.getBoard, handlers.getBoard),
      route(routes.listBidOwners, handlers.listBidOwners),
      route(routes.addBid, handlers.addBid, {
        replay: ({ tx, context, id }) => handlers.readBid({ tx, context }, created(id)),
      }),
      route(routes.getBid, handlers.getBid),
      route(routes.updateBid, handlers.updateBid, changeOf('finder.bid', 'bidId')),
      route(routes.moveBid, handlers.moveBid, changeOf('finder.bid', 'bidId')),
      route(routes.setBidResult, handlers.setBidResult, changeOf('finder.bid', 'bidId')),
      route(
        routes.getBidHistory,
        recordHistory('finder.bid', 'bidId', {
          parts: { table: 'finder.bid_report', column: 'bid_id' },
        }),
      ),
      route(routes.addBidQuestions, handlers.addBidQuestions, {
        replay: ({ tx, context, input }) => handlers.readBid({ tx, context }, input.params.bidId),
      }),
      route(
        routes.updateBidQuestion,
        handlers.updateBidQuestion,
        changeOf('finder.bid_question', 'questionId'),
      ),
      route(routes.removeBidQuestion, handlers.removeBidQuestion),
      route(routes.orderBidQuestions, handlers.orderBidQuestions, {
        lastChange: (tx, { bidId = '' }) => questionOrderChange(tx, bidId),
      }),
      route(routes.setBudget, handlers.setBudget, {
        lastChange: (tx, { bidId = '' }) => budgetChange(tx, bidId),
      }),
      route(routes.askSignOff, handlers.askSignOff),
      route(routes.decideSignOff, handlers.decideSignOff),
      route(routes.withdrawSignOff, handlers.withdrawSignOff),
      route(routes.addBidNote, handlers.addBidNote, {
        replay: ({ tx, context, input }) => handlers.readBid({ tx, context }, input.params.bidId),
      }),
      route(routes.uploadBidFile, storeFile, {
        replay: async ({ tx, context, id }) => {
          const file = await uploadedBidFile(tx, created(id), context.membership.id);
          if (file === null) throw platform.notFound();
          return file;
        },
      }),
      route(routes.addBidFile, handlers.addBidFile, {
        replay: ({ tx, context, input }) => handlers.readBid({ tx, context }, input.params.bidId),
      }),
      route(routes.removeBidFile, handlers.removeBidFile),
      route(routes.downloadBidFile, async ({ tx, context, input }) => {
        const fileId = await bidFile(tx, input.params.bidId, input.params.fileId);
        if (fileId === null) throw platform.notFound();
        return context.files.send(fileId, { audit: true });
      }),
      route(routes.addBidReport, handlers.addBidReport, {
        replay: ({ tx, context, input }) => handlers.readBid({ tx, context }, input.params.bidId),
      }),
      route(
        routes.updateBidReport,
        handlers.updateBidReport,
        partOf(['finder.bid', 'bidId'], ['finder.bid_report', 'reportId']),
      ),
      route(routes.removeBidReport, handlers.removeBidReport),
      route(routes.getSettings, handlers.getSettings),
      route(routes.updateSettings, handlers.updateSettings, settingsChange('finder.setting')),
      route(routes.listStages, handlers.listStages),
      route(routes.addStage, handlers.addStage, {
        replay: ({ tx, id }) => handlers.readStage(tx, created(id)),
      }),
      route(routes.orderStages, handlers.orderStages, {
        lastChange: (tx) => listChange(tx, 'finder.stage'),
      }),
      route(routes.updateStage, handlers.updateStage, changeOf('finder.stage', 'stageId')),
      route(routes.listFitQuestions, handlers.listFitQuestions),
      route(routes.addFitQuestion, handlers.addFitQuestion, {
        replay: ({ tx, id }) => handlers.readFitQuestion(tx, created(id)),
      }),
      route(routes.orderFitQuestions, handlers.orderFitQuestions, {
        lastChange: (tx) => listChange(tx, 'finder.fit_question'),
      }),
      route(
        routes.updateFitQuestion,
        handlers.updateFitQuestion,
        changeOf('finder.fit_question', 'fitQuestionId'),
      ),
      route(routes.listChoices, handlers.listChoices),
      route(routes.addChoice, handlers.addChoice, {
        replay: ({ tx, id }) => handlers.readChoice(tx, created(id)),
      }),
      route(routes.updateChoice, handlers.updateChoice, changeOf('finder.choice', 'choiceId')),
      ...recordTaskRouteList(
        { list: routes.listBidTasks, add: routes.addBidTask },
        'bidId',
        bidTasks,
      ),
    ],
  };
};
