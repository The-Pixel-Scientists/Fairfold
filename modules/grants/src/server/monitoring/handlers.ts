// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The applicant's own equality monitoring answers (ADR 0032). Special
// category data under their own consent, apart from the application: the
// portal reads the round's form, answers it once against the version the
// round uses (rule 7), reads and withdraws it, only after the application is
// submitted, and nothing here changes the application. No answer, field id or
// whether anyone answered goes to an audit event, a log line or a problem. A
// changed answer is a withdrawal and a new response, so withdrawing deletes
// the row.

import { projectedAnswers } from '@pixel-scientists/domain/api';
import { personIdForUser } from '@pixel-scientists/party/server';
import {
  cleanAnswers,
  validateAnswers,
  type Answers,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import { messages } from '@pixel-scientists/domain/platform';

import {
  monitoringMessages,
  type GrantsAuditAction,
  type MonitoringAnswer,
  type MonitoringForm,
  type MonitoringResponse,
  type MonitoringResponseInput,
} from '../../contracts/index.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { localAt } from '../programme/time.ts';
import { roundFormHandlers } from './round-form.ts';
import { monitoringDb } from './tables.ts';
import { monitoringTiming } from './timing.ts';

export type MonitoringDependencies = Pick<
  GrantsDependencies,
  'notFound' | 'refuse' | 'recordConfig'
>;

/**
 * The version of the privacy notice every funder shows until a funder's own
 * notice is served (the portal shows the same one). A response is refused
 * unless it names it.
 */
export const PRIVACY_NOTICE_VERSION = '1.0';

export interface MonitoringArgs {
  readonly tx: Tx;
  readonly context: {
    readonly audit: {
      record(event: {
        readonly action: GrantsAuditAction;
        readonly entityId: string;
        readonly changes?: Record<string, { before?: unknown; after?: unknown }>;
      }): Promise<void>;
      read(event: { readonly action: GrantsAuditAction; readonly entityId: string }): Promise<void>;
    };
    readonly session: { readonly userId: string };
  };
  readonly input: { readonly params: { readonly applicationId: string } };
}

export interface SaveArgs extends Omit<MonitoringArgs, 'input'> {
  readonly input: MonitoringArgs['input'] & { readonly body: MonitoringResponseInput };
}

const column = (name: string) => `grants.monitoring_response.${name}`;

export function monitoringHandlers(deps: MonitoringDependencies) {
  /**
   * Monitoring is after submission only, and the answers are the applicant's own: a draft, a
   * colleague on the application (#242) and no such application are each a 404.
   */
  async function requireSubmitted(tx: Tx, applicationId: string, userId: string) {
    const application = await monitoringDb(tx)
      .selectFrom('grants.application')
      .select(['id', 'round_id', 'organisation_id', 'status', 'applicant_person_id'])
      .where('id', '=', applicationId)
      .executeTakeFirst();
    if (application === undefined || application.status === 'draft') throw deps.notFound();
    if (application.applicant_person_id !== (await personIdForUser(tx, userId))) {
      throw deps.notFound();
    }
    return application;
  }

  /** The round's monitoring form and its closing time, or a 404 when the round has none. */
  async function roundForm(tx: Tx, application: { round_id: string }) {
    const db = monitoringDb(tx);
    const round = await db
      .selectFrom('grants.round')
      .select(['closes_at', 'timezone', 'monitoring_form_version_id'])
      .where('id', '=', application.round_id)
      .executeTakeFirst();
    const formVersionId = round?.monitoring_form_version_id ?? null;
    if (round === undefined || formVersionId === null) throw deps.notFound();
    const version = await db
      .selectFrom('grants.form_version')
      .select('definition')
      .where('id', '=', formVersionId)
      .executeTakeFirstOrThrow();
    return {
      formVersionId,
      definition: version.definition as FormDefinition,
      closesAt: round.closes_at,
      timeZone: round.timezone,
    };
  }

  async function getMonitoringForm({
    tx,
    context,
    input,
  }: Pick<MonitoringArgs, 'tx' | 'input'> & {
    readonly context: Pick<MonitoringArgs['context'], 'session'>;
  }): Promise<MonitoringForm> {
    const application = await requireSubmitted(
      tx,
      input.params.applicationId,
      context.session.userId,
    );
    const form = await roundForm(tx, application);
    const timing = await monitoringTiming(
      tx,
      {
        id: application.id,
        roundId: application.round_id,
        organisationId: application.organisation_id,
      },
      { closesAt: form.closesAt },
    );
    return {
      formVersionId: form.formVersionId,
      definition: form.definition,
      privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
      closesAt: localAt(form.timeZone, timing.shownClosesAt),
      timeZone: form.timeZone,
    };
  }

  /**
   * Answers once, with consent, against the form version the round uses now.
   * A repeat is a 409, not an overwrite: a changed answer is a withdrawal and
   * a new response.
   */
  async function saveMonitoringResponse({
    tx,
    context,
    input,
  }: SaveArgs): Promise<MonitoringResponse> {
    const { applicationId } = input.params;
    const { formVersionId, answers, privacyNoticeVersion } = input.body;
    const application = await requireSubmitted(tx, applicationId, context.session.userId);
    const form = await roundForm(tx, application);
    if (formVersionId !== form.formVersionId) {
      throw deps.refuse(409, monitoringMessages.formChanged);
    }
    if (privacyNoticeVersion !== PRIVACY_NOTICE_VERSION) {
      throw deps.refuse(409, monitoringMessages.privacyNotice);
    }
    const timing = await monitoringTiming(
      tx,
      {
        id: application.id,
        roundId: application.round_id,
        organisationId: application.organisation_id,
      },
      { closesAt: form.closesAt },
    );
    if (timing.closed) throw deps.refuse(409, monitoringMessages.closed);

    const cleaned = cleanAnswers(form.definition, answers);
    const problems = validateAnswers(form.definition, cleaned, 'submit');
    if (problems.length > 0) throw deps.refuse(400, messages.fixFields, problems);

    const saved = await monitoringDb(tx)
      .insertInto('grants.monitoring_response')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        round_id: application.round_id,
        application_id: applicationId,
        form_version_id: form.formVersionId,
        answers: JSON.stringify(cleaned),
        privacy_notice_version: PRIVACY_NOTICE_VERSION,
      }))
      .onConflict((conflict) => conflict.doNothing())
      .returning(['id', 'consent_given_at'])
      .executeTakeFirst();
    if (saved === undefined) throw deps.refuse(409, monitoringMessages.alreadyAnswered);
    await context.audit.record({
      action: 'grants.monitoring.saved',
      entityId: applicationId,
      changes: {
        [column('id')]: { before: null, after: saved.id },
        [column('privacy_notice_version')]: { before: null, after: PRIVACY_NOTICE_VERSION },
      },
    });
    return {
      formVersionId: form.formVersionId,
      answers: projectedAnswers(form.definition, cleaned, 'applicant'),
      privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
      consentGivenAt: saved.consent_given_at.toISOString(),
    };
  }

  async function getMonitoringResponse({
    tx,
    context,
    input,
  }: MonitoringArgs): Promise<MonitoringAnswer> {
    const { applicationId } = input.params;
    await requireSubmitted(tx, applicationId, context.session.userId);
    const row = await monitoringDb(tx)
      .selectFrom('grants.monitoring_response as m')
      .innerJoin('grants.form_version as f', 'f.id', 'm.form_version_id')
      .select([
        'm.form_version_id',
        'm.answers',
        'm.privacy_notice_version',
        'm.consent_given_at',
        'f.definition',
      ])
      .where('m.application_id', '=', applicationId)
      .executeTakeFirst();
    if (row === undefined) return { response: null };
    await context.audit.read({ action: 'grants.monitoring.read', entityId: applicationId });
    return {
      response: {
        formVersionId: row.form_version_id,
        answers: projectedAnswers(
          row.definition as FormDefinition,
          row.answers as Answers,
          'applicant',
        ),
        privacyNoticeVersion: row.privacy_notice_version,
        consentGivenAt: row.consent_given_at.toISOString(),
      },
    };
  }

  /** Withdrawing consent deletes the response, and is the only change; it works after the round closes. */
  async function withdrawMonitoringResponse({
    tx,
    context,
    input,
  }: MonitoringArgs): Promise<undefined> {
    const { applicationId } = input.params;
    await requireSubmitted(tx, applicationId, context.session.userId);
    const removed = await monitoringDb(tx)
      .deleteFrom('grants.monitoring_response')
      .where('application_id', '=', applicationId)
      .returning(['id', 'privacy_notice_version'])
      .executeTakeFirst();
    if (removed === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'grants.monitoring.withdrawn',
      entityId: applicationId,
      changes: {
        [column('id')]: { before: removed.id, after: null },
        [column('privacy_notice_version')]: { before: removed.privacy_notice_version, after: null },
      },
    });
    return undefined;
  }

  return {
    getMonitoringForm,
    getMonitoringResponse,
    saveMonitoringResponse,
    withdrawMonitoringResponse,
    ...roundFormHandlers(deps),
  };
}
