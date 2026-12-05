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
// run in the worker, which is the only process given the job file reader. Not
// yet wired: the merge reversal (party's merge contract has no unmerge, and
// the schema has no record of the rows a merge moved). Assure's re-point is
// wired, so a merge is no longer refused for want of it; a merge also closes
// assure's open duplicate flags naming the loser, as the member merging.
// The four import routes are left out of `crmComposition`: the file service
// stores a CSV for the import purpose, but no route takes the upload (the
// grants attachment route takes the form's file types, which have no CSV), so
// a member has no file to start an import from. `crmWithImportRoutes` has them,
// and the parse job is registered either way. Switch `moduleCompositions` to it
// when crm publishes an upload route that stores with `importFileTypes`.

import { createHash, createHmac } from 'node:crypto';

import { closeMergedFlags } from '@pixel-scientists/assure/server';
import { crmRoutes, declareCrmSubscriptions } from '@pixel-scientists/crm/contracts';
import {
  crmErasure,
  crmHandlers,
  crmImportHandlers,
  crmImportParser,
  crmRepoint,
  crmSubjectData,
  crmTimelineEvents,
  type CrmDependencies,
  type ImportDependencies,
} from '@pixel-scientists/crm/server';
import { attempt } from '@pixel-scientists/db';
import {
  defineEventHandler,
  defineQueue,
  JobError,
  sendJob,
  type Queue,
} from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { registerRepoints, type PartyMerges } from '@pixel-scientists/party/contracts';
import { grantsTimelineReads } from '@pixel-scientists/grants/server';
import {
  createPartyMerges,
  partyNewRecords,
  partyReadsForCrm,
  type PartyRequest,
} from '@pixel-scientists/party/server';
import { z } from 'zod';

import { route, type Route } from '../routes/register.ts';
import type { ModuleJob } from '../worker/registry.ts';
import type { ModuleComposition, ModuleDependencies, ModuleFactory } from './types.ts';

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

function compose(
  { platform, settings, repoints, jobs, jobFiles }: ModuleDependencies,
  withImportRoutes: boolean,
): ModuleComposition {
  const { previewSecret } = settings.crm ?? {};
  // Built on first use, once every composition has given its re-point.
  let executor: PartyMerges<PartyRequest> | undefined;
  const merges = (): PartyMerges<PartyRequest> =>
    (executor ??= createPartyMerges({
      repoints: registerRepoints(repoints()),
      notFound: platform.notFound,
    }));
  const handlerDeps: CrmDependencies = {
    notFound: platform.notFound,
    refuse: platform.refuse,
    parties: partyReadsForCrm,
    merges: {
      mergeParties: async (request, input) => {
        const outcome = await merges().mergeParties(request, input);
        if (!outcome.merged) return outcome;
        // The contract's re-point has no member to close assure's flags as, so it is done here.
        const closed = await closeMergedFlags(request.tx, input.loserId, request.membership.id);
        if (closed.length === 0) return outcome;
        const assure = { ...outcome.counts.assure, 'assure.duplicate_flag': closed.length };
        return { merged: true, counts: { ...outcome.counts, assure } };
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
  };
  const handlers = crmHandlers(handlerDeps);

  const imports: ImportDependencies = {
    files: jobFiles,
    parties: partyNewRecords({
      forbidden: platform.forbidden,
      invalid: () => platform.refuse(400, 'This record is not valid. Check the row and try again.'),
    }),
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

  const routes: Route[] = [
    route(crmRoutes.searchParties, handlers.searchParties),
    route(crmRoutes.getOrganisationRecord, handlers.getOrganisationRecord),
    route(crmRoutes.getPersonRecord, handlers.getPersonRecord),
    route(crmRoutes.getTimeline, handlers.getTimeline),
    route(crmRoutes.recordInteraction, handlers.recordInteraction, {
      replay: ({ tx, id }) => handlers.replayInteraction({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.listDuplicates, handlers.listDuplicates),
    route(crmRoutes.listPartyDuplicates, handlers.listPartyDuplicates),
    route(crmRoutes.dismissDuplicate, handlers.dismissDuplicate, {
      replay: ({ tx, id }) => handlers.replayDismissal({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.getMergeRecord, handlers.getMergeRecord),
    route(crmRoutes.listPartyMerges, handlers.listPartyMerges),
    route(crmRoutes.listExternalReferences, handlers.listExternalReferences),
    route(crmRoutes.addExternalReference, handlers.addExternalReference, {
      replay: ({ tx, id }) => handlers.replayReference({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.removeExternalReference, handlers.removeExternalReference),
    route(crmRoutes.listLists, handlers.listLists),
    route(crmRoutes.createList, handlers.createList, {
      replay: ({ tx, id }) => handlers.replayList({ tx, id: platform.created(id) }),
    }),
    route(crmRoutes.updateList, handlers.updateList),
    route(crmRoutes.archiveList, handlers.archiveList),
    route(crmRoutes.listMembers, handlers.listMembers),
    // A repeat changes nothing, which is what a replay answers: nothing was changed again.
    route(crmRoutes.addMembers, handlers.addMembers, {
      replay: ({ input }) => Promise.resolve({ changed: 0, unchanged: input.body.partyIds.length }),
    }),
    route(crmRoutes.removeMembers, handlers.removeMembers, {
      replay: ({ input }) => Promise.resolve({ changed: 0, unchanged: input.body.partyIds.length }),
    }),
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
    route(crmRoutes.updateSegment, handlers.updateSegment),
    route(crmRoutes.archiveSegment, handlers.archiveSegment),
    route(crmRoutes.segmentMembers, handlers.segmentMembers),
  ];

  if (withImportRoutes) {
    routes.push(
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
        // A confirmed import answers from its counts: what was not created had an error or was a copy.
        replay: async ({ tx, context, input }) => {
          const { result, rows } = await importing.getImport({ tx, context, input });
          if (result === null) throw platform.notFound();
          return {
            created: result.created,
            skippedErrors: rows.withErrors,
            skippedDuplicates: result.skipped - rows.withErrors,
          };
        },
      }),
    );
  }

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
    repoints: [crmRepoint],
  };
}

export const crmComposition: ModuleFactory = (deps) => compose(deps, false);
export const crmWithImportRoutes: ModuleFactory = (deps) => compose(deps, true);
