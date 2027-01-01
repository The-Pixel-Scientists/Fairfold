// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The crm module's composition (ADR 0016): its routes and its erasure
// contribution, built from the platform's dependencies. Every handler runs in
// the request's transaction, so row-level security keeps each answer in the
// caller's tenant, and the platform has checked the module switch, the
// permission and the step-up window before it runs.
//
// The merge runs over every module's re-point, read from the composed list
// when a merge runs. The import's parse job and the timeline's event handler
// run in the worker, which is the only process given the job file reader.
// Assure's re-point is wired, so a merge is no longer refused for want of it;
// a merge also closes assure's open duplicate flags naming the loser, as the
// member merging, and an unmerge leaves them closed. A merge records the rows
// it changed, and its reversal moves exactly those back.
// An import starts from a CSV file uploaded to its own route, which stores
// only text/csv (the import purpose, migration 0124), never an attachment's
// types; the parse job reads it back in the worker.

import { createHash, createHmac } from 'node:crypto';

import { closeMergedFlags, reopenMergedFlags } from '@pixel-scientists/assure/server';
import {
  crmRoutes,
  declareCrmSubscriptions,
  IMPORT_MAX_BYTES,
} from '@pixel-scientists/crm/contracts';
import {
  crmErasure,
  crmHandlers,
  crmMailLogHandlers,
  crmImportHandlers,
  crmImports,
  crmNewRecordHandlers,
  crmImportParser,
  crmRepoint,
  crmSubjectData,
  crmWarehouse,
  crmTimelineEvents,
  interactionProposal,
  organisationTasks,
  type CrmDependencies,
  type ImportDependencies,
} from '@pixel-scientists/crm/server';
import { attempt, funderFormats, type Transaction } from '@pixel-scientists/db';
import {
  defineEventHandler,
  defineQueue,
  JobError,
  sendJob,
  type Queue,
} from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import {
  fileRefusalMessages,
  importFileTypes,
  type FileView,
} from '@pixel-scientists/domain/files';
import { registerRepoints, type PartyMerges } from '@pixel-scientists/party/contracts';
import {
  applicantParties,
  grantLabels,
  grantsTimelineItems,
  grantsTimelineReads,
  organisationStandings,
} from '@pixel-scientists/grants/server';
import {
  createPartyMerges,
  partyImportRecords,
  partyNewRecords,
  partyReadsForCrm,
  type PartyRequest,
} from '@pixel-scientists/party/server';
import { z } from 'zod';

import type { MemberContext } from '../context.ts';
import { readForRecords } from '../email/inbound/dropped.ts';
import { inboundMailRoutes } from '../email/inbound/receive.ts';
import { recordTaskRouteList } from '../platform/tasks/index.ts';
import { route, type Route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { stopHasher } from './consent.ts';
import { emailGrantsChange, settingsChange } from './last-changes.ts';
import type { ModuleComposition, ModuleDependencies, ModuleFactory } from './types.ts';

type Column<S> = { readonly __select__: S; readonly __insert__: never; readonly __update__: never };

/** party.person and app.membership as a logged email's member name reads them. */
type MemberTables = {
  'app.membership': { id: string; user_id: string };
  'party.person': { user_id: string | null; given_name: string | null; family_name: string | null };
};

/** A member's name, as the team page shows it, or null when their record has none. */
async function memberName(tx: Transaction<unknown>, membershipId: string): Promise<string | null> {
  const row = await tx
    .$extendTables<MemberTables>()
    .selectFrom('app.membership as m')
    .innerJoin('party.person as p', 'p.user_id', 'm.user_id')
    .select(['p.given_name', 'p.family_name'])
    .where('m.id', '=', membershipId)
    .executeTakeFirst();
  const name = [row?.given_name, row?.family_name].filter(Boolean).join(' ');
  return name === '' ? null : name;
}

/** app.file as an upload's replay reads it. */
type UploadTables = {
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: Column<string>;
    created_by: string;
    created_at: Column<Date>;
    scan_state: string;
    erased_at: Date | null;
    job_output: boolean;
  };
};

/** A CSV file the member uploaded to import from, as the upload answered it, or null. */
async function uploadedImportFile(
  tx: Transaction<unknown>,
  fileId: string,
  membershipId: string,
): Promise<FileView | null> {
  const row = await tx
    .$extendTables<UploadTables>()
    .selectFrom('app.file')
    .select(['id', 'name', 'size_bytes', 'created_at'])
    .where('id', '=', fileId)
    .where('created_by', '=', membershipId)
    .where('content_type', 'in', importFileTypes)
    .where('scan_state', '=', 'clean')
    .where('erased_at', 'is', null)
    .where('job_output', '=', false)
    .executeTakeFirst();
  if (row === undefined) return null;
  return {
    id: row.id,
    name: row.name,
    type: 'text/csv',
    bytes: Number(row.size_bytes),
    uploadedAt: row.created_at.toISOString(),
  };
}

/** The parse queue (migration 0063): one waiting job per import, by its id. */
export const importParseQueue = defineQueue(
  'crm.import_parse',
  'tenant',
  z.strictObject({ importId: idSchema }),
);

/** What party's resolve reads: the transaction alone, so a job gives it nothing to audit or act as. */
const jobRequest = (tx: PartyRequest['tx']): PartyRequest => ({
  tx,
  audit: {
    record: () => Promise.reject(new Error('A job has no request to audit.')),
    read: () => Promise.reject(new Error('A job has no request to audit.')),
  },
  membership: { id: '' },
});

/** Assure's duplicate flags, which a merge closes and its undo reopens. */
const FLAG_TABLE = 'assure.duplicate_flag';

export const crmComposition: ModuleFactory = ({
  platform,
  settings,
  repoints,
  jobs,
  jobFiles,
  database,
}: ModuleDependencies): ModuleComposition => {
  const { previewSecret } = settings.crm ?? {};
  // Built on first use, once every composition has given its re-point.
  let executor: PartyMerges<PartyRequest> | undefined;
  const merges = (): PartyMerges<PartyRequest> =>
    (executor ??= createPartyMerges({
      repoints: registerRepoints(repoints()),
      notFound: platform.notFound,
      hashAddress: stopHasher({ settings }),
    }));
  const handlerDeps: CrmDependencies = {
    notFound: platform.notFound,
    refuse: platform.refuse,
    parties: partyReadsForCrm,
    standings: organisationStandings,
    merges: {
      mergeParties: async (request, input) => {
        const outcome = await merges().mergeParties(request, input);
        if (!outcome.merged) return outcome;
        // The contract's re-point has no member to close assure's flags as, so it is done here,
        // and the merge record keeps which it closed for an undo to reopen.
        const closed = await closeMergedFlags(request.tx, input.loserId, request.membership.id);
        if (closed.length === 0) return outcome;
        const assure = { ...outcome.counts.assure, [FLAG_TABLE]: closed.length };
        return {
          ...outcome,
          counts: { ...outcome.counts, assure },
          rows: [
            ...outcome.rows,
            ...closed.map((rowId) => ({
              module: 'assure' as const,
              table: FLAG_TABLE,
              rowId,
              change: 'link_ended' as const,
            })),
          ],
        };
      },
      unmergeParties: async (request, input) => {
        const isFlag = (row: (typeof input.rows)[number]) =>
          row.module === 'assure' && row.table === FLAG_TABLE && row.change === 'link_ended';
        const flags = input.rows.filter(isFlag).map(({ rowId }) => rowId);
        const outcome = await merges().unmergeParties(request, {
          ...input,
          rows: input.rows.filter((row) => !isFlag(row)),
        });
        if (!outcome.unmerged || flags.length === 0) return outcome;
        const reopened = await reopenMergedFlags(request.tx, flags, request.membership.id);
        if (reopened.length === 0) return outcome;
        const assure = { ...outcome.counts.assure, [FLAG_TABLE]: reopened.length };
        return { ...outcome, counts: { ...outcome.counts, assure } };
      },
      duplicateCandidates: (request, partyId) => merges().duplicateCandidates(request, partyId),
      resolveParty: (request, partyId) => merges().resolveParty(request, partyId),
    },
    attempt,
    signPreview: (text) => {
      if (previewSecret === undefined) throw new Error('The merge preview secret is not set.');
      return createHmac('sha256', previewSecret.reveal()).update(text).digest('base64url');
    },
    digest: (text) => createHash('sha256').update(text).digest('hex'),
    grantItems: grantsTimelineItems,
  };
  const handlers = crmHandlers(handlerDeps);
  const { mailLog } = settings;
  const mailing = crmMailLogHandlers<MemberContext>(handlerDeps, {
    address:
      mailLog === undefined ? undefined : { domain: mailLog.domain, localPart: mailLog.localPart },
    grantLabels,
    memberName,
    applicants: applicantParties,
    read: (tx, context, bytes) => readForRecords(tx, context.files, bytes, mailLog?.domain),
  });

  const recordRefusals = {
    forbidden: platform.forbidden,
    invalid: () => platform.refuse(400, 'This record is not valid. Check the row and try again.'),
  };
  const imports: ImportDependencies = {
    files: jobFiles,
    parties: { ...partyNewRecords(recordRefusals), ...partyImportRecords(recordRefusals) },
    digest: handlerDeps.digest,
    queueParse: async (tx, importId, by) => {
      await sendJob(
        tx,
        importParseQueue,
        { importId },
        { sender: jobs, requestId: by.requestId, causingUserId: by.membershipId },
        { singletonOn: ['importId'] },
      );
    },
  };
  const importing = crmImportHandlers(handlerDeps, imports);
  const adding = crmNewRecordHandlers(handlerDeps, imports.parties);

  const routes: Route[] = [
    route(crmRoutes.searchParties, handlers.searchParties),
    route(crmRoutes.getCrmOverview, handlers.getCrmOverview),
    route(crmRoutes.getReach, handlers.getReach),
    route(crmRoutes.listReachedOrganisations, handlers.listReachedOrganisations),
    route(crmRoutes.getOrganisationRecord, handlers.getOrganisationRecord),
    ...recordTaskRouteList(
      { list: crmRoutes.listOrganisationTasks, add: crmRoutes.addOrganisationTask },
      'organisationId',
      organisationTasks,
    ),
    route(crmRoutes.getPersonRecord, handlers.getPersonRecord),
    route(crmRoutes.getTimeline, handlers.getTimeline),
    route(crmRoutes.recordInteraction, handlers.recordInteraction, {
      replay: ({ tx, id }) => handlers.replayInteraction({ tx, id: platform.created(id) }),
      proposal: interactionProposal<MemberContext>({
        ...handlerDeps,
        timeZone: (tx, context) => platform.tenantTimeZone(tx, context.session.tenant),
        formats: funderFormats,
      }),
    }),
    route(crmRoutes.findSimilarRecords, adding.findSimilarRecords),
    route(crmRoutes.addRecord, adding.addRecord, {
      replay: ({ tx, id }) => adding.replayRecord({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.listDuplicates, handlers.listDuplicates),
    route(crmRoutes.listPartyDuplicates, handlers.listPartyDuplicates),
    route(crmRoutes.dismissDuplicate, handlers.dismissDuplicate, {
      replay: ({ tx, id }) => handlers.replayDismissal({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.getMergeRecord, handlers.getMergeRecord),
    route(crmRoutes.listPartyMerges, handlers.listPartyMerges),
    route(crmRoutes.listExternalReferences, handlers.listExternalReferences),
    route(crmRoutes.findByExternalReference, handlers.findByExternalReference),
    route(crmRoutes.addExternalReference, handlers.addExternalReference, {
      replay: ({ tx, id }) => handlers.replayReference({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.removeExternalReference, handlers.removeExternalReference),
    route(crmRoutes.listRelationshipKinds, handlers.listRelationshipKinds),
    route(crmRoutes.addRelationshipKind, handlers.addRelationshipKind, {
      replay: ({ tx, id }) => handlers.replayRelationshipKind({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.archiveRelationshipKind, handlers.archiveRelationshipKind),
    route(crmRoutes.listRelationships, handlers.listRelationships),
    route(crmRoutes.addRelationship, handlers.addRelationship, {
      replay: ({ tx, id, input }) =>
        handlers.replayRelationship({
          tx,
          id: platform.created(id),
          partyId: input.params.partyId,
        }),
    }),
    // An API client's change of a record is replayed from the record as it reads now (ADR 0066).
    route(crmRoutes.changeRelationshipDates, handlers.changeRelationshipDates, {
      replay: ({ tx, input: { params } }) =>
        handlers.replayRelationship({ tx, id: params.relationshipId, partyId: params.partyId }),
      ...changeOf('crm.relationship', 'relationshipId'),
    }),
    route(crmRoutes.listLists, handlers.listLists),
    route(crmRoutes.createList, handlers.createList, {
      replay: ({ tx, id }) => handlers.replayList({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.updateList, handlers.updateList, {
      replay: ({ tx, input }) => handlers.replayList({ tx, id: input.params.listId }),
      ...changeOf('crm.list', 'listId'),
    }),
    route(crmRoutes.archiveList, handlers.archiveList),
    route(crmRoutes.getList, handlers.getList),
    route(crmRoutes.listMembers, handlers.listMembers),
    // A repeat changes nothing, which is what a replay answers: nothing was changed again.
    route(crmRoutes.addMembers, handlers.addMembers, {
      replay: ({ input }) => Promise.resolve({ changed: 0, unchanged: input.body.partyIds.length }),
    }),
    route(crmRoutes.removeMembers, handlers.removeMembers, {
      replay: ({ input }) => Promise.resolve({ changed: 0, unchanged: input.body.partyIds.length }),
    }),
    route(crmRoutes.listOwnFieldFilters, handlers.listOwnFieldFilters),
    route(crmRoutes.listSegments, handlers.listSegments),
    route(crmRoutes.getSegment, handlers.getSegment),
    route(crmRoutes.createSegment, handlers.createSegment, {
      replay: ({ tx, context, id }) =>
        handlers.getSegment({
          tx,
          context,
          input: { params: { segmentId: platform.created(id) } },
        }),
    }),
    route(crmRoutes.updateSegment, handlers.updateSegment, changeOf('crm.segment', 'segmentId')),
    route(crmRoutes.archiveSegment, handlers.archiveSegment),
    route(crmRoutes.segmentMembers, handlers.segmentMembers),
    route(crmRoutes.getMailLog, mailing.getMailLog),
    route(crmRoutes.changeMailLog, mailing.changeMailLog, settingsChange('crm.mail_log_address')),
    route(crmRoutes.listPartyEmails, mailing.listPartyEmails),
    route(crmRoutes.listGrantEmails, mailing.listGrantEmails),
    route(crmRoutes.getLoggedEmail, mailing.getLoggedEmail),
    route(crmRoutes.setLoggedEmailGrants, mailing.setLoggedEmailGrants, emailGrantsChange),
    route(crmRoutes.readDroppedEmail, mailing.readDroppedEmail),
    route(crmRoutes.fileDroppedEmail, mailing.fileDroppedEmail, {
      replay: ({ tx, context, id }) =>
        mailing.replayDroppedEmail({ tx, context, id: platform.created(id) }),
    }),
    route(crmRoutes.downloadLoggedEmailFile, async ({ tx, context, input }) => {
      const { emailId, fileId } = input.params;
      if (!(await mailing.loggedEmailFile(tx, emailId, fileId))) throw platform.notFound();
      return context.files.send(fileId, { audit: true });
    }),
  ];

  // The mail relay's route, on a server set up to take logged email (ADR 0062).
  if (mailLog?.secret !== undefined) {
    routes.push(
      ...inboundMailRoutes({
        settings: { ...mailLog, secret: mailLog.secret },
        pool: database.pool,
        inTenant: database.inTenant,
        jobs,
      }),
    );
  }

  routes.push(
    route(
      crmRoutes.uploadImportFile,
      async ({ context, input }) => {
        const stored = await context.files.store({
          name: input.body.name,
          bytes: input.body.bytes,
          allowedTypes: importFileTypes,
          maxBytes: IMPORT_MAX_BYTES,
        });
        if ('refusal' in stored) {
          // Answered after the commit, so the refused file's row and audit event are kept.
          const message = fileRefusalMessages[stored.refusal];
          context.afterCommit(() => Promise.reject(platform.refuse(400, message)));
          return undefined as never;
        }
        return stored.file;
      },
      {
        replay: async ({ tx, context, id }) => {
          const file = await uploadedImportFile(tx, platform.created(id), context.membership.id);
          if (file === null) throw platform.notFound();
          return file;
        },
      },
    ),
    route(crmRoutes.startImport, importing.startImport, {
      replay: ({ tx, context, id }) =>
        importing.getImport({
          tx,
          context,
          input: { params: { importId: platform.created(id) } },
        }),
    }),
    route(crmRoutes.getImport, importing.getImport),
    route(crmRoutes.listImportRows, importing.listImportRows),
    route(crmRoutes.confirmImport, importing.confirmImport, {
      replay: ({ tx, input }) => importing.importResult(tx, input.params.importId),
    }),
  );

  // Merging signs its preview, so a server without the secret has no merge route.
  if (previewSecret !== undefined) {
    routes.push(
      route(crmRoutes.previewMerge, handlers.previewMerge),
      route(crmRoutes.confirmMerge, handlers.confirmMerge, {
        replay: ({ tx, context, id }) =>
          handlers.getMergeRecord({
            tx,
            context,
            input: { params: { mergeRecordId: platform.created(id) } },
          }),
      }),
      route(crmRoutes.reverseMerge, handlers.reverseMerge, {
        replay: ({ tx, context, id }) =>
          handlers.getMergeRecord({
            tx,
            context,
            input: { params: { mergeRecordId: platform.created(id) } },
          }),
      }),
    );
  }

  declareCrmSubscriptions();
  const parseImport = crmImportParser(imports);
  const onEvent = crmTimelineEvents({
    grants: grantsTimelineReads,
    parties: partyReadsForCrm,
    attempt,
    resolveParty: async (tx, partyId) =>
      (await merges().resolveParty(jobRequest(tx), partyId))?.id ?? null,
  });
  const timeline = defineEventHandler('crm', async (trx, job) => {
    if ((await onEvent(trx, job.data)) === 'missing') throw new JobError('not_found');
  });
  const moduleJobs: ModuleJob[] = [
    {
      queue: importParseQueue,
      handler: async (trx, job) => {
        const payload = importParseQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        if ((await parseImport(trx, payload.data.importId)) === 'missing') {
          throw new JobError('not_found');
        }
      },
    },
    {
      // The event queue is always a tenant queue; defineEventHandler parses the event and checks its tenant.
      queue: timeline.queue as Queue<z.ZodObject, 'tenant'>,
      handler: (trx, job) => timeline.handle(trx, job),
    },
  ];

  return {
    routes,
    jobs: moduleJobs,
    erasure: [crmErasure],
    subjectData: [crmSubjectData],
    warehouse: [crmWarehouse],
    repoints: [crmRepoint],
    taskOwners: [organisationTasks],
    imports: [crmImports],
  };
};
