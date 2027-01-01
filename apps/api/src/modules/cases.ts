// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's composition (ADR 0016, ADR 0081): its routes, the reach
// of `cases.case` that the policy and every list share (ADR 0037), and what
// the platform calls for emergency access, erasure, merges and the
// warehouse. What it reads from Impact and Forms is read here, since a
// module never reads another's tables.
//
// Every handler runs in the request's transaction, so row-level security
// keeps each answer in the caller's tenant and to the cases they can open,
// whatever the queries here ask for.

import { lockLastChange, type Transaction } from '@pixel-scientists/db';
import type { DB as CasesTables } from '@pixel-scientists/db/generated/cases';
import type { DB as FormsTables } from '@pixel-scientists/db/generated/forms';
import type { DB as ImpactTables } from '@pixel-scientists/db/generated/impact';
import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { projectedAnswers } from '@pixel-scientists/domain/api';
import {
  fileRefusalMessages,
  fileTypes,
  MAX_FILE_BYTES,
  type FileView,
} from '@pixel-scientists/domain/files';
import {
  answersSchema,
  canSee,
  formDefinitionSchema,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import { LANGUAGE, moduleOn } from '@pixel-scientists/domain/platform';
import { caseRoutes } from '@pixel-scientists/cases/contracts';
import {
  caseHandlers,
  casesErasure,
  casesRepoint,
  casesSubjectData,
  casesSubjectRules,
  casesWarehouse,
  eraseCases,
  scanAppointments,
  sendReminder,
  type FormResponse,
} from '@pixel-scientists/cases/server';
import { organisationNames, peopleByIds } from '@pixel-scientists/party/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/record-history.ts';
import type { RestrictedRecord } from '../platform/break-glass/record.ts';
import { membersWith } from '../platform/members.ts';
import { memberNames } from '../platform/members/names.ts';
import { reachDescriptor, reachFilter } from '../policy/reach.ts';
import { route, type Route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { jobActor } from '../worker/job-actor.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { assessmentDraftChange, partOf, settingsChange } from './last-changes.ts';
import { TRANSIENT } from './person-email.ts';
import { switchedOn } from './switched-on.ts';
import type { Mail, ModuleFactory } from './types.ts';

/** What a goal, an appointment and the like are part of. */
const CASE = ['cases.case', 'caseId'] as const;

type Tables = Pick<FormsTables, 'forms.form' | 'forms.form_version' | 'forms.response'> &
  Pick<ImpactTables, 'impact.framework' | 'impact.outcome'> &
  Pick<CasesTables, 'cases.taken_response'> & {
    'app.tenant_module': { module: string; enabled: boolean };
    'app.team': { id: string; name: string; archived_at: Date | null };
    'app.team_member': { team_id: string; membership_id: string; removed_at: Date | null };
    'app.membership': { id: string; status: string };
    'app.break_glass': {
      membership_id: string;
      record_type: string;
      record_id: string;
      expires_at: Date;
    };
    'app.file': {
      id: string;
      name: string;
      content_type: string;
      size_bytes: string;
      created_at: Date;
      created_by: string | null;
      scan_state: string;
      linked_at: Date | null;
      erased_at: Date | null;
    };
  };

const db = (tx: Transaction<unknown>) => tx.$extendTables<Tables>();

/** Migration 0438's queue: the daily fan-out sends each tenant a slot. */
export const caseEraseDueQueue = defineQueue(
  'cases.erase_due',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

/** Migration 0494's queues: the daily scan holds a slot, the send one reminder row's id. */
export const caseReminderScanQueue = defineQueue(
  'cases.reminder_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const caseReminderQueue = defineQueue(
  'cases.reminder_send',
  'tenant',
  z.strictObject({ reminderId: idSchema }),
);

/** `cases.erase` clears this many in a call. */
const ERASED_A_CALL = 200;

/** How a case is reached: a restricted one only by the people and teams on it. */
export const caseReach = {
  ...reachDescriptor({
    record: 'cases.case',
    table: 'cases.case',
    access: { table: 'cases.case_access', recordColumn: 'case_id' },
    param: 'caseId',
    creates: [`${caseRoutes.createCase.method} ${caseRoutes.createCase.path}`],
  }),
  record: 'cases.case',
} as const;

const caseRecord: RestrictedRecord = {
  descriptor: caseReach,
  permission: 'cases.cases.read',
  page: '/cases',
  async open(tx, { recordId, grantId, requestId, reasonCode, sealedReason }) {
    const { opened } = await tx
      .selectNoFrom((eb) =>
        eb
          .fn<string | null>('cases.open_break_glass', [
            eb.cast(eb.val(recordId), 'uuid'),
            eb.cast(eb.val(grantId), 'uuid'),
            eb.cast(eb.val(requestId), 'uuid'),
            eb.val(reasonCode),
            eb.val(sealedReason),
          ])
          .as('opened'),
      )
      .executeTakeFirstOrThrow();
    return opened !== null;
  },
  async unreached(tx) {
    const able = await membersWith(tx, 'cases.cases.read');
    return tx
      .selectFrom((eb) =>
        eb
          .fn<{ case_id: string; reference: string }>('cases.unreached_cases', [eb.val(able)])
          .as('c'),
      )
      .select(['c.case_id as id', 'c.reference'])
      .orderBy('c.reference')
      .execute();
  },
  async handOn(tx, { recordId, membershipId, requestId }) {
    const able = await membersWith(tx, 'cases.cases.read');
    const { done } = await tx
      .selectNoFrom((eb) =>
        eb
          .fn<boolean>('cases.hand_on_case', [
            eb.cast(eb.val(recordId), 'uuid'),
            eb.cast(eb.val(membershipId), 'uuid'),
            eb.val(able),
            eb.cast(eb.val(requestId), 'uuid'),
          ])
          .as('done'),
      )
      .executeTakeFirstOrThrow();
    return done;
  },
};

async function toolOn(tx: Transaction<unknown>, module: 'forms' | 'impact'): Promise<boolean> {
  const stored = await db(tx)
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', module)
    .executeTakeFirst();
  return moduleOn(module, stored?.enabled);
}

/** Every framework with its outcomes, by name. One that cannot be chosen now is still named. */
async function frameworks(tx: Transaction<unknown>) {
  const on = await toolOn(tx, 'impact');
  const rows = await db(tx)
    .selectFrom('impact.framework')
    .select(['id', 'name', 'archived_at'])
    .orderBy((eb) => eb.fn('lower', ['name']))
    .orderBy('id')
    .execute();
  const outcomes = await db(tx)
    .selectFrom('impact.outcome')
    .select(['id', 'framework_id', 'name'])
    .orderBy('position')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    inUse: on && row.archived_at === null,
    outcomes: outcomes
      .filter(({ framework_id: of }) => of === row.id)
      .map(({ id, name }) => ({ id, name })),
  }));
}

async function teams(tx: Transaction<unknown>) {
  const rows = await db(tx)
    .selectFrom('app.team')
    .select(['id', 'name', 'archived_at'])
    .orderBy('name')
    .orderBy('id')
    .execute();
  const members = await db(tx)
    .selectFrom('app.team_member as t')
    .innerJoin('app.membership as m', 'm.id', 't.membership_id')
    .select(['t.team_id', 't.membership_id'])
    .where('t.removed_at', 'is', null)
    .where('m.status', '=', 'active')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    inUse: row.archived_at === null,
    members: members
      .filter(({ team_id: team }) => team === row.id)
      .map(({ membership_id: member }) => member),
  }));
}

const definitionOf = (stored: unknown): FormDefinition => {
  const parsed = formDefinitionSchema.safeParse(stored);
  // The errors are not passed on: they could repeat a stored value.
  if (!parsed.success) throw new Error('A stored form does not parse.');
  return parsed.data;
};

/** The published forms, each with the questions staff may read the answers to. */
async function forms(tx: Transaction<unknown>) {
  if (!(await toolOn(tx, 'forms'))) return [];
  const rows = await db(tx)
    .selectFrom('forms.form as f')
    .innerJoin('forms.form_version as v', 'v.form_id', 'f.id')
    .distinctOn('f.id')
    .select(['f.id', 'f.title', 'v.definition'])
    .where('f.archived_at', 'is', null)
    .where('v.status', '=', 'published')
    .orderBy('f.id')
    .orderBy('v.version', 'desc')
    .execute();
  return rows
    .map((row) => ({
      id: row.id,
      name: row.title,
      questions: definitionOf(row.definition).sections.flatMap(({ fields }) =>
        fields.flatMap((field) =>
          field.type !== 'content' && canSee(field, 'staff')
            ? [{ id: field.id, label: field.label }]
            : [],
        ),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, LANGUAGE));
}

/** Submitted, not marked as spam and not taken in: what a service's form has waiting. */
const waiting = (tx: Transaction<unknown>, formIds: readonly string[]) =>
  db(tx)
    .selectFrom('forms.response as r')
    .where('r.form_id', 'in', [...formIds])
    .where('r.status', '=', 'submitted')
    .where('r.spam_reason', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('cases.taken_response as t')
            .select('t.id')
            .whereRef('t.form_response_id', '=', 'r.id'),
        ),
      ),
    );

const responseColumns = [
  'r.id',
  'r.form_id',
  'r.submitted_at',
  'r.answers',
  'r.respondent_person_id',
  'v.definition',
] as const;

function toResponse(row: {
  id: string;
  form_id: string;
  submitted_at: Date | null;
  answers: unknown;
  definition: unknown;
}): FormResponse {
  const definition = definitionOf(row.definition);
  const answers = answersSchema.safeParse(row.answers);
  if (!answers.success || row.submitted_at === null) {
    throw new Error('A stored response does not parse.');
  }
  return {
    id: row.id,
    formId: row.form_id,
    submittedAt: row.submitted_at,
    definition,
    // What staff may see of it, as Forms itself shows it (rule 7).
    answers: projectedAnswers(definition, answers.data, 'staff'),
  };
}

async function countWaiting(tx: Transaction<unknown>, formIds: readonly string[]) {
  if (formIds.length === 0 || !(await toolOn(tx, 'forms'))) return 0;
  const { n } = await waiting(tx, formIds)
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .executeTakeFirstOrThrow();
  return Number(n);
}

/** Reading one here is the same sensitive read as opening it in Forms, and is recorded as that. */
async function waitingResponses(
  tx: Transaction<unknown>,
  context: MemberContext,
  formIds: readonly string[],
  limit: number,
) {
  if (formIds.length === 0 || !(await toolOn(tx, 'forms'))) return [];
  const rows = await waiting(tx, formIds)
    .innerJoin('forms.form_version as v', 'v.id', 'r.form_version_id')
    .select(responseColumns)
    .orderBy('r.submitted_at')
    .orderBy('r.id')
    .limit(limit)
    .execute();
  for (const row of rows) {
    await context.audit.read({
      action: 'forms.response.viewed',
      entityId: row.id,
      ...(row.respondent_person_id === null ? {} : { subjectPartyId: row.respondent_person_id }),
    });
  }
  return rows.map(toResponse);
}

async function response(tx: Transaction<unknown>, responseId: string) {
  if (!(await toolOn(tx, 'forms'))) return null;
  const row = await db(tx)
    .selectFrom('forms.response as r')
    .innerJoin('forms.form_version as v', 'v.id', 'r.form_version_id')
    .select(responseColumns)
    .where('r.id', '=', responseId)
    .where('r.status', '=', 'submitted')
    .where('r.spam_reason', 'is', null)
    .executeTakeFirst();
  return row === undefined ? null : toResponse(row);
}

const fileColumns = ['id', 'name', 'content_type', 'size_bytes', 'created_at'] as const;

function toFile(row: {
  id: string;
  name: string;
  content_type: string;
  size_bytes: string;
  created_at: Date;
}): FileView | null {
  const type = fileTypes.find((known) => known === row.content_type);
  return type === undefined
    ? null
    : {
        id: row.id,
        name: row.name,
        type,
        bytes: Number(row.size_bytes),
        uploadedAt: row.created_at.toISOString(),
      };
}

async function files(tx: Transaction<unknown>, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, FileView>();
  const rows = await db(tx)
    .selectFrom('app.file')
    .select(fileColumns)
    .where('id', 'in', [...new Set(ids)])
    .where('scan_state', '=', 'clean')
    .where('erased_at', 'is', null)
    .execute();
  return new Map(
    rows.flatMap((row) => {
      const file = toFile(row);
      return file === null ? [] : [[row.id, file] as const];
    }),
  );
}

export const casesComposition: ModuleFactory = ({ platform, mail }) => {
  const handlers = caseHandlers<MemberContext>({
    notFound: platform.notFound,
    refuse: platform.refuse,
    reach: (context, rule) => (eb) => reachFilter(eb, context, caseReach, rule),
    async grantEnds(tx, caseId, membershipId) {
      const grant = await db(tx)
        .selectFrom('app.break_glass')
        .select('expires_at')
        .where('membership_id', '=', membershipId)
        .where('record_type', '=', 'cases.case')
        .where('record_id', '=', caseId)
        .where((eb) => eb('expires_at', '>', eb.fn<Date>('now', [])))
        .orderBy('expires_at', 'desc')
        .limit(1)
        .executeTakeFirst();
      return grant?.expires_at ?? null;
    },
    memberNames,
    membersWith: platform.membersWith,
    teams,
    frameworks,
    forms,
    waitingResponses,
    countWaiting,
    response,
    async people(tx, ids) {
      const found = await peopleByIds(tx, ids);
      return new Map(
        [...found].flatMap(([id, { name, current }]) =>
          current ? [[id, name ?? ''] as const] : [],
        ),
      );
    },
    organisations: organisationNames,
    files,
    // Locked, so nothing else can use it before the case does.
    async fileReady(tx, fileId, membershipId) {
      const file = await db(tx)
        .selectFrom('app.file')
        .select('id')
        .where('id', '=', fileId)
        .where('created_by', '=', membershipId)
        .where('scan_state', '=', 'clean')
        .where('linked_at', 'is', null)
        .where('erased_at', 'is', null)
        .forUpdate()
        .executeTakeFirst();
      return file !== undefined;
    },
    async recordConfig(tx, authorId, entityType, entityId, changes) {
      await platform.recordConfig(tx, authorId, entityType, entityId, changes);
    },
  });
  const history = recordHistory('cases.case', 'caseId');

  const routes: Route[] = [
    route(caseRoutes.getCaseOverview, handlers.getCaseOverview),
    route(caseRoutes.listCases, handlers.listCases),
    route(caseRoutes.listCaseClients, handlers.listCaseClients),
    route(caseRoutes.lookUpCases, handlers.lookUpCases),
    route(caseRoutes.getCase, handlers.getCase),
    route(caseRoutes.listCaseNotes, handlers.listCaseNotes),
    route(caseRoutes.getCaseHistory, async (args) => {
      await args.context.audit.read({
        action: 'cases.case.history_viewed',
        entityId: args.input.params.caseId,
      });
      return history(args);
    }),
    route(caseRoutes.getCaseAssessment, handlers.getCaseAssessment),
    // The reading is recorded on the case, not on the file.
    route(caseRoutes.downloadCaseDocument, async (args) =>
      args.context.files.send(await handlers.openDocument(args), { audit: false }),
    ),
    route(caseRoutes.getCaseCopy, handlers.getCaseCopy),
    route(caseRoutes.createCase, handlers.createCase, {
      replay: ({ tx, context, id }) => handlers.readCase(tx, context, platform.created(id)),
    }),
    route(caseRoutes.updateCase, handlers.updateCase, changeOf('cases.case', 'caseId')),
    route(caseRoutes.updateCaseClient, handlers.updateCaseClient, {
      // The person's details are a row of their own, which their other cases share. The case is
      // locked first, as the save itself does, so that two saves never wait for each other.
      lastChange: async (tx, { caseId }) => {
        const row = await (tx as unknown as Transaction<CasesTables>)
          .selectFrom('cases.case')
          .select('client_id')
          .where('id', '=', caseId ?? '')
          .forNoKeyUpdate()
          .executeTakeFirst();
        return row === undefined ? null : lockLastChange(tx, 'cases.client', row.client_id);
      },
    }),
    route(caseRoutes.moveCase, handlers.moveCase),
    route(caseRoutes.closeCase, handlers.closeCase),
    route(caseRoutes.transferCase, handlers.transferCase),
    route(caseRoutes.addToCase, handlers.addToCase),
    route(caseRoutes.removeFromCase, handlers.removeFromCase),
    route(caseRoutes.restrictCase, handlers.restrictCase),
    route(caseRoutes.eraseCaseClient, handlers.eraseCaseClient),
    route(caseRoutes.decideCaseCopy, handlers.decideCaseCopy),
    route(caseRoutes.addCaseNote, handlers.addCaseNote, {
      replay: ({ tx, input, id }) =>
        handlers.readNote(tx, input.params.caseId, platform.created(id)),
    }),
    route(caseRoutes.addCaseGoal, handlers.addCaseGoal),
    route(
      caseRoutes.updateCaseGoal,
      handlers.updateCaseGoal,
      partOf(CASE, ['cases.goal', 'goalId']),
    ),
    route(caseRoutes.addCaseAction, handlers.addCaseAction),
    route(
      caseRoutes.updateCaseAction,
      handlers.updateCaseAction,
      partOf(CASE, ['cases.action', 'actionId']),
    ),
    route(caseRoutes.addCaseAppointment, handlers.addCaseAppointment),
    route(
      caseRoutes.updateCaseAppointment,
      handlers.updateCaseAppointment,
      partOf(CASE, ['cases.appointment', 'appointmentId']),
    ),
    route(caseRoutes.addCaseFlag, handlers.addCaseFlag),
    route(
      caseRoutes.updateCaseFlag,
      handlers.updateCaseFlag,
      partOf(CASE, ['cases.flag', 'flagId']),
    ),
    route(caseRoutes.endCaseFlag, handlers.endCaseFlag),
    route(caseRoutes.startCaseAssessment, handlers.startCaseAssessment, {
      replay: ({ tx, input, id }) =>
        handlers.readAssessment(tx, input.params.caseId, platform.created(id)),
    }),
    route(
      caseRoutes.saveCaseAssessment,
      handlers.saveCaseAssessment,
      partOf(CASE, ['cases.assessment', 'assessmentId']),
    ),
    route(
      caseRoutes.uploadCaseFile,
      async ({ tx, context, input }) => {
        await handlers.mayUpload(tx, input.params.caseId);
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
      },
      {
        replay: async ({ tx, context, id }) => {
          const file = await uploadedFile(tx, platform.created(id), context.membership.id);
          if (file === null) throw platform.notFound();
          return file;
        },
      },
    ),
    route(caseRoutes.addCaseDocument, handlers.addCaseDocument),
    route(caseRoutes.removeCaseDocument, handlers.removeCaseDocument),
    route(caseRoutes.getCaseOptions, handlers.getCaseOptions),
    route(caseRoutes.getCaseLists, handlers.getCaseLists),
    route(caseRoutes.listWaitingResponses, handlers.listWaitingResponses),
    route(caseRoutes.getCaseFigures, handlers.getCaseFigures),
    route(caseRoutes.listFigureLists, handlers.listFigureLists),
    route(caseRoutes.getCaseSettings, handlers.getCaseSettings),
    route(caseRoutes.setCaseSettings, handlers.setCaseSettings, settingsChange('cases.setting')),
    route(caseRoutes.listCaseServices, handlers.listCaseServices),
    route(caseRoutes.getCaseSetUpChoices, handlers.getCaseSetUpChoices),
    route(caseRoutes.createCaseService, handlers.createCaseService, {
      replay: ({ tx, id }) => handlers.replayService({ tx, id: platform.created(id) }),
    }),
    route(
      caseRoutes.updateCaseService,
      handlers.updateCaseService,
      changeOf('cases.service', 'serviceId'),
    ),
    route(caseRoutes.listAssessmentForms, handlers.listAssessmentForms),
    route(caseRoutes.getAssessmentForm, handlers.getAssessmentForm),
    route(caseRoutes.createAssessmentForm, handlers.createAssessmentForm, {
      replay: ({ tx, id }) => handlers.replayAssessmentForm({ tx, id: platform.created(id) }),
    }),
    route(
      caseRoutes.updateAssessmentForm,
      handlers.updateAssessmentForm,
      changeOf('cases.assessment_form', 'formId'),
    ),
    route(caseRoutes.saveAssessmentDraft, handlers.saveAssessmentDraft, assessmentDraftChange),
    route(caseRoutes.publishAssessmentForm, handlers.publishAssessmentForm),
  ];

  return {
    routes,
    restricted: [caseRecord],
    jobs: [eraseDueJob, reminderScanJob, reminderSendJob(mail)],
    erasure: [casesErasure],
    warehouse: [casesWarehouse],
    subjectData: [casesSubjectData],
    repoints: [casesRepoint],
    subjectRules: casesSubjectRules,
    calendars: [
      { like: caseRoutes.getCaseOverview, entries: (args) => handlers.myAppointments(args) },
    ],
  };
};

/**
 * Clears closed cases whose keeping time is over (ADR 0081), whether or not
 * the tool is still on: the time was promised to the people in them.
 */
export const eraseDueJob: ModuleJob = {
  queue: caseEraseDueQueue,
  handler: async (trx, job) => {
    if (!caseEraseDueQueue.data.safeParse(job.data).success) {
      throw new JobError('invalid_payload');
    }
    let cases: readonly string[];
    do {
      ({ cases } = await eraseCases(trx, 'due', null));
      for (const caseId of cases) {
        await recordAudit(
          trx,
          { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
          { action: 'cases.case.erased', entityId: caseId },
        );
      }
    } while (cases.length === ERASED_A_CALL);
  },
};

/** Finds the appointments whose clients are to be reminded today (ADR 0099). */
const reminderScanJob: ModuleJob = {
  queue: caseReminderScanQueue,
  handler: async (trx, job) => {
    if (!caseReminderScanQueue.data.safeParse(job.data).success) {
      throw new JobError('invalid_payload');
    }
    if (!(await switchedOn(trx, 'cases'))) return;
    await scanAppointments(trx, new Date(), async (tx, reminderId) => {
      await sendJob(tx, caseReminderQueue, { reminderId }, job.context, {
        singletonOn: ['reminderId'],
      });
    });
  },
};

/**
 * Emails one client. Their address is in Case Management alone, so it goes
 * straight to the mail server and not through the person record.
 */
const reminderSendJob = (mail: Mail): ModuleJob => ({
  queue: caseReminderQueue,
  handler: async (trx, job) => {
    const payload = caseReminderQueue.data.safeParse(job.data);
    if (!payload.success) throw new JobError('invalid_payload');
    const outcome = await sendReminder(trx, payload.data.reminderId, new Date(), {
      on: (tx) => switchedOn(tx, 'cases'),
      async send(email) {
        const sent = await mail.sender.send({ ...email, requestId: job.context.requestId });
        if (sent.sent) return 'sent';
        return TRANSIENT.has(sent.code) ? 'retry' : 'failed';
      },
      record: (tx, caseId) =>
        recordAudit(tx, jobActor(job), { action: 'cases.case.reminder_sent', entityId: caseId }),
    });
    if (outcome === 'missing') throw new JobError('not_found');
    if (outcome === 'retry') throw new JobError('internal');
  },
});

/** A file the member uploaded, as the upload answered it, for a replay of the upload. */
async function uploadedFile(tx: TenantTransaction, fileId: string, membershipId: string) {
  const row = await db(tx)
    .selectFrom('app.file')
    .select(fileColumns)
    .where('id', '=', fileId)
    .where('created_by', '=', membershipId)
    .where('scan_state', '=', 'clean')
    .where('erased_at', 'is', null)
    .executeTakeFirst();
  return row === undefined ? null : toFile(row);
}
