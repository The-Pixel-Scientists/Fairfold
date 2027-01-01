// SPDX-License-Identifier: AGPL-3.0-or-later

import { connectAuditActions, connectRoutes } from '@pixel-scientists/connect/contracts';
import { readCalendar } from '@pixel-scientists/domain/calendar';
import type { RouteContract } from '@pixel-scientists/domain/api';
import { downloadJobFile } from '@pixel-scientists/domain/files';
import {
  exportAuditEvents,
  listAuditEvents,
  readAuditExport,
  searchAuditEvents,
} from '@pixel-scientists/domain/platform/audit-log';
import { importRoutes } from '@pixel-scientists/domain/platform';
import { retentionRoutes } from '@pixel-scientists/domain/platform/retention';
import { taskRoutes as platformTaskRoutes } from '@pixel-scientists/domain/tasks';
import { findParty, searchTerm } from '@pixel-scientists/domain/platform/search';
import {
  readContactGrants,
  readErasureRequest,
  readSubjectAccessDocument,
  readSubjectAccessRequest,
  readErasurePreview,
  requestErasure,
  requestSubjectAccess,
} from '@pixel-scientists/domain/platform/subject-access';
import {
  addEmbedOrigin,
  getConsentPurposes,
  getCustomFields,
  getLogo,
  getNavigation,
  getPublicEmbedOrigins,
  portalCssRoutes,
  publicPortalCssRoutes,
  getPublicTenant,
  getSettings,
  getTheme,
  getThemeCss,
  getWording,
  listEmbedOrigins,
  listModules,
  removeEmbedOrigin,
  removeLogo,
  removeThemeTokens,
  switchModule,
  updateConsentPurposes,
  updateCustomFields,
  updateNavigation,
  updateSettings,
  updateTheme,
  updateThemeTokens,
  updateWording,
  uploadLogo,
} from '@pixel-scientists/domain/platform/settings';
import {
  addTeamMember,
  archiveTeam,
  breakGlassRoutes,
  createTeam,
  listTeams,
  readTeam,
  removeTeamMember,
  renameTeam,
  restoreTeam,
  teamRoleRoutes,
  teamRoutes,
} from '@pixel-scientists/domain/platform/team';
import {
  getWarehouseSnapshot,
  warehouseFeedRoutes,
  warehousePersonalRoutes,
  warehouseSourceRoutes,
} from '@pixel-scientists/domain/warehouse';
import {
  currencyRoutes,
  daysOffRoutes,
  recordListDownload,
} from '@pixel-scientists/domain/platform';
import { questionBankRoutes } from '@pixel-scientists/domain/platform/questions';
import { ssoAdminRoutes } from '@pixel-scientists/domain/auth';
import { approvalRoutes, approvalSettingsRoutes } from '@pixel-scientists/domain/workflow';
import {
  adjustmentRoutes,
  applicationRoutes,
  assessmentRoutes,
  assistedRoutes,
  assignReviewersAutomatically,
  getScorePatterns,
  attachmentRoutes,
  attachmentUploads,
  decisionRoutes,
  exportJobRoutes,
  exportRoutes,
  formRoutes,
  getPublicRound,
  listPublicRoundChecks,
  listPublicRounds,
  messageRoutes,
  colleagueRoutes,
  fellowshipRoutes,
  termsRoutes,
  applicantReferenceRoutes,
  publicApplicantReferenceRoutes,
  publicVoteRoutes,
  voteRoutes,
  variationRequestRoutes,
  monitoringRoutes,
  financeRoutes,
  lifecycleRoutes,
  submissionFieldRoutes,
  flowRoutes,
  noteRoutes,
  ratingRoutes,
  riskRoutes,
  auditSampleRoutes,
  partnerRoutes,
  programmeAreaRoutes,
  programmeTermsRoutes,
  programmeCaseRoutes,
  roundEntryRoutes,
  documentRoutes,
  historicFileUploads,
  historyRoutes,
  grantsTaskRoutes,
  reportRoutes,
  awardRoutes,
  programmeFileRoutes,
  programmeRoutes,
  reminderRoutes,
  reviewRoutes,
  savedViewRoutes,
  spreadRoutes,
  revisionRoutes,
  submissionRoutes,
  templateRoutes,
  triageRoutes,
} from '@pixel-scientists/grants/contracts';
import {
  consoleResponseRoutes,
  formRoutes as formsFormRoutes,
  libraryRoutes as formsLibraryRoutes,
  portalFormRoutes,
  publicFormRoutes,
  sharingRoutes as formsSharingRoutes,
  templateRoutes as formsTemplateRoutes,
} from '@pixel-scientists/forms/contracts';
import { caseAuditActions, caseRoutes } from '@pixel-scientists/cases/contracts';
import { engageRoutes, publicPageRoutes } from '@pixel-scientists/engage/contracts';
import { engageSubjectRules } from '@pixel-scientists/engage/server';
import { dcaRoutes } from '@pixel-scientists/dca/contracts';
import { dcaSubjectRules } from '@pixel-scientists/dca/server';
import { fundraisingRoutes } from '@pixel-scientists/fundraising/contracts';
import { fundraisingSubjectRules } from '@pixel-scientists/fundraising/server';
import { fundsRoutes } from '@pixel-scientists/funds/contracts';
import { fundsSubjectRules } from '@pixel-scientists/funds/server';
import {
  portalVolunteerRoutes,
  publicVolunteerRoutes,
  volunteersRoutes,
} from '@pixel-scientists/volunteers/contracts';
import {
  membershipRoutes,
  portalMembershipRoutes,
  publicMembershipRoutes,
} from '@pixel-scientists/membership/contracts';
import { membershipSubjectRules } from '@pixel-scientists/membership/server';
import {
  peopleRoutes,
  portalPeopleRoutes,
  publicJobRoutes,
  publicReferenceRoutes as publicRefereeRoutes,
  referenceRoutes,
} from '@pixel-scientists/people/contracts';
import { peopleSubjectRules } from '@pixel-scientists/people/server';
import { volunteersSubjectRules } from '@pixel-scientists/volunteers/server';
import { financeRoutes as paymentsRoutes } from '@pixel-scientists/finance/contracts';
import { financeSubjectRules } from '@pixel-scientists/finance/server';
import { fieldAuditActions, fieldRoutes } from '@pixel-scientists/field/contracts';
import { governanceRoutes } from '@pixel-scientists/governance/contracts';
import { impactRoutes } from '@pixel-scientists/impact/contracts';
import {
  partyPreferenceRoutes,
  partyChangeRoutes,
  partyContactStopRoutes,
  partyRecordRoutes,
  partyRoutes,
} from '@pixel-scientists/party/contracts';
import { partyResolvers } from '@pixel-scientists/party/server';
import { passportSubjectRules } from '@pixel-scientists/passport/server';
import { atlasSubjectRules } from '@pixel-scientists/atlas/server';
import { finderSubjectRules } from '@pixel-scientists/finder/server';
import { privacySubjectRules } from '@pixel-scientists/privacy/server';
import { assureRoutes } from '@pixel-scientists/assure/contracts';
import { defineQueue } from '@pixel-scientists/db/jobs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { Secret } from './config.ts';
import { releaseEmailJob } from './decision-emails.ts';
import {
  collectModuleJobs,
  composeModules,
  composedFor,
  mergeCompositions,
  moduleCompositions,
  moduleDependencies,
} from './modules.ts';
import { connectComposition } from './modules/connect.ts';
import { membershipComposition } from './modules/membership.ts';
import { peopleComposition } from './modules/people.ts';
import { notesPlatform } from './platform/notes/index.ts';
import { volunteersComposition } from './modules/volunteers.ts';
import { formsComposition } from './modules/forms.ts';
import type { ModuleComposition, ModuleFactory } from './modules/types.ts';
import { workerModuleJobs } from './worker/module-jobs.ts';
import type { ModuleJob } from './worker/registry.ts';

const publicTenants = {
  tenant: () => Promise.resolve(undefined),
  logo: () => Promise.resolve(undefined),
  portalCss: () => Promise.resolve(undefined),
  rounds: () => Promise.resolve([]),
  roundChecks: () => Promise.resolve([]),
  embedOrigins: () => Promise.resolve([]),
};

/** The lookup by reference needs the forms keys, so a process without them has no such route. */
const formsResponseRoutes = Object.values(consoleResponseRoutes).filter(
  (contract) => contract !== consoleResponseRoutes.findResponseByReference,
);

const repointed = () => Promise.resolve({ ok: true as const, rows: [] });

describe('composeModules', () => {
  it('registers a handler for every Activities and Fundraising route contract, once', () => {
    const { routes } = composeModules({ publicTenants });
    const paths = (module: string) =>
      routes
        .filter(({ contract }) => contract.module === module)
        .map(({ contract }) => contract.path);
    expect(paths('dca')).toEqual(Object.values(dcaRoutes).map(({ path }) => path));
    expect(paths('fundraising')).toEqual(Object.values(fundraisingRoutes).map(({ path }) => path));
  });

  it('registers a handler for every platform, party, grants, impact and governance route contract, once', () => {
    const { routes } = composeModules({ publicTenants });
    // Two lists, each with its type given: one literal of them all is more types than tsc will join.
    const platform: readonly RouteContract[] = [
      listAuditEvents,
      searchAuditEvents,
      exportAuditEvents,
      readAuditExport,
      requestSubjectAccess,
      readSubjectAccessRequest,
      downloadJobFile,
      readSubjectAccessDocument,
      searchTerm,
      findParty,
      ...Object.values(approvalRoutes),
      ...Object.values(approvalSettingsRoutes),
      ...Object.values(teamRoutes),
      ...Object.values(teamRoleRoutes),
      ...Object.values(ssoAdminRoutes),
      listTeams,
      readTeam,
      createTeam,
      renameTeam,
      archiveTeam,
      restoreTeam,
      addTeamMember,
      removeTeamMember,
      ...Object.values(breakGlassRoutes),
      ...Object.values(platformTaskRoutes),
      ...Object.values(importRoutes),
      getSettings,
      updateSettings,
      getWording,
      updateWording,
      getNavigation,
      updateNavigation,
      getCustomFields,
      updateCustomFields,
      getConsentPurposes,
      updateConsentPurposes,
      getTheme,
      updateTheme,
      updateThemeTokens,
      removeThemeTokens,
      uploadLogo,
      removeLogo,
      listModules,
      switchModule,
      ...Object.values(portalCssRoutes),
      listEmbedOrigins,
      addEmbedOrigin,
      removeEmbedOrigin,
      ...Object.values(retentionRoutes),
      readErasurePreview,
      requestErasure,
      readErasureRequest,
      readContactGrants,
      getWarehouseSnapshot,
      ...Object.values(warehouseFeedRoutes),
      ...Object.values(warehouseSourceRoutes),
      ...Object.values(warehousePersonalRoutes),
      recordListDownload,
      ...Object.values(questionBankRoutes),
      ...Object.values(currencyRoutes),
      ...Object.values(daysOffRoutes),
      getPublicTenant,
      getThemeCss,
      getLogo,
      ...Object.values(publicPortalCssRoutes),
      listPublicRounds,
      getPublicRound,
      listPublicRoundChecks,
      getPublicEmbedOrigins,
      ...Object.values(partyRoutes),
      ...Object.values(partyRecordRoutes),
      ...Object.values(partyContactStopRoutes),
      ...Object.values(partyChangeRoutes),
    ];
    const grants: readonly RouteContract[] = [
      ...Object.values(programmeRoutes),
      ...Object.values(programmeFileRoutes),
      ...Object.values(formRoutes),
      ...Object.values(applicationRoutes),
      attachmentRoutes.uploadAttachment,
      ...Object.values(attachmentUploads),
      ...Object.values(attachmentRoutes).slice(1),
      ...Object.values(submissionRoutes),
      ...Object.values(revisionRoutes),
      ...Object.values(adjustmentRoutes),
      ...Object.values(assistedRoutes),
      ...Object.values(financeRoutes),
      ...Object.values(lifecycleRoutes),
      ...Object.values(submissionFieldRoutes),
      ...Object.values(flowRoutes),
      ...Object.values(noteRoutes),
      ...Object.values(riskRoutes),
      ...Object.values(ratingRoutes),
      ...Object.values(auditSampleRoutes),
      ...Object.values(partnerRoutes),
      ...Object.values(programmeAreaRoutes),
      ...Object.values(programmeTermsRoutes),
      ...Object.values(programmeCaseRoutes),
      ...Object.values(roundEntryRoutes),
      ...Object.values(documentRoutes).filter(
        (contract) => contract !== documentRoutes.storeHistoricUpload,
      ),
      ...Object.values(historicFileUploads),
      documentRoutes.storeHistoricUpload,
      ...Object.values(historyRoutes),
      ...Object.values(grantsTaskRoutes),
      ...Object.values(messageRoutes),
      ...Object.values(colleagueRoutes),
      ...Object.values(variationRequestRoutes),
      ...Object.values(fellowshipRoutes),
      ...Object.values(voteRoutes),
      ...Object.values(publicApplicantReferenceRoutes),
      ...Object.values(publicVoteRoutes),
      ...Object.values(reportRoutes),
      ...Object.values(awardRoutes),
      ...Object.values(termsRoutes),
      triageRoutes.setOwner,
      triageRoutes.setOwners,
      triageRoutes.changeLabels,
      triageRoutes.changeLabelsInBulk,
      triageRoutes.listLabels,
      triageRoutes.createLabel,
      triageRoutes.updateLabel,
      triageRoutes.archiveLabel,
      ...Object.values(savedViewRoutes),
      exportJobRoutes.requestCsvExport,
      exportJobRoutes.readCsvExport,
      exportJobRoutes.requestBoardPack,
      exportJobRoutes.readBoardPack,
      ...Object.values(templateRoutes),
      ...Object.values(monitoringRoutes),
      ...Object.values(assessmentRoutes),
      assignReviewersAutomatically,
      ...Object.values(spreadRoutes),
      getScorePatterns,
      ...Object.values(reviewRoutes),
      ...Object.values(decisionRoutes),
      ...Object.values(applicantReferenceRoutes),
      ...Object.values(exportRoutes),
      ...Object.values(reminderRoutes),
      ...Object.values(impactRoutes),
      ...Object.values(governanceRoutes),
      readCalendar,
      ...Object.values(assureRoutes),
      ...Object.values(formsFormRoutes),
      ...Object.values(formsLibraryRoutes),
      ...Object.values(formsSharingRoutes),
      ...Object.values(formsTemplateRoutes),
      ...formsResponseRoutes,
      ...Object.values(portalFormRoutes),
      ...Object.values(partyPreferenceRoutes),
      ...Object.values(paymentsRoutes),
      ...Object.values(engageRoutes),
      ...Object.values(publicPageRoutes),
      ...Object.values(fundsRoutes),
      ...Object.values(fieldRoutes),
      ...Object.values(caseRoutes),
    ];

    // The wave 1 modules' routes are checked beside each module's composition.
    expect(
      routes
        .map((route) => route.contract)
        .filter(
          (contract) =>
            contract.module !== 'crm' &&
            contract.module !== 'privacy' &&
            contract.module !== 'insight' &&
            contract.module !== 'connect' &&
            contract.module !== 'volunteers' &&
            contract.module !== 'passport' &&
            contract.module !== 'people' &&
            contract.module !== 'atlas' &&
            contract.module !== 'finder' &&
            contract.module !== 'dca' &&
            contract.module !== 'fundraising' &&
            contract.module !== 'membership',
        ),
    ).toEqual([...platform, ...grants]);
  });

  it('resolves every scope rule the module routes use, and none that is the platform’s', () => {
    const { resolvers } = composeModules({ publicTenants });
    const used = new Set(
      [
        ...Object.values(partyRoutes),
        ...Object.values(partyChangeRoutes),
        ...Object.values(programmeRoutes),
        ...Object.values(formRoutes),
        ...Object.values(applicationRoutes),
        ...Object.values(attachmentRoutes),
        ...Object.values(submissionRoutes),
        ...Object.values(revisionRoutes),
        ...Object.values(adjustmentRoutes),
        ...Object.values(assistedRoutes),
        ...Object.values(financeRoutes),
        ...Object.values(noteRoutes),
        ...Object.values(messageRoutes),
        ...Object.values(reportRoutes),
        ...Object.values(assessmentRoutes),
        assignReviewersAutomatically,
        ...Object.values(spreadRoutes),
        getScorePatterns,
        ...Object.values(reviewRoutes),
        ...Object.values(exportRoutes),
        ...Object.values(decisionRoutes),
        ...Object.values(reminderRoutes),
        ...Object.values(portalFormRoutes),
        ...Object.values(caseRoutes),
        ...Object.values(governanceRoutes),
      ].map((contract) => contract.scope),
    );

    // The reach rules come together, and no route lists a caseload on its own yet.
    expect(Object.keys(resolvers).sort()).toEqual(
      ['caseload', ...[...used].filter((rule) => rule !== 'tenant')].sort(),
    );
  });
});

describe('collectModuleJobs', () => {
  const job = (name: string): ModuleJob => ({
    queue: defineQueue(name, 'tenant', z.strictObject({})),
    handler: () => Promise.resolve(),
  });

  it('attaches each registered module job once, whether or not any tenant has the module on', () => {
    const first = job('fake_module.first');
    const second = job('fake_module.second');

    expect(collectModuleJobs([{ jobs: [first] }, {}, { jobs: [second] }])).toEqual([first, second]);
  });

  it('takes the grants release email job for the worker', () => {
    const jobs = collectModuleJobs([
      {
        jobs: [
          releaseEmailJob({
            sender: { send: () => Promise.resolve({ sent: true }) },
            portalOrigin: 'https://portal.example.org',
            notes: notesPlatform,
          }),
        ],
      },
    ]);

    expect(jobs.map(({ queue }) => [queue.name, queue.kind])).toEqual([
      ['grants.release_email', 'tenant'],
    ]);
  });

  it('stops start-up on a queue name defined twice', () => {
    const same = job('fake_module.same');

    expect(() => collectModuleJobs([{ jobs: [same] }, { jobs: [same] }])).toThrow(
      'fake_module.same is defined twice',
    );
  });
});

describe('the module compositions', () => {
  const mail = {
    sender: { send: () => Promise.resolve({ sent: true as const }) },
    portalOrigin: 'https://portal.example.org',
  };
  const job = (name: string): ModuleJob => ({
    queue: defineQueue(name, 'tenant', z.strictObject({})),
    handler: () => Promise.resolve(),
  });
  const adding =
    (composition: ModuleComposition): ModuleFactory =>
    () =>
      composition;
  const firstRoute = composeModules({ publicTenants }).routes[0];
  if (firstRoute === undefined) throw new Error('The platform has no routes.');

  it('has one composition per wave 1 module, one for the Governance emails, and one each for Payments, Communications, Integrations, Fund Accounting, Volunteers, the Field App, Organisation Profile, Recruitment, Case Management, Funding Map, Bid Manager, Activities, Fundraising and Membership', () => {
    const compositions = moduleCompositions.map((factory) => factory(moduleDependencies({})));

    expect(compositions).toHaveLength(21);
  });

  it('gives the connect composition every route in its contracts, once', () => {
    const composition = connectComposition(moduleDependencies({}));

    expect(composition.routes?.map(({ contract }) => contract)).toEqual(
      Object.values(connectRoutes),
    );
    expect(Object.keys(composition.subjectRules ?? {})).toEqual([...connectAuditActions]);
  });

  it('gives the volunteers composition every route in its contracts, once', () => {
    const composition = volunteersComposition(moduleDependencies({}));
    const contracts = (composition.routes ?? []).map(({ contract }) => contract);
    const expected = [
      ...Object.values(publicVolunteerRoutes),
      ...Object.values(volunteersRoutes),
      ...Object.values(portalVolunteerRoutes),
    ];

    expect(contracts).toHaveLength(expected.length);
    expect(new Set(contracts)).toEqual(new Set(expected));
    expect(composition.subjectRules).toBe(volunteersSubjectRules);
  });

  it('gives the people composition every route in its contracts, once', () => {
    const composition = peopleComposition(moduleDependencies({}));
    const contracts = (composition.routes ?? []).map(({ contract }) => contract);
    const expected = [
      ...Object.values(publicJobRoutes),
      ...Object.values(publicRefereeRoutes),
      ...Object.values(peopleRoutes),
      ...Object.values(referenceRoutes),
      ...Object.values(portalPeopleRoutes),
    ];

    expect(contracts).toHaveLength(expected.length);
    expect(new Set(contracts)).toEqual(new Set(expected));
    expect(composition.subjectRules).toBe(peopleSubjectRules);
  });

  it('gives the membership composition every route in its contracts, once', () => {
    const composition = membershipComposition(moduleDependencies({}));
    const contracts = (composition.routes ?? []).map(({ contract }) => contract);
    const expected = [
      ...Object.values(publicMembershipRoutes),
      ...Object.values(membershipRoutes),
      ...Object.values(portalMembershipRoutes),
    ];

    expect(contracts).toHaveLength(expected.length);
    expect(new Set(contracts)).toEqual(new Set(expected));
    expect(composition.subjectRules).toBe(membershipSubjectRules);
  });

  it('gives the forms composition its routes, scope rules and erasure, and the anonymous routes only with the two keys', () => {
    const staff = formsComposition(moduleDependencies({}));
    const contracts = (composition: ModuleComposition) =>
      composition.routes?.map(({ contract }) => contract);

    expect(Object.keys(staff.resolvers ?? {}).sort()).toEqual(['open_form', 'own_response']);
    expect(staff.erasure?.map(({ module }) => module)).toEqual(['forms']);
    expect(staff.subjectData?.map(({ module }) => module)).toEqual(['forms']);
    expect(staff.repoints?.map(({ module }) => module)).toEqual(['forms']);
    expect(contracts(staff)).toEqual(
      expect.arrayContaining([
        ...Object.values(formsFormRoutes),
        ...formsResponseRoutes,
        ...Object.values(portalFormRoutes),
      ]),
    );
    expect(contracts(staff)).not.toContain(consoleResponseRoutes.findResponseByReference);
    for (const contract of Object.values(publicFormRoutes)) {
      expect(contracts(staff)).not.toContain(contract);
    }

    const keyed = formsComposition(
      moduleDependencies({
        settings: {
          crm: undefined,
          marketing: undefined,
          assure: { registryKeys: {}, sanctionsListUrl: undefined },
          forms: {
            proofKey: new Secret('a'.repeat(32)),
            hashKey: new Secret('b'.repeat(32)),
            difficulty: 8,
            noProof: true,
          },
        },
      }),
    );
    expect(contracts(keyed)).toEqual(
      expect.arrayContaining([
        consoleResponseRoutes.findResponseByReference,
        ...Object.values(publicFormRoutes),
      ]),
    );
  });

  it('takes the erasure contributions and worker queues of the modules wired so far', () => {
    expect(composedFor({}).erasure.map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'platform',
      'governance',
      'crm',
      'assure',
      'forms',
      'privacy',
      'finance',
      'engage',
      'connect',
      'funds',
      'volunteers',
      'field',
      'passport',
      'people',
      'membership',
      'cases',
      'finder',
      'dca',
      'fundraising',
    ]);
    expect(workerModuleJobs(mail).map(({ queue }) => queue.name)).toEqual([
      'grants.release_email',
      'grants.message_notification',
      'grants.reminder_scan',
      'grants.reminder_send',
      'grants.referee_reminder',
      'grants.vote_links',
      'grants.vote_link',
      'platform.erasure',
      'platform.subject_access_export',
      'platform.audit_log_export',
      'crm.mail_log',
      'grants.reply_mail',
      'platform.access_alert_scan',
      'platform.access_alert_send',
      'platform.view_csv_export',
      'platform.board_pack',
      'platform.warehouse_scan',
      'platform.warehouse_feed',
      'platform.warehouse_read',
      'crm.import_parse',
      'events.crm',
      'assure.registry_refresh',
      'assure.screening',
      'events.assure',
      'forms.notice_scan',
      'forms.notice_send',
      'forms.receipt_send',
      'forms.place_send',
      'privacy.request_reminder_scan',
      'privacy.request_reminder_send',
      'privacy.deadline_reminder_send',
      'insight.publication_prepare',
      'insight.report_schedule_scan',
      'insight.report_email_send',
      'finance.owed_email',
      'finance.accounts_scan',
      'finance.accounts_work',
      'engage.mailing_send',
      'engage.service_scan',
      'engage.service_work',
      'outbox.webhooks',
      'connect.webhook_send',
      'connect.sweep',
      'volunteers.reminder_scan',
      'volunteers.reminder_send',
      'volunteers.notice_send',
      'passport.document_reminder_scan',
      'passport.document_reminder_send',
      'passport.document_copy',
      'people.clear_scan',
      'people.notice_send',
      'membership.daily_scan',
      'membership.notice_send',
      'cases.erase_due',
      'cases.reminder_scan',
      'cases.reminder_send',
      'finder.reminder_scan',
      'finder.reminder_send',
      'fundraising.letter_email',
      'fundraising.payment_scan',
      'fundraising.payment_read',
      'governance.proposal_email',
      'governance.comment_email',
    ]);
  });

  it('takes the routes, jobs and contributions of every composition', () => {
    const extra = job('fake_module.extra');
    const merged = mergeCompositions([
      { jobs: [extra] },
      { erasure: [{ module: 'crm', erase: () => Promise.resolve({}) }] },
    ]);

    expect(merged.jobs).toContain(extra);
    expect(merged.erasure.map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'platform',
      'governance',
      'crm',
    ]);
  });

  it('stops start-up on a route two compositions both define, naming it', () => {
    const { method, path } = firstRoute.contract;

    expect(() => composeModules({ publicTenants }, [adding({ routes: [firstRoute] })])).toThrow(
      `The route ${method} ${path} is defined twice.`,
    );
  });

  it('stops start-up on a queue two compositions both define, naming it', () => {
    const same = job('fake_module.twice');

    expect(() => mergeCompositions([{ jobs: [same] }, { jobs: [same] }])).toThrow(
      'The queue fake_module.twice is defined twice.',
    );
  });

  it('stops start-up on a scope rule two compositions both define, naming it', () => {
    const rule = Object.keys(partyResolvers)[0] as keyof typeof partyResolvers;
    const resolver = () => Promise.resolve(true);

    expect(() => mergeCompositions([{ resolvers: { [rule]: resolver } }])).toThrow(
      `The scope rule ${rule} is defined twice.`,
    );
  });

  it('stops start-up on a module that contributes twice', () => {
    const erasure = { module: 'crm' as const, erase: () => Promise.resolve({}) };

    expect(() => mergeCompositions([{ erasure: [erasure] }, { erasure: [erasure] }])).toThrow(
      'The erasure contribution of crm is defined twice.',
    );
  });

  it('takes the subject data, re-points and audit rules of every composition, with the built-in ones first', () => {
    const rule = { none: 'Not about a party.' };
    const merged = mergeCompositions([
      { subjectRules: { 'crm.x.viewed': rule } },
      { subjectData: [{ module: 'crm', subjectData: () => Promise.resolve({}) }] },
      { repoints: [{ module: 'crm', repoint: repointed, restore: repointed }] },
    ]);

    expect(merged.subjectRules).toEqual({ 'crm.x.viewed': rule });
    expect(merged.subjectData.map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'platform',
      'governance',
      'crm',
    ]);
    expect(merged.repoints.map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'governance',
      'crm',
    ]);
  });

  it('stops start-up on an audit subject rule, subject data or re-point two compositions both define, naming it', () => {
    const rule = { none: 'Not about a party.' };
    const subjectData = { module: 'crm' as const, subjectData: () => Promise.resolve({}) };
    const repoint = { module: 'crm' as const, repoint: repointed, restore: repointed };

    expect(() =>
      mergeCompositions([
        { subjectRules: { 'crm.x.viewed': rule } },
        { subjectRules: { 'crm.x.viewed': rule } },
      ]),
    ).toThrow('The audit subject rule for crm.x.viewed is defined twice.');
    expect(() =>
      mergeCompositions([{ subjectData: [subjectData] }, { subjectData: [subjectData] }]),
    ).toThrow('The subject data contribution of crm is defined twice.');
    expect(() => mergeCompositions([{ repoints: [repoint] }, { repoints: [repoint] }])).toThrow(
      'The party re-point of crm is defined twice.',
    );
    expect(() =>
      mergeCompositions([{ subjectData: [{ ...subjectData, module: 'party' }] }]),
    ).toThrow('The subject data contribution of party is defined twice.');
  });

  it('composes the modules the export job reads for subject access, and every re-point the merge has', () => {
    const composed = composedFor({});

    expect(composed.subjectData.map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'platform',
      'governance',
      'crm',
      'assure',
      'forms',
      'privacy',
      'finance',
      'engage',
      'connect',
      'funds',
      'volunteers',
      'field',
      'passport',
      'people',
      'membership',
      'cases',
      'finder',
      'dca',
      'fundraising',
    ]);
    expect(composed.repoints.map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'governance',
      'crm',
      'assure',
      'forms',
      'privacy',
      'finance',
      'engage',
      'connect',
      'funds',
      'volunteers',
      'field',
      'passport',
      'people',
      'membership',
      'cases',
      'atlas',
      'finder',
      'dca',
      'fundraising',
    ]);
    expect(Object.keys(composed.subjectRules)).toEqual([
      ...Object.keys(privacySubjectRules),
      ...Object.keys(financeSubjectRules),
      ...Object.keys(engageSubjectRules),
      ...connectAuditActions,
      ...Object.keys(fundsSubjectRules),
      ...Object.keys(volunteersSubjectRules),
      ...fieldAuditActions,
      ...Object.keys(passportSubjectRules),
      ...Object.keys(peopleSubjectRules),
      ...Object.keys(membershipSubjectRules),
      ...caseAuditActions,
      ...Object.keys(atlasSubjectRules),
      ...Object.keys(finderSubjectRules),
      ...Object.keys(dcaSubjectRules),
      ...Object.keys(fundraisingSubjectRules),
    ]);
    expect(composeModules({ publicTenants }).subjectRules).toEqual(composed.subjectRules);
  });
});
