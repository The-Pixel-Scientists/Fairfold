// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's composition (ADR 0016): its routes, scope rules, jobs and
// contributions, built from the platform's dependencies. The staff routes for
// forms, drafts, versions and templates, the staff and portal routes for
// responses and the anonymous routes are here; their SQL is in
// forms-store.ts and forms-responses-store.ts, which the module's handlers
// read and write through, and forms-public.ts, which calls the database's two
// approved functions. The emails, and the jobs that send them, are in
// forms-emails.ts.
//
// The anonymous routes and the lookup by reference need the two server keys,
// so a server without them has neither. The party re-point (forms-repoint.ts)
// and the warehouse contribution (forms-warehouse.ts) are here, not in the
// module, whose manifest has no dependency on the db or party packages.

import {
  archiveForm,
  closeForm,
  consoleResponseRoutes,
  copyForm,
  createForm,
  createFormFromTemplate,
  FORM_DEFINITION_MAX_BYTES,
  getFeedbackTemplate,
  getForm,
  getFormDraft,
  getFormHistory,
  getFormRetention,
  getFormSharing,
  getFormVersion,
  getFieldLibrary,
  listFeedbackTemplates,
  listFormRetention,
  listForms,
  listFormVersions,
  portalFormRoutes,
  previewFormDraft,
  publishForm,
  publicFormRoutes,
  restoreForm,
  saveFormDraft,
  updateFormRetention,
  updateFormSettings,
} from '@pixel-scientists/forms/contracts';
import {
  formsPublicHandlers,
  formsResolvers,
  formsResponseHandlers,
  formsStaffHandlers,
} from '@pixel-scientists/forms/server';
import {
  ensurePersonForUser,
  peopleByIds,
  personAccounts,
  personIdForUser,
  savePartyAnswers,
} from '@pixel-scientists/party/server';
import { peopleRefusals } from '@pixel-scientists/people/contracts';
import { appliedJobs, blindResponses } from '@pixel-scientists/people/server';

import type { MemberContext } from '../context.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { memberNames } from '../platform/members/names.ts';
import { readStored as readTenantFields } from '../platform/settings/fields.ts';
import type { TenantTransaction } from '../database.ts';
import { alsoNeeds } from '../policy/also-needs.ts';
import { route, type Route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { formsEmailJobs, placeSendQueue, queueAbout, receiptSendQueue } from './forms-emails.ts';
import {
  draftChanged,
  formsPublicDependencies,
  portalProblems,
  publicProblems,
} from './forms-public.ts';
import { formsResponseStore, watchChange } from './forms-responses-store.ts';
import { embedFunder, formsStore } from './forms-store.ts';
import { formsRepoint } from './forms-repoint.ts';
import { formsWarehouse } from './forms-warehouse.ts';
import { formsErasure, formsSubjectData } from './forms-subject.ts';
import { formDraftChange } from './last-changes.ts';
import { switchedOn } from './switched-on.ts';
import type { ModuleFactory } from './types.ts';

/** Room for a definition at its limit, written with spaces, in a request; the contract's schema checks the size itself. */
const DRAFT_BODY_LIMIT_BYTES = 2 * FORM_DEFINITION_MAX_BYTES;

const formChange = changeOf('forms.form', 'formId');
const responseChange = changeOf('forms.response', 'responseId');

export const formsComposition: ModuleFactory = ({
  database,
  embedOrigin,
  jobs,
  log,
  mail,
  platform,
  settings,
}) => {
  const staff = formsStaffHandlers<TenantTransaction>({
    notFound: platform.notFound,
    refuse: platform.refuse,
    store: formsStore,
    addresses: { portalOrigin: mail.portalOrigin, embedOrigin },
    funder: embedFunder,
  });
  /** A replay answers the form the first request made, as the form now reads. */
  const readForm = ({
    tx,
    context,
    id,
  }: {
    tx: TenantTransaction;
    context: MemberContext;
    id: string | null;
  }) => staff.getForm({ tx, context, input: { params: { formId: platform.created(id) } } });

  const keys = settings.forms;
  const responses = formsResponseHandlers<TenantTransaction>({
    notFound: platform.notFound,
    refuse: platform.refuse,
    formChanged: publicProblems.form_changed,
    draftChanged,
    cannotAnswer: (why) => portalProblems[why](),
    respondents: async (tx, membershipId, sent) => {
      // Recruitment's candidates answer a form too, and whoever shortlists without names is told none here.
      const hidden = (await switchedOn(tx, 'people'))
        ? await blindResponses(tx, membershipId)
        : new Set<string>();
      const shown = sent.filter(({ id }) => !hidden.has(id));
      const ids = shown.map(({ personId }) => personId);
      const labels = await peopleByIds(tx, ids);
      const accounts = await personAccounts(tx, ids);
      return new Map(
        shown.map(({ id, personId }) => [
          id,
          {
            name: labels.get(personId)?.name ?? null,
            email: accounts.get(personId)?.email ?? null,
          },
        ]),
      );
    },
    memberNames,
    responseReaders: (tx) => platform.membersWith(tx, 'forms.responses.read'),
    queueReceipt: queueAbout(receiptSendQueue, jobs),
    queuePlace: queueAbout(placeSendQueue, jobs),
    store: formsResponseStore,
    hashKey: keys === undefined ? undefined : Buffer.from(keys.hashKey.reveal(), 'utf8'),
    ensurePerson: ensurePersonForUser,
    saveAnswers: (tx, audit, personId, definition, answers) =>
      savePartyAnswers({ tx, audit }, { personId }, definition, answers),
  });
  /**
   * Keeps the answers to a job's form from a member who has applied for that
   * job: they are what the people they are up against wrote.
   */
  const unlessApplied = <H extends (args: never) => Promise<unknown>>(read: H): H =>
    (async (args: {
      readonly tx: TenantTransaction;
      readonly context: MemberContext;
      readonly input: {
        readonly params: { readonly formId: string } | { readonly responseId: string };
      };
    }) => {
      const { tx, context, input } = args;
      if (await switchedOn(tx, 'people')) {
        const { forms } = await appliedJobs(tx, await personIdForUser(tx, context.session.userId));
        if (forms.size > 0) {
          const { params } = input;
          const formId =
            'formId' in params
              ? params.formId
              : (await formsResponseStore(tx).find(params.responseId, false))?.formId;
          if (formId !== undefined && forms.has(formId)) {
            throw platform.refuse(409, peopleRefusals.appliedHere);
          }
        }
      }
      return read(args as never);
    }) as unknown as H;

  const responseRoutes: Route[] = [
    route(consoleResponseRoutes.listResponses, unlessApplied(responses.listResponses)),
    route(consoleResponseRoutes.getResponseTotals, unlessApplied(responses.getResponseTotals)),
    route(consoleResponseRoutes.getAnswerSummary, unlessApplied(responses.getAnswerSummary)),
    route(consoleResponseRoutes.getResponseTrend, unlessApplied(responses.getResponseTrend)),
    route(consoleResponseRoutes.compareAnswers, unlessApplied(responses.compareAnswers)),
    route(consoleResponseRoutes.getFormWatch, responses.getFormWatch),
    route(consoleResponseRoutes.setFormWatch, responses.setFormWatch, watchChange),
    route(
      consoleResponseRoutes.exportResponses,
      alsoNeeds('forms.responses.read', unlessApplied(responses.exportResponses)),
    ),
    route(consoleResponseRoutes.getResponse, unlessApplied(responses.getResponse)),
    route(consoleResponseRoutes.markResponseSpam, unlessApplied(responses.markResponseSpam)),
    route(consoleResponseRoutes.unmarkResponseSpam, unlessApplied(responses.unmarkResponseSpam)),
    route(
      consoleResponseRoutes.followUpResponse,
      unlessApplied(responses.followUpResponse),
      responseChange,
    ),
    route(
      consoleResponseRoutes.setResponsePlace,
      unlessApplied(responses.setResponsePlace),
      responseChange,
    ),
    route(consoleResponseRoutes.listResponseNotes, unlessApplied(responses.listResponseNotes)),
    route(consoleResponseRoutes.addResponseNote, unlessApplied(responses.addResponseNote), {
      replay: ({ tx, context, input, id }) =>
        responses.replayNote({ tx, context, input, id: platform.created(id) }),
    }),
    route(consoleResponseRoutes.getFollowUpsWaiting, responses.getFollowUpsWaiting),
    route(portalFormRoutes.getPortalForm, responses.getPortalForm),
    route(portalFormRoutes.getMyFormDraft, responses.getMyFormDraft),
    route(portalFormRoutes.saveMyFormDraft, responses.saveMyFormDraft),
    route(portalFormRoutes.submitMyResponse, responses.submitMyResponse, {
      replay: ({ tx, context, input, id }) =>
        responses.replaySubmission({ tx, context, input, id: platform.created(id) }),
    }),
    route(portalFormRoutes.listMyResponses, responses.listMyResponses),
    route(portalFormRoutes.getMyResponse, responses.getMyResponse),
    route(portalFormRoutes.giveUpMyPlace, responses.giveUpMyPlace),
  ];
  if (keys !== undefined) {
    const anonymous = formsPublicHandlers(formsPublicDependencies(database, platform, keys, log));
    responseRoutes.push(
      route(consoleResponseRoutes.findResponseByReference, responses.findResponseByReference),
      route(publicFormRoutes.getPublicForm, anonymous.getPublicForm),
      route(publicFormRoutes.getProofChallenge, anonymous.getProofChallenge),
      route(publicFormRoutes.submitPublicResponse, anonymous.submitPublicResponse),
    );
  }

  return {
    resolvers: formsResolvers({ store: formsResponseStore }),
    erasure: [formsErasure],
    subjectData: [formsSubjectData],
    repoints: [formsRepoint],
    warehouse: [formsWarehouse],
    jobs: formsEmailJobs(mail),
    routes: [
      route(listForms, staff.listForms),
      route(createForm, staff.createForm, { replay: readForm }),
      route(getForm, staff.getForm),
      route(
        getFormHistory,
        recordHistory('forms.form', 'formId', {
          parts: [{ table: 'forms.form_version', column: 'form_id' }],
        }),
      ),
      route(updateFormSettings, staff.updateFormSettings, formChange),
      route(copyForm, staff.copyForm, { replay: readForm }),
      route(closeForm, staff.closeForm),
      route(archiveForm, staff.archiveForm),
      route(restoreForm, staff.restoreForm),
      route(listFormRetention, staff.listFormRetention),
      route(getFormRetention, staff.getFormRetention),
      route(updateFormRetention, staff.updateFormRetention, formChange),
      route(getFormDraft, staff.getFormDraft),
      route(saveFormDraft, staff.saveFormDraft, {
        bodyLimit: DRAFT_BODY_LIMIT_BYTES,
        ...formDraftChange,
      }),
      route(previewFormDraft, staff.previewFormDraft),
      route(listFormVersions, staff.listFormVersions),
      route(getFormVersion, staff.getFormVersion),
      route(publishForm, staff.publishForm, {
        replay: ({ tx, context, input, id }) =>
          staff.getFormVersion({
            tx,
            context,
            input: {
              params: { formId: input.params.formId, formVersionId: platform.created(id) },
            },
          }),
      }),
      route(getFieldLibrary, async ({ tx, context }) => ({
        fields: await readTenantFields(tx, context.session.tenant),
      })),
      route(getFormSharing, staff.getFormSharing),
      route(listFeedbackTemplates, staff.listFeedbackTemplates),
      route(getFeedbackTemplate, staff.getFeedbackTemplate),
      route(createFormFromTemplate, staff.createFormFromTemplate, { replay: readForm }),
      ...responseRoutes,
    ],
  };
};
