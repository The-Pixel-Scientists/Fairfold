// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The assure module's composition (ADR 0016, ADR 0031): its routes, jobs and
// erasure contribution, built from the platform's dependencies. Every handler
// runs in the request's transaction, so row-level security keeps each answer
// in the caller's tenant, and the platform has checked the module switch, the
// permission and the step-up window before it runs.
//
// Registry calls go out through the platform's outbound dispatcher; a register
// whose key is not set has no adapter and answers "not set up". Job payloads
// hold ids only (ADR 0009). Nothing here rejects, holds or decides anything
// about an application or a party: a match waits for a named member (rule 9).
//
// The daily sanctions list download is a platform job, wired in
// worker/jobs/sanctions-list.ts. A person's own record and an organisation's
// contacts are screened through party's name read.

import { createHash } from 'node:crypto';

import {
  assureRoutes,
  registrySchema,
  screeningMatchFound,
} from '@pixel-scientists/assure/contracts';
import {
  assureErasure,
  assureRepoint,
  assureSubjectData,
  assureWarehouse,
  createRegistryAdapters,
  duplicateHandlers,
  isChecklistFile,
  isVisitEvidence,
  REFRESH_QUEUE,
  registersOff,
  registryHandlers,
  registryRefresh,
  responseHandlers,
  riskHandlers,
  SCREENING_QUEUE,
  screeningHandlers,
  screeningJob,
  submissionSubscriber,
  templateHandlers,
  uploadedFile,
  visitCalendar,
  visitFieldSource,
  visitHandlers,
  visitProposal,
  type PartyReader,
  type NamedParty,
  type QueueRefresh,
} from '@pixel-scientists/assure/server';
import {
  defineEventHandler,
  defineQueue,
  JobError,
  publish,
  sendJob,
  type JobErrorCode,
  type Queue,
} from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { fileRefusalMessages, fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { defineSubscriptions } from '@pixel-scientists/domain/events';
import { sharedBankDetails } from '@pixel-scientists/finance/server';
import { applicationSubmitted } from '@pixel-scientists/grants/contracts';
import {
  readApplicantContact,
  readOverdueReports,
  readRiskFacts,
} from '@pixel-scientists/grants/server';
import { registerRepoints } from '@pixel-scientists/party/contracts';
import {
  createPartyMerges,
  organisationNames,
  partyNames,
  partyRepoint,
} from '@pixel-scientists/party/server';
import { z } from 'zod';

import { recordAudit, type JobActor } from '../audit/writer.ts';
import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/record-history.ts';
import { memberNames } from '../platform/members/names.ts';
import { route, type Route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { checklistResponseChange, settingsChange } from './last-changes.ts';
import type { ModuleFactory } from './types.ts';

/**
 * The refresh queue (migration 0053): one identifier by `{ organisationId, registry }`, or the
 * platform fan-out's per-tenant scan by `{ slot }`. The job checks which of the two it was given.
 */
export const refreshQueue = defineQueue(
  REFRESH_QUEUE,
  'tenant',
  z.strictObject({
    slot: idSchema.optional(),
    organisationId: idSchema.optional(),
    registry: registrySchema.optional(),
  }),
);

/** The screening queue (migration 0055): one queued run, by id. */
export const screeningQueue = defineQueue(
  SCREENING_QUEUE,
  'tenant',
  z.strictObject({ runId: idSchema }),
);

/** The job as the audit trail names it: the system, with the job's id and the member whose request caused it. */
const actorOf = (job: {
  readonly id: string;
  readonly context: { readonly causingUserId: string | null };
}): JobActor => ({
  kind: 'job',
  jobId: job.id,
  originMembershipId: job.context.causingUserId,
});

/** Names through party's worker read: a person's own name, or an organisation's and its contacts'. */
const party: PartyReader = partyNames;

/** Who each payee is: organisations at once, then the people among them. */
const readNames: Parameters<typeof duplicateHandlers>[0]['readNames'] = async (tx, ids) => {
  const names = new Map<string, NamedParty>();
  for (const [id, name] of await organisationNames(tx, ids)) {
    names.set(id, { kind: 'organisation', name });
  }
  for (const id of new Set(ids)) {
    if (names.has(id)) continue;
    const own = (await partyNames.names(tx, id))?.find(({ partyId }) => partyId === id);
    if (own !== undefined) names.set(id, { kind: 'person', name: own.name });
  }
  return names;
};

const fail = (code: JobErrorCode): Error => new JobError(code);

type By = Parameters<QueueRefresh>[2];

export const assureComposition: ModuleFactory = ({ jobs, log, outbound, platform, settings }) => {
  defineSubscriptions('assure', [applicationSubmitted.name]);

  const adapters = createRegistryAdapters(settings.assure.registryKeys, { fetch: outbound.fetch });
  const off = registersOff(adapters);
  if (off.length > 0) {
    log?.warn({ code: 'registers_off' }, `Registers not set up: ${off.join(', ')}.`);
  }

  const queueRefresh: QueueRefresh = (tx, data, by) =>
    sendJob(
      tx,
      refreshQueue,
      data,
      { sender: jobs, ...by },
      { singletonOn: ['organisationId', 'registry'] },
    );
  const queueScreening = (tx: Parameters<QueueRefresh>[0], data: { runId: string }, by: By) =>
    sendJob(tx, screeningQueue, data, { sender: jobs, ...by }, { singletonOn: ['runId'] });
  const auditAsJob: Parameters<typeof screeningJob>[0]['audit'] = (tx, job, event) =>
    recordAudit(tx, actorOf(job), event);

  const registry = registryHandlers({
    adapters,
    queueRefresh,
    notFound: platform.notFound,
    refuse: platform.refuse,
  });
  const screening = screeningHandlers({
    party,
    queueScreening,
    notFound: platform.notFound,
    refuse: platform.refuse,
  });
  const checklistDeps = {
    notFound: platform.notFound,
    refuse: platform.refuse,
    readApplicant: readApplicantContact,
  };
  const checklists = templateHandlers(checklistDeps);
  const responses = responseHandlers(checklistDeps);
  const visits = visitHandlers({
    ...checklistDeps,
    memberNames,
    visitors: (tx) => platform.membersWith(tx, 'assure.visits.manage'),
  });
  const risk = riskHandlers({
    ...checklistDeps,
    readFacts: readRiskFacts,
    readOverdue: readOverdueReports,
  });
  const duplicates = duplicateHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    parties: createPartyMerges({
      repoints: registerRepoints([partyRepoint]),
      notFound: platform.notFound,
    }),
    readApplicant: readApplicantContact,
    readSharedDetails: sharedBankDetails,
    readNames,
    digest: (text) => createHash('sha256').update(text).digest('hex'),
  });

  /** Stores a file a visit or checklist will link, scanned first (ADR 0030); the save links it. */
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
  const replayUpload = async ({
    tx,
    context,
    id,
  }: {
    tx: TenantTransaction;
    context: MemberContext;
    id: string | null;
  }) => {
    const file = await uploadedFile(tx, platform.created(id), context.membership.id);
    if (file === null) throw platform.notFound();
    return file;
  };

  const routes: Route[] = [
    route(assureRoutes.listOrganisationLookups, registry.listOrganisationLookups),
    // The first answer has no id of its own to read again, so a repeat answers as the queue does.
    route(assureRoutes.refreshOrganisationLookup, registry.refreshOrganisationLookup, {
      replay: () =>
        Promise.reject(platform.refuse(409, 'A lookup for this register is already queued.')),
    }),
    route(assureRoutes.listLookupOfficers, registry.listLookupOfficers),
    route(assureRoutes.linkLookupOfficer, registry.linkLookupOfficer),
    route(assureRoutes.startScreeningRun, screening.startScreeningRun, {
      replay: ({ tx, id }) => screening.replayScreeningRun({ tx, id }),
    }),
    route(assureRoutes.listScreeningRuns, screening.listScreeningRuns),
    route(assureRoutes.getScreeningRun, screening.getScreeningRun),
    route(assureRoutes.listScreeningMatches, screening.listScreeningMatches),
    route(assureRoutes.getScreeningMatch, screening.getScreeningMatch),
    route(assureRoutes.decideScreeningMatch, screening.decideScreeningMatch, {
      replay: ({ tx, id }) => screening.replayMatchDecision({ tx, id }),
    }),
    route(assureRoutes.listApplicationDuplicateFlags, duplicates.listApplicationDuplicateFlags),
    route(assureRoutes.listPartyDuplicateFlags, duplicates.listPartyDuplicateFlags),
    route(assureRoutes.dismissDuplicateFlag, duplicates.dismissDuplicateFlag),
    route(assureRoutes.listSharedBankDetails, duplicates.listSharedBankDetails),
    route(assureRoutes.listChecklists, checklists.listChecklists),
    route(assureRoutes.getChecklist, checklists.getChecklist),
    route(assureRoutes.createChecklist, checklists.createChecklist, {
      replay: ({ tx, id }) => checklists.replayChecklist({ tx, id: platform.created(id) }),
    }),
    route(assureRoutes.publishChecklistVersion, checklists.publishChecklistVersion, {
      replay: ({ tx, input }) => checklists.replayChecklist({ tx, id: input.params.checklistId }),
    }),
    route(assureRoutes.listApplicationChecklists, responses.listApplicationChecklists),
    route(assureRoutes.getChecklistResponse, responses.getChecklistResponse),
    route(assureRoutes.getChecklistResponseHistory, async ({ tx, context, input }) => {
      const responseId = await responses.savedResponseId(tx, input.params);
      if (responseId === null) return { events: [], nextCursor: null };
      return recordHistory(
        'assure.checklist_response',
        'responseId',
      )({
        tx,
        context,
        input: { params: { responseId }, query: input.query },
      });
    }),
    route(
      assureRoutes.saveChecklistResponse,
      responses.saveChecklistResponse,
      checklistResponseChange,
    ),
    route(assureRoutes.uploadChecklistFile, storeFile, { replay: replayUpload }),
    route(assureRoutes.downloadChecklistFile, async ({ tx, context, input }) => {
      const { fileId, ...key } = input.params;
      if (!(await isChecklistFile(tx, key, fileId))) throw platform.notFound();
      return context.files.send(fileId, { audit: true });
    }),
    route(assureRoutes.listVisits, visits.listVisits),
    route(assureRoutes.getVisitChoices, visits.getVisitChoices),
    route(assureRoutes.createVisit, visits.createVisit, {
      replay: ({ tx, id }) => visits.replayVisit({ tx, id: platform.created(id) }),
    }),
    route(assureRoutes.getVisit, visits.getVisit),
    route(assureRoutes.getVisitHistory, recordHistory('assure.monitoring_visit', 'visitId')),
    route(assureRoutes.updateVisit, visits.updateVisit, {
      proposal: visitProposal(visits.holdVisitRecord),
      ...changeOf('assure.monitoring_visit', 'visitId'),
    }),
    route(assureRoutes.uploadVisitFile, storeFile, { replay: replayUpload }),
    route(assureRoutes.downloadVisitEvidence, async ({ tx, context, input }) => {
      const { visitId, fileId } = input.params;
      if (!(await isVisitEvidence(tx, visitId, fileId))) throw platform.notFound();
      return context.files.send(fileId, { audit: true });
    }),
    route(assureRoutes.getRiskSettings, risk.getRiskSettings),
    route(
      assureRoutes.setRiskSettings,
      risk.setRiskSettings,
      settingsChange('assure.risk_setting'),
    ),
    route(assureRoutes.getApplicationRisk, risk.getApplicationRisk),
    route(assureRoutes.getOrganisationRisk, risk.getOrganisationRisk),
    route(assureRoutes.addOrganisationIncome, risk.addOrganisationIncome, {
      replay: ({ tx, input }) =>
        risk.replayOrganisationRisk({ tx, organisationId: input.params.organisationId }),
    }),
    route(assureRoutes.rateOrganisation, risk.rateOrganisation, {
      replay: ({ tx, input }) =>
        risk.replayOrganisationRisk({ tx, organisationId: input.params.organisationId }),
    }),
    route(assureRoutes.listChecks, risk.listChecks),
  ];

  const refresh = registryRefresh({
    adapters,
    queueRefresh,
    audit: (tx, job, event) => recordAudit(tx, actorOf(job), event),
    fail,
  });
  const run = screeningJob({
    party,
    audit: auditAsJob,
    publishMatchFound: (tx, data, by) =>
      publish(tx, screeningMatchFound, data, {
        sender: jobs,
        requestId: by.requestId,
        causingUserId: by.causingUserId,
        causedBy: by.causingUserId,
      }),
    fail,
  });
  const submitted = defineEventHandler(
    'assure',
    submissionSubscriber({ party, queueScreening, audit: auditAsJob, fail }),
  );

  const moduleJobs: ModuleJob[] = [
    { queue: refreshQueue, handler: (trx, job) => refresh(trx, job) },
    { queue: screeningQueue, handler: (trx, job) => run(trx, job) },
    {
      // The event queue is always a tenant queue; defineEventHandler parses the event and checks its tenant.
      queue: submitted.queue as Queue<z.ZodObject, 'tenant'>,
      handler: (trx, job) => submitted.handle(trx, job),
    },
  ];

  return {
    routes,
    jobs: moduleJobs,
    erasure: [assureErasure],
    subjectData: [assureSubjectData],
    warehouse: [assureWarehouse],
    repoints: [assureRepoint],
    fieldSources: [visitFieldSource(visits, platform.notFound)],
    calendars: [
      {
        like: assureRoutes.listVisits,
        entries: ({ tx, context }) => visitCalendar(tx, context.membership.id),
      },
    ],
  };
};
