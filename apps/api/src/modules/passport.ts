// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The passport module's composition (ADR 0016, ADR 0084): its routes, its
// document reminders and its contributions, built from the platform's
// dependencies. Every handler runs in the request's transaction, so
// row-level security keeps each answer in the caller's tenant, and the
// platform has checked the module switch, the permission and the step-up
// window before it runs. Job payloads hold ids only (ADR 0009).

import { createHash } from 'node:crypto';

import { funderToday } from '@pixel-scientists/db';
import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { fileRefusalMessages, fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { passportMessages, passportRoutes as routes } from '@pixel-scientists/passport/contracts';
import {
  copySharedDocument,
  passportErasure,
  passportWarehouse,
  passportHandlers,
  passportRepoint,
  passportSubjectData,
  passportSubjectRules,
  receivedFile,
  scanDocumentReminders,
  sendDocumentReminder,
  uploadedProfileFile,
  versionFile,
} from '@pixel-scientists/passport/server';
import { applicationForProfile, readApplicantContact } from '@pixel-scientists/grants/server';
import {
  organisationNames,
  organisationSummaries,
  partiesGone,
  partyNewRecords,
  peopleByIds,
} from '@pixel-scientists/party/server';
import { z } from 'zod';

import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { membersWith } from '../platform/members.ts';
import { consoleLink, memberContact } from '../platform/members/contact.ts';
import { memberNames } from '../platform/members/names.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { extraDetailChange, settingsChange } from './last-changes.ts';
import type { ModuleFactory } from './types.ts';

/** Migration 0420's queues: the morning scan holds a slot, the send one reminder row's id. */
export const documentReminderScanQueue = defineQueue(
  'passport.document_reminder_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const documentReminderSendQueue = defineQueue(
  'passport.document_reminder_send',
  'tenant',
  z.strictObject({ reminderId: idSchema }),
);

/** Migration 0421's queue: one shared document's row, whose file goes to the funder. */
export const documentCopyQueue = defineQueue(
  'passport.document_copy',
  'tenant',
  z.strictObject({ documentId: idSchema }),
);

/** The most codes one member may try in an hour, far above what anybody types by hand. */
const CODES_AN_HOUR = 20;
const HOUR_SECONDS = 3_600;

/** Mail server failures worth another try. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

const MANAGE = 'passport.profile.manage';

type Tables = {
  'app.tenant': { id: string; base_currency: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

const baseCurrency = async (tx: TenantTransaction): Promise<string> =>
  (
    await tx
      .$extendTables<Tables>()
      .selectFrom('app.tenant')
      .select('base_currency')
      .where((eb) => eb('id', '=', eb.fn<string>('app.current_tenant_id', [])))
      .executeTakeFirstOrThrow()
  ).base_currency;

const toolOn = async (tx: TenantTransaction): Promise<boolean> =>
  (
    await tx
      .$extendTables<Tables>()
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'passport')
      .executeTakeFirst()
  )?.enabled === true;

export const passportComposition: ModuleFactory = ({
  database,
  jobCopies,
  jobFiles,
  jobs,
  mail,
  platform,
}) => {
  const records = partyNewRecords({
    forbidden: platform.forbidden,
    invalid: () =>
      platform.refuse(400, passportMessages.email, [
        { field: 'body.newPerson.email', message: passportMessages.email },
      ]),
  });
  const handlers = passportHandlers({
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
    organisationOnRecord: async (tx, organisationId) => {
      const [found] = await organisationSummaries(tx, [organisationId]);
      return found === undefined ? null : { name: found.name, numbers: found.identifiers };
    },
    applicationOrganisation: async (tx, applicationId) =>
      (await readApplicantContact(tx, applicationId))?.organisationId ?? null,
    applicationForProfile,
    // Counted outside the request's transaction, so a wrong code still counts.
    countCode: async (membershipId) => {
      const { count, retryAfter } = await database.requestLimits.count(
        'public',
        createHash('sha256').update(`passport.open_code\0${membershipId}`).digest(),
        HOUR_SECONDS,
      );
      if (count > CODES_AN_HOUR) throw platform.slowDown(retryAfter);
    },
    queueCopy: async (tx, documentId, by) => {
      await sendJob(
        tx,
        documentCopyQueue,
        { documentId },
        { sender: jobs, requestId: by.requestId, causingUserId: by.membershipId },
        { singletonOn: ['documentId'] },
      );
    },
    members: memberNames,
    today: funderToday,
    currency: baseCurrency,
  });
  const { replays } = handlers;

  /** Stores a file a document will link, scanned first (ADR 0030); the save links it. */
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

  const { created } = platform;

  const reminderScanJob: ModuleJob = {
    queue: documentReminderScanQueue,
    handler: async (trx, job) => {
      if (!documentReminderScanQueue.data.safeParse(job.data).success) {
        throw new JobError('invalid_payload');
      }
      if (!(await toolOn(trx))) return;
      await scanDocumentReminders(
        trx,
        { today: await funderToday(trx), recipients: await membersWith(trx, MANAGE) },
        async (tx, reminderId) => {
          await sendJob(tx, documentReminderSendQueue, { reminderId }, job.context, {
            singletonOn: ['reminderId'],
          });
        },
      );
    },
  };
  const sendReminder = sendDocumentReminder({
    recipient: (tx, membershipId) => memberContact(tx, membershipId, MANAGE),
    documentLink: (tx, documentId) =>
      consoleLink(tx, mail.consoleAddress ?? null, `/organisation-profile/documents/${documentId}`),
    send: (email) => mail.sender.send(email),
    transient: (code) => TRANSIENT.has(code),
  });
  const reminderSendJob: ModuleJob = {
    queue: documentReminderSendQueue,
    handler: async (trx, job) => {
      const payload = documentReminderSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await sendReminder(trx, {
        reminderId: payload.data.reminderId,
        requestId: job.context.requestId,
      });
      if (outcome === 'missing') throw new JobError('not_found');
      if (outcome === 'retry') throw new JobError('internal');
    },
  };

  const copyDocument = copySharedDocument({
    open: (tx, fileId) => jobFiles.open(tx, fileId),
    put: (key, bytes) => jobCopies.keep(key, bytes),
  });
  const documentCopyJob: ModuleJob = {
    queue: documentCopyQueue,
    handler: async (trx, job) => {
      const payload = documentCopyQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      if ((await copyDocument(trx, payload.data.documentId)) === 'unavailable') {
        throw new JobError('internal');
      }
    },
  };

  return {
    jobs: [reminderScanJob, reminderSendJob, documentCopyJob],
    erasure: [passportErasure],
    warehouse: [passportWarehouse],
    repoints: [passportRepoint],
    subjectData: [passportSubjectData],
    subjectRules: passportSubjectRules,
    routes: [
      route(routes.getProfile, handlers.getProfile),
      route(routes.startProfile, handlers.startProfile, {
        replay: ({ tx }) => replays.readStarted(tx),
      }),
      route(routes.updateProfile, handlers.updateProfile, settingsChange('passport.profile')),
      route(routes.confirmProfile, handlers.confirmProfile),
      route(
        routes.getProfileHistory,
        // A workspace has one profile, so every row of these is part of it.
        recordHistory('passport.profile', 'profileId', {
          parts: [
            { table: 'passport.extra_detail', column: null },
            { table: 'passport.profile_person', column: null },
            { table: 'passport.profile_year', column: null },
            { table: 'passport.bank_evidence', column: null },
          ],
        }),
      ),
      route(routes.addExtraDetail, handlers.addExtraDetail, {
        replay: ({ tx, id }) => replays.readExtraDetail(tx, created(id)),
      }),
      route(routes.updateExtraDetail, handlers.updateExtraDetail, extraDetailChange),
      route(routes.removeExtraDetail, handlers.removeExtraDetail),
      route(routes.addProfilePerson, handlers.addProfilePerson, {
        replay: ({ tx, id }) => replays.readPerson(tx, created(id)),
      }),
      route(
        routes.updateProfilePerson,
        handlers.updateProfilePerson,
        changeOf('passport.profile_person', 'entryId'),
      ),
      route(routes.removeProfilePerson, handlers.removeProfilePerson),
      route(routes.addProfileYear, handlers.addProfileYear, {
        replay: ({ tx, id }) => replays.readYear(tx, created(id)),
      }),
      route(
        routes.updateProfileYear,
        handlers.updateProfileYear,
        changeOf('passport.profile_year', 'yearId'),
      ),
      route(routes.removeProfileYear, handlers.removeProfileYear),
      route(routes.addBankEvidence, handlers.addBankEvidence, {
        replay: ({ tx, id }) => replays.readAccount(tx, created(id)),
      }),
      route(
        routes.updateBankEvidence,
        handlers.updateBankEvidence,
        changeOf('passport.bank_evidence', 'accountId'),
      ),
      route(routes.removeBankEvidence, handlers.removeBankEvidence),
      route(routes.uploadProfileFile, storeFile, {
        replay: async ({ tx, context, id }) => {
          const file = await uploadedProfileFile(tx, created(id), context.membership.id);
          if (file === null) throw platform.notFound();
          return file;
        },
      }),
      route(routes.addDocument, handlers.addDocument, {
        replay: ({ tx, id }) => handlers.readDocument(tx, created(id)),
      }),
      route(routes.getDocument, handlers.getDocument),
      route(
        routes.updateDocument,
        handlers.updateDocument,
        changeOf('passport.document', 'documentId'),
      ),
      route(routes.addDocumentVersion, handlers.addDocumentVersion, {
        replay: ({ tx, input }) => handlers.readDocument(tx, input.params.documentId),
      }),
      route(
        routes.setVersionExpiry,
        handlers.setVersionExpiry,
        changeOf('passport.document_version', 'versionId'),
      ),
      route(routes.downloadDocumentVersion, async ({ tx, context, input }) => {
        const fileId = await versionFile(tx, input.params.documentId, input.params.versionId);
        if (fileId === null) throw platform.notFound();
        return context.files.send(fileId, { audit: true });
      }),
      route(routes.getDocumentHistory, recordHistory('passport.document', 'documentId')),
      route(routes.listDocumentKinds, handlers.listDocumentKinds),
      route(routes.addDocumentKind, handlers.addDocumentKind, {
        replay: ({ tx, id }) => handlers.readKind(tx, created(id)),
      }),
      route(
        routes.updateDocumentKind,
        handlers.updateDocumentKind,
        changeOf('passport.document_kind', 'kindId'),
      ),
      route(routes.openShare, handlers.openShare, {
        replay: ({ tx, id }) => handlers.readShare(tx, created(id)),
      }),
      route(routes.listShares, handlers.listShares),
      route(routes.getShare, handlers.getShare),
      route(routes.chooseShare, handlers.chooseShare, changeOf('passport.share', 'shareId')),
      route(routes.approveShare, handlers.approveShare),
      route(routes.refuseShare, handlers.refuseShare),
      route(routes.listConnections, handlers.listConnections),
      route(routes.stopConnection, handlers.stopConnection),
      route(routes.allowConnection, handlers.allowConnection),
      route(routes.makeRequest, handlers.makeRequest, {
        replay: ({ tx, id }) => handlers.readRequest(tx, created(id)),
      }),
      route(routes.listRequests, handlers.listRequests),
      route(routes.getRequest, handlers.getRequest),
      route(routes.makeCode, handlers.makeCode),
      route(routes.cancelRequest, handlers.cancelRequest),
      route(routes.getReceivedProfile, handlers.getReceivedProfile),
      route(routes.downloadReceivedDocument, async ({ tx, context, input }) => {
        const fileId = await receivedFile(tx, input.params.receivedId, input.params.documentId);
        if (fileId === null) throw platform.notFound();
        return context.files.send(fileId, { audit: true });
      }),
      route(routes.askAgain, handlers.askAgain, {
        replay: ({ tx, id }) => handlers.readRequest(tx, created(id)),
      }),
      route(
        routes.linkReceivedPerson,
        handlers.linkReceivedPerson,
        changeOf('passport.received_person', 'entryId'),
      ),
      route(routes.listRequestTemplates, handlers.listRequestTemplates),
      route(routes.addRequestTemplate, handlers.addRequestTemplate, {
        replay: ({ tx, id }) => handlers.readTemplate(tx, created(id)),
      }),
      route(
        routes.updateRequestTemplate,
        handlers.updateRequestTemplate,
        changeOf('passport.request_template', 'templateId'),
      ),
      route(routes.removeRequestTemplate, handlers.removeRequestTemplate),
      route(routes.getApplicantShare, handlers.getApplicantShare),
      route(routes.makeApplicantCode, handlers.makeApplicantCode),
    ],
  };
};
