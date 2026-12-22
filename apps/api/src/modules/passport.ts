// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The passport module's composition (ADR 0016, ADR 0084): its routes, its
// document reminders and its contributions, built from the platform's
// dependencies. Every handler runs in the request's transaction, so
// row-level security keeps each answer in the caller's tenant, and the
// platform has checked the module switch, the permission and the step-up
// window before it runs. Job payloads hold ids only (ADR 0009).

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { fileRefusalMessages, fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { passportMessages, passportRoutes as routes } from '@pixel-scientists/passport/contracts';
import {
  passportHandlers,
  passportRepoint,
  passportSubjectData,
  passportSubjectRules,
  scanDocumentReminders,
  sendDocumentReminder,
  uploadedProfileFile,
  versionFile,
} from '@pixel-scientists/passport/server';
import { partiesGone, partyNewRecords, peopleByIds } from '@pixel-scientists/party/server';
import { z } from 'zod';

import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { membersWith } from '../platform/members.ts';
import { consoleLink, memberContact } from '../platform/members/contact.ts';
import { memberNames } from '../platform/members/names.ts';
import { route } from '../routes/register.ts';
import type { ModuleJob } from '../worker/registry.ts';
import type { ModuleFactory } from './types.ts';

/** Migration 0553's queues: the morning scan holds a slot, the send one reminder row's id. */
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

/** Mail server failures worth another try. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

const MANAGE = 'passport.profile.manage';

type Tables = {
  'app.tenant': { id: string; timezone: string; base_currency: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

const tenantRow = (tx: TenantTransaction) =>
  tx
    .$extendTables<Tables>()
    .selectFrom('app.tenant')
    .where((eb) => eb('id', '=', eb.fn<string>('app.current_tenant_id', [])));

const today = async (tx: TenantTransaction): Promise<string> => {
  const { timezone } = await tenantRow(tx).select('timezone').executeTakeFirstOrThrow();
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
};

const toolOn = async (tx: TenantTransaction): Promise<boolean> =>
  (
    await tx
      .$extendTables<Tables>()
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'passport')
      .executeTakeFirst()
  )?.enabled === true;

export const passportComposition: ModuleFactory = ({ platform, jobs, mail }) => {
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
      if ((await records.duplicates(tx, person)).length > 0) return null;
      return records.create(tx, person, { membershipId, permission: MANAGE });
    },
    members: memberNames,
    today,
    currency: async (tx) =>
      (await tenantRow(tx).select('base_currency').executeTakeFirstOrThrow()).base_currency,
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
        { today: await today(trx), recipients: await membersWith(trx, MANAGE) },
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
      consoleLink(
        tx,
        mail.consoleAddress ?? null,
        `/organisation-profile?view=document&id=${documentId}`,
      ),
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

  return {
    jobs: [reminderScanJob, reminderSendJob],
    repoints: [passportRepoint],
    subjectData: [passportSubjectData],
    subjectRules: passportSubjectRules,
    routes: [
      route(routes.getProfile, handlers.getProfile),
      route(routes.startProfile, handlers.startProfile, {
        replay: ({ tx }) => replays.readStarted(tx),
      }),
      route(routes.updateProfile, handlers.updateProfile),
      route(routes.confirmProfile, handlers.confirmProfile),
      route(routes.getProfileHistory, recordHistory('passport.profile', 'profileId')),
      route(routes.addExtraDetail, handlers.addExtraDetail, {
        replay: ({ tx, id }) => replays.readExtraDetail(tx, created(id)),
      }),
      route(routes.updateExtraDetail, handlers.updateExtraDetail),
      route(routes.removeExtraDetail, handlers.removeExtraDetail),
      route(routes.addProfilePerson, handlers.addProfilePerson, {
        replay: ({ tx, id }) => replays.readPerson(tx, created(id)),
      }),
      route(routes.updateProfilePerson, handlers.updateProfilePerson),
      route(routes.removeProfilePerson, handlers.removeProfilePerson),
      route(routes.addProfileYear, handlers.addProfileYear, {
        replay: ({ tx, id }) => replays.readYear(tx, created(id)),
      }),
      route(routes.updateProfileYear, handlers.updateProfileYear),
      route(routes.removeProfileYear, handlers.removeProfileYear),
      route(routes.addBankEvidence, handlers.addBankEvidence, {
        replay: ({ tx, id }) => replays.readAccount(tx, created(id)),
      }),
      route(routes.updateBankEvidence, handlers.updateBankEvidence),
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
      route(routes.updateDocument, handlers.updateDocument),
      route(routes.addDocumentVersion, handlers.addDocumentVersion, {
        replay: ({ tx, input }) => handlers.readDocument(tx, input.params.documentId),
      }),
      route(routes.setVersionExpiry, handlers.setVersionExpiry),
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
      route(routes.updateDocumentKind, handlers.updateDocumentKind),
    ],
  };
};
