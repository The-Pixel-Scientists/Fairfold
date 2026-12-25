// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Recruitment composition (ADR 0016, ADR 0077): its routes, the worker's
// jobs, and its erasure, merge, subject access and warehouse contributions.
// Every signed-in handler runs in the request's transaction, so row-level
// security keeps each answer in the caller's organisation, and the platform
// has checked the module switch, the permission and the step-up window
// before it runs. The public list of jobs sets no tenant: it reads through
// people.public_vacancies() alone (migration 0427), and an organisation with
// no open job reads the same as one that does not exist. A referee's page
// sets the tenant their link's key names, and finds nothing there without it.
//
// Names come through the party module's server and members' names from their
// own person records. The forms a job may ask for are read as a mailing's
// are (forms-invitations.ts): published, open and answered signed in.
//
// The worker deletes what is held about a candidate once the organisation's
// time is up, and sends the email that tells a candidate there is news. It
// never chooses, moves or turns down anyone.

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import type { Kysely } from '@pixel-scientists/db';
import { idSchema } from '@pixel-scientists/domain';
import {
  ensurePersonForUser,
  peopleByIds,
  peopleMatching,
  personIdForUser,
} from '@pixel-scientists/party/server';
import type { PathCalendarEntry, Permission } from '@pixel-scientists/domain/platform';
import {
  myInterviewEntry,
  peopleRoutes as routes,
  portalPeopleRoutes as portal,
  publicJobListSchema,
  publicJobRoutes,
  publicReferenceRoutes as referee,
  referenceRoutes,
  type Named,
  type PublicJobList,
} from '@pixel-scientists/people/contracts';
import {
  clearDueCandidates,
  panelCalendar,
  peopleErasure,
  peopleHandlers,
  peopleRepoint,
  peopleSubjectData,
  peopleSubjectRules,
  peopleWarehouse,
  refereeHandlers,
  sendCandidateNotice,
  type PeopleDependencies,
} from '@pixel-scientists/people/server';
import { privacyHold } from '@pixel-scientists/privacy/server';
import { z } from 'zod';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { membersWith } from '../platform/members.ts';
import { memberNames } from '../platform/members/names.ts';
import { ApiError } from '../problems.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { jobActor } from '../worker/job-actor.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { makeCredential, readCredential } from './connect-secrets.ts';
import {
  formInvitations,
  formQuestions,
  formResponse,
  latestResponse,
} from './forms-invitations.ts';
import { settingsChange } from './last-changes.ts';
import { personEmails } from './person-email.ts';
import { switchedOn } from './switched-on.ts';
import type { Mail, ModuleFactory } from './types.ts';

/** Migration 0426's queues: the daily scan holds a slot, the send one notice row's id. */
export const candidateClearQueue = defineQueue(
  'people.clear_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const candidateNoticeQueue = defineQueue(
  'people.notice_send',
  'tenant',
  z.strictObject({ noticeId: idSchema }),
);

/** The members with a permission, by name. One with no name yet cannot be told apart, so is left out. */
const membersNamed =
  (permission: Permission) =>
  async (tx: TenantTransaction): Promise<readonly Named[]> => {
    const names = await memberNames(tx, await membersWith(tx, permission));
    return [...names]
      .flatMap(([id, name]) => (name === null ? [] : [{ id, name }]))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  };

interface PublicJobRow {
  vacancy_id: string;
  title: string;
  reference: string;
  summary: string;
  description: string;
  place: string;
  hours: string;
  contract: string;
  salary_from_minor: string | null;
  salary_to_minor: string | null;
  currency: string | null;
  salary_per: string;
  salary_note: string;
  posts: number;
  closes_at: Date | null;
  essential: string[];
  desirable: string[];
  documents: string[];
  intro: string;
  time_zone: string;
}

const minor = (value: string | null): number | null => (value === null ? null : Number(value));

/** An organisation's open jobs, or null for every case that reads as not found. */
async function publicJobs(pool: Kysely<unknown>, slug: string): Promise<PublicJobList | null> {
  const rows = await pool
    .selectFrom((eb) =>
      eb.fn<PublicJobRow>('people.public_vacancies', [eb.val(slug)]).as('open_job'),
    )
    .select([
      'vacancy_id',
      'title',
      'reference',
      'summary',
      'description',
      'place',
      'hours',
      'contract',
      'salary_from_minor',
      'salary_to_minor',
      'currency',
      'salary_per',
      'salary_note',
      'posts',
      'closes_at',
      'essential',
      'desirable',
      'documents',
      'intro',
      'time_zone',
    ])
    .execute();
  const [first] = rows;
  if (first === undefined) return null;
  const parsed = publicJobListSchema.safeParse({
    intro: first.intro,
    timeZone: first.time_zone,
    jobs: rows.map((row) => ({
      id: row.vacancy_id,
      title: row.title,
      reference: row.reference,
      summary: row.summary,
      description: row.description,
      place: row.place,
      hours: row.hours,
      contract: row.contract,
      salaryFromMinor: minor(row.salary_from_minor),
      salaryToMinor: minor(row.salary_to_minor),
      currency: row.currency,
      salaryPer: row.salary_per,
      salaryNote: row.salary_note,
      posts: row.posts,
      closesAt: row.closes_at?.toISOString() ?? null,
      essential: row.essential,
      desirable: row.desirable,
      documents: row.documents,
    })),
  });
  // The row's own words stay out of the log: a schema message can quote a value.
  if (!parsed.success) throw new Error('A public job did not pass its schema.');
  return parsed.data;
}

type TenantRow = { 'app.tenant': { id: string; slug: string; name: string } };

/** A referee's link and its email (ADR 0095). The key goes in the part of an address no server is sent. */
const referees = (mail: Mail): PeopleDependencies['referees'] => ({
  async newLink(tx) {
    const { id, slug, name } = await tx
      .$extendTables<TenantRow>()
      .selectFrom('app.tenant')
      .select(['id', 'slug', 'name'])
      .executeTakeFirstOrThrow();
    const { value, hash } = makeCredential('reference', id);
    return {
      hash,
      address: `${mail.portalOrigin}/${encodeURIComponent(slug)}/reference#token=${value}`,
      organisation: name,
    };
  },
  async send(to, email, requestId) {
    const sent = await mail.sender.send({ to, ...email, requestId });
    if (!sent.sent) {
      throw new ApiError(503, 'The email could not be sent. Try again in a few minutes.', {
        reason: sent.code,
      });
    }
  },
});

/** The module composed with `now` as the server clock, so a test can fix it. */
export const peopleCompositionAt =
  (now: () => Date): ModuleFactory =>
  ({ platform, database, jobs, mail }) => {
    const handlers = peopleHandlers({
      notFound: platform.notFound,
      refuse: platform.refuse,
      people: peopleByIds,
      peopleMatching,
      personFor: personIdForUser,
      ensurePerson: ensurePersonForUser,
      memberNames,
      leads: membersNamed('people.candidates.manage'),
      scorers: membersNamed('people.panel.score'),
      forms: {
        ...formInvitations,
        latestResponse,
        questions: formQuestions,
        response: formResponse,
      },
      queueNotice: async (tx, noticeId, by) => {
        await sendJob(
          tx,
          candidateNoticeQueue,
          { noticeId },
          { sender: jobs, requestId: by.requestId, causingUserId: by.membershipId },
          { singletonOn: ['noticeId'] },
        );
      },
      recordConfig: async (tx, authorId, entityType, entityId, changes) => {
        await platform.recordConfig(tx, authorId, entityType, entityId, changes);
      },
      referees: referees(mail),
      now,
    });
    const { created } = platform;

    /**
     * Runs a referee's request in the tenant their key names, with nobody
     * signed in. The tenant is a claim: the key's hash has to be found there.
     */
    const asReferee = async <T>(
      key: string,
      requestId: string,
      work: (
        page: ReturnType<typeof refereeHandlers>,
        tx: TenantTransaction,
        keyHash: Buffer,
      ) => Promise<T>,
    ): Promise<T> => {
      const credential = readCredential('reference', key);
      if (credential === null) throw platform.notFound();
      return database.inTenant(trustedTenantId(credential.tenantId), async (tx) => {
        if (!(await switchedOn(tx, 'people'))) throw platform.notFound();
        const page = refereeHandlers({
          notFound: platform.notFound,
          refuse: platform.refuse,
          people: peopleByIds,
          record: (trx, event) => recordAudit(trx, { kind: 'system', requestId }, event),
        });
        return work(page, tx, credential.hash);
      });
    };
    const candidateHistory = recordHistory('people.candidate', 'candidateId', {
      parts: [
        'document',
        'sheet',
        'slot',
        'offer',
        'offer_check',
        'named_referee',
        'reference',
      ].map((table) => ({
        table: `people.${table}`,
        column: 'candidate_id',
      })),
    });

    const clearJob: ModuleJob = {
      queue: candidateClearQueue,
      // It runs whether or not the tool is on: switching it off does not stop the clock.
      handler: async (trx, job) => {
        if (!candidateClearQueue.data.safeParse(job.data).success) {
          throw new JobError('invalid_payload');
        }
        await clearDueCandidates(
          trx,
          (tx, entityId) =>
            recordAudit(tx, jobActor(job), { action: 'people.candidate.cleared', entityId }),
          privacyHold,
        );
      },
    };
    const sendNotice = sendCandidateNotice(personEmails(mail, 'job-applications'));
    const noticeJob: ModuleJob = {
      queue: candidateNoticeQueue,
      handler: async (trx, job) => {
        const payload = candidateNoticeQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        const outcome = await sendNotice(trx, {
          noticeId: payload.data.noticeId,
          requestId: job.context.requestId,
        });
        if (outcome === 'missing') throw new JobError('not_found');
        if (outcome === 'retry') throw new JobError('internal');
      },
    };

    return {
      calendars: [
        {
          like: portal.listMyApplications,
          entries: async ({ tx, context }) => {
            const { applications } = await handlers.listMyApplications({
              tx,
              context,
              input: undefined,
            });
            const entries: PathCalendarEntry[] = [];
            for (const { id, ended, job } of applications) {
              if (ended) continue;
              const input = { params: { candidateId: id } };
              const { interview } = await handlers.getMyApplication({ tx, context, input });
              if (interview !== null && new Date(interview.endsAt) > now()) {
                entries.push(myInterviewEntry(job, interview, `/job-applications/${id}`));
              }
            }
            return entries;
          },
        },
        {
          like: routes.listMyScoring,
          entries: ({ tx, context }) => panelCalendar(tx, context.membership.id),
        },
      ],
      routes: [
        route(publicJobRoutes.listPublicJobs, async ({ input }) => {
          const list = await publicJobs(database.pool, input.params.slug);
          if (list === null) throw platform.notFound();
          return list;
        }),

        route(routes.getRecruitmentOverview, handlers.getRecruitmentOverview),
        route(routes.getRecruitmentFigures, handlers.getRecruitmentFigures),
        route(routes.getRecruitmentSettings, handlers.getRecruitmentSettings),
        route(routes.setUpRecruitment, handlers.setUpRecruitment),
        route(
          routes.saveRecruitmentSettings,
          handlers.saveRecruitmentSettings,
          settingsChange('people.setting'),
        ),

        route(routes.listVacancies, handlers.listVacancies),
        route(routes.getVacancyChoices, handlers.getVacancyChoices),
        route(routes.createVacancy, handlers.createVacancy, {
          replay: ({ tx, context, id }) =>
            handlers.getVacancy({ tx, context, input: { params: { vacancyId: created(id) } } }),
        }),
        route(routes.getVacancy, handlers.getVacancy),
        route(
          routes.updateVacancy,
          handlers.updateVacancy,
          changeOf('people.vacancy', 'vacancyId'),
        ),
        route(routes.copyVacancy, handlers.copyVacancy, {
          replay: ({ tx, context, id }) =>
            handlers.getVacancy({ tx, context, input: { params: { vacancyId: created(id) } } }),
        }),
        route(routes.saveVacancySelection, handlers.saveVacancySelection),
        route(routes.saveVacancyQuestions, handlers.saveVacancyQuestions),
        route(routes.askVacancyApproval, handlers.askVacancyApproval),
        route(routes.takeBackVacancyApproval, handlers.takeBackVacancyApproval),
        route(routes.decideVacancy, handlers.decideVacancy),
        route(routes.setVacancyStatus, handlers.setVacancyStatus),
        route(routes.finishVacancySift, handlers.finishVacancySift),
        route(routes.removeVacancy, handlers.removeVacancy),
        route(routes.getVacancyHistory, recordHistory('people.vacancy', 'vacancyId')),
        route(routes.getScoreBoard, handlers.getScoreBoard),

        route(routes.listCandidates, handlers.listCandidates),
        route(routes.addCandidate, handlers.addCandidate, {
          replay: ({ tx, context, id }) =>
            handlers.getCandidate({ tx, context, input: { params: { candidateId: created(id) } } }),
        }),
        route(routes.moveCandidates, handlers.moveCandidates),
        route(routes.getCandidate, handlers.getCandidate),
        route(
          routes.updateCandidate,
          handlers.updateCandidate,
          changeOf('people.candidate', 'candidateId'),
        ),
        route(routes.getCandidateHistory, async (args) => {
          // An event on a hidden candidate's application would say when they applied, and from where.
          await handlers.requireNamed(args.tx, args.context, args.input.params.candidateId);
          return candidateHistory(args);
        }),
        route(routes.downloadCandidateFile, handlers.downloadCandidateFile),
        route(routes.makeOffer, handlers.makeOffer, {
          replay: ({ tx, context, input }) =>
            handlers.getCandidate({ tx, context, input: { params: input.params } }),
        }),
        route(routes.settleOffer, handlers.settleOffer),
        route(routes.recordOfferCheck, handlers.recordOfferCheck),
        route(routes.returnSheet, handlers.returnSheet),
        route(referenceRoutes.listReferences, handlers.listReferences),
        route(referenceRoutes.askForReference, handlers.askForReference, {
          replay: ({ tx, context, input }) =>
            handlers.listReferences({ tx, context, input: { params: input.params } }),
        }),
        route(referenceRoutes.askForReferenceAgain, handlers.askForReferenceAgain),
        route(referenceRoutes.removeReference, handlers.removeReference),
        route(referee.readRefereePage, ({ context, input: { body } }) =>
          asReferee(body.key, context.requestId, (page, tx, keyHash) => page.readPage(tx, keyHash)),
        ),
        route(referee.giveReference, ({ context, input: { body } }) =>
          asReferee(body.key, context.requestId, async (page, tx, keyHash) => {
            await page.give(tx, keyHash, body.answers);
            return { given: true as const };
          }),
        ),
        route(referee.declineReference, ({ context, input: { body } }) =>
          asReferee(body.key, context.requestId, async (page, tx, keyHash) => {
            await page.decline(tx, keyHash);
            return { declined: true as const };
          }),
        ),
        route(routes.readPersonRecruitment, handlers.readPersonRecruitment),

        route(routes.listInterviews, handlers.listInterviews),
        route(routes.addInterviews, handlers.addInterviews, {
          replay: ({ tx, context, input }) =>
            handlers.listInterviews({
              tx,
              context,
              input: { query: { vacancy: input.params.vacancyId } },
            }),
        }),
        route(routes.changeInterview, handlers.changeInterview),
        route(routes.removeInterview, handlers.removeInterview),
        route(routes.bookInterview, handlers.bookInterview),
        route(routes.recordInterview, handlers.recordInterview),

        route(routes.listMyScoring, handlers.listMyScoring),
        route(routes.getScoring, handlers.getScoring),
        route(routes.saveScoring, handlers.saveScoring),
        route(routes.downloadScoringFile, handlers.downloadScoringFile),

        route(portal.getJobApplyState, handlers.getJobApplyState),
        route(portal.applyForJob, handlers.applyForJob),
        route(portal.listMyApplications, handlers.listMyApplications),
        route(portal.getMyApplication, handlers.getMyApplication),
        route(portal.withdrawMyApplication, handlers.withdrawMyApplication),
        route(portal.addMyDocument, handlers.addMyDocument, {
          replay: async ({ tx, context, input, id }) =>
            (await handlers.getMyApplication({ tx, context, input })).documents.find(
              (document) => document.id === id,
            ) ?? platform.missing(),
        }),
        route(portal.getMyDocument, handlers.getMyDocument),
        route(portal.removeMyDocument, handlers.removeMyDocument),
        route(portal.nameMyReferee, handlers.nameMyReferee),
        route(portal.removeMyReferee, handlers.removeMyReferee),
        route(portal.chooseMyInterview, handlers.chooseMyInterview),
        route(portal.answerMyOffer, handlers.answerMyOffer),
        route(portal.getEqualityQuestions, handlers.getEqualityQuestions),
        route(portal.getMyEqualityAnswers, handlers.getMyEqualityAnswers),
        route(portal.saveMyEqualityAnswers, handlers.saveMyEqualityAnswers),
        route(portal.withdrawMyEqualityAnswers, handlers.withdrawMyEqualityAnswers),
      ],
      jobs: [clearJob, noticeJob],
      erasure: [peopleErasure],
      warehouse: [peopleWarehouse],
      subjectData: [peopleSubjectData],
      repoints: [peopleRepoint],
      subjectRules: peopleSubjectRules,
      openToAll: [
        {
          module: 'people',
          open: async (slug) => (await publicJobs(database.pool, slug)) !== null,
        },
      ],
    };
  };

export const peopleComposition: ModuleFactory = peopleCompositionAt(() => new Date());
