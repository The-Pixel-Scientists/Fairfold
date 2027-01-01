// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An award after it is made (v0.5.0, migration 0215): its agreement and
// conditions, variations through the approval engine (ADR 0038), and its
// closeout, matched with their contracts in apps/api/src/modules.ts. Every
// change locks the application's row, so two changes to one award run one
// after the other. The audit records ids and states, never the terms, a
// reason or a note.
//
// A variation's request lives in app.approval_request; the variation row
// links to it. One approved through these routes is applied at once, in the
// same transaction. One approved from the approvals inbox waits, approved,
// for whoever asked to apply it here. One rejected or withdrawn in the inbox
// is settled the next time this award changes.

import { formatMoney } from '@pixel-scientists/domain/platform';
import { standardTermsFor } from '../programme/terms.ts';
import { funderFormats } from '@pixel-scientists/db';
import { formatDay } from '@pixel-scientists/domain/platform';
import type { Governed } from '@pixel-scientists/domain/workflow';
import { contactDetails, personIdForUser } from '@pixel-scientists/party/server';

import { AUDIT_LIST } from '../changed-lines.ts';
import { requireMaySubmit } from '../colleagues/standing.ts';
import { applicationCurrency } from '../currency.ts';
import type {
  BudgetInput,
  AcceptAgreement,
  AgreementInput,
  ApplicantAgreement,
  ApplicantSpend,
  Budget,
  SpendHistory,
  SpendInput,
  SpendReport,
  SpendReportLine,
  VariationApproval,
  Award,
  CloseBlocker,
  CloseInput,
  ConditionDecision,
  ConditionsInput,
  GrantFinanceReference,
  NewDatesInput,
  PaymentSchedule,
  Repayment,
  RepaymentInput,
  Variation,
  VariationInput,
  VariationStatus,
} from '../../contracts/index.ts';
import {
  agreementInputSchema,
  awardMessages,
  closeInputSchema,
  conditionsInputSchema,
  endedUnderspend,
  financeMessages,
  grantFinanceReferenceSchema,
  repaymentInputSchema,
  signaturesToCome,
  termsMessages,
  VARIATION_STEP,
  VARIATION_WORKFLOW,
  variationInputSchema,
} from '../../contracts/index.ts';
import type { AwardWorkflow } from '../decisions/context.ts';
import { payingOff } from './paying-off.ts';
import { refuseFuturePaid, refusePaidByHand, refuseStrayDays } from '../finance/handlers.ts';
import type { MailSender } from '../decisions/context.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { partUpdatedAt, type ApplicationPart } from '../last-change.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs, NoteContext } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import { mailboxOf } from '../references/tables.ts';
import { makeTemplateTasks } from '../tasks/make.ts';
import { dateChanges, settleStale, variationWaits } from '../terms/changes.ts';
import { agreedStart, workDates } from '../ratings/read.ts';
import { grantDates, writeGrantDates } from '../terms/dates.ts';
import { keepOriginal, originalTerms } from '../terms/original.ts';
import { askedInBy } from '../variation-requests/read.ts';
import {
  agreementReads,
  awardConditions,
  conditionsSigned,
  earlierOffers,
  earlierSignatures,
  isIndividual,
  isNamed,
  readSigningSetting,
  shownSignatures,
  signaturesOf,
  signersFor,
  whoMaySign,
} from './signatures.ts';
import { tellingSigners, tellWhoOffered, writeAboutAgreement } from './signers.ts';
import { limitsPassed, raiseNeedsAdministrator } from './limits.ts';
import { withdrawnOffers } from './status.ts';
import { awardDb, currentAward, isClosed, type StoredPayment } from './tables.ts';
import { funderToday } from '@pixel-scientists/db';

type Submission = { params: { submissionId: string } };
type ConditionParams = { params: { submissionId: string; conditionId: string } };
type VariationParams = { params: { submissionId: string; variationId: string } };
type RepaymentParams = { params: { submissionId: string; repaymentId: string } };
type Mine = { params: { applicationId: string } };

type RejectionCode =
  'incorrect_details' | 'missing_evidence' | 'outside_policy' | 'duplicate' | 'other';

/** The request context, with what the approval engine needs. */
export interface AwardContext extends NoteContext {
  readonly session: { readonly userId: string; readonly tenant: string };
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  readonly workflow: {
    request(input: {
      definitionKey: string;
      stepId: string;
      /** What the organisation's delegated authority is asked about (#329). */
      governed?: Governed;
    }): Promise<string>;
    decide(
      requestId: string,
      decision:
        | { readonly outcome: 'approve' }
        | { readonly outcome: 'reject'; readonly reasonCode: RejectionCode },
    ): Promise<{ readonly status: string }>;
    withdraw(
      requestId: string,
      reasonCode: 'no_longer_needed' | 'made_in_error' | 'changes_needed',
    ): Promise<unknown>;
    /** Whether the member may decide each pending request now, or why not (#1187). */
    standing(requestIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  } & Pick<AwardWorkflow, 'authority' | 'holds'>;
}

type AwardArgs<I> = NoteArgs<I> & { readonly context: AwardContext };

/** The schedule functions the finance handlers share. */
export interface ScheduleFunctions {
  readPayments(tx: Tx, applicationId: string): Promise<PaymentSchedule>;
  readBudget(tx: Tx, applicationId: string): Promise<Budget>;
  writeBudget(
    tx: Tx,
    context: Pick<AwardContext, 'audit' | 'membership'>,
    applicationId: string,
    lines: BudgetInput['lines'],
  ): Promise<Budget>;
  writeSchedule(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    payments: StoredPayment[],
    awardMinor: number | null,
  ): Promise<PaymentSchedule>;
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** What has been paid back: every repayment but those voided. */
const repaidIn = (repayments: readonly Repayment[]) =>
  sum(repayments.filter((row) => row.status === 'recorded').map((row) => row.amountMinor));

/** The schedule as a variation compares it: no ids, no paid dates, no sending. */
const shapeOf = (payments: readonly Omit<StoredPayment, 'id' | 'paidOn'>[]) =>
  JSON.stringify(
    payments.map(({ dueOn, amountMinor, basis, condition }) => [
      dueOn,
      amountMinor,
      basis,
      condition,
    ]),
  );

export function awardHandlers(
  deps: Pick<MessageDependencies, 'notFound' | 'refuse' | 'notes' | 'queueNotification'> &
    Pick<GrantsDependencies, 'tasks' | 'payments' | 'visitFollowUps'> & {
      readonly schedule: ScheduleFunctions;
      readonly sender: MailSender;
      /** The console's address, which emails to staff link to. */
      readonly consoleBase: string;
    },
) {
  const { askForNewDates } = dateChanges(deps);

  async function staffApplication(tx: Tx, submissionId: string, lock = false) {
    const application = await submittedApplication(tx, submissionId, { lock });
    if (application === undefined) throw deps.notFound();
    return application;
  }

  /** The award of a locked, open application, or a refusal. */
  async function openAward(tx: Tx, submissionId: string) {
    const application = await staffApplication(tx, submissionId, true);
    if (await isClosed(tx, application.id)) throw deps.refuse(409, awardMessages.closed);
    const award = await currentAward(tx, application.id);
    if (award.awardMinor === null) throw deps.refuse(409, awardMessages.notAwarded);
    return { application, award: { ...award, awardMinor: award.awardMinor } };
  }

  async function approvals(
    tx: Tx,
    context: Pick<AwardContext, 'workflow'>,
    requestIds: readonly string[],
  ): Promise<Map<string, VariationApproval>> {
    const found = new Map<string, VariationApproval>();
    if (requestIds.length === 0) return found;
    const db = awardDb(tx);
    const requests = await db
      .selectFrom('app.approval_request')
      .select(['id', 'status', 'requested_by', 'required_approvals'])
      .where('id', 'in', [...requestIds])
      .execute();
    const decisions = await db
      .selectFrom('app.approval_decision')
      .select(['request_id', 'decided_by', 'outcome'])
      .where('request_id', 'in', [...requestIds])
      .execute();
    const standing = await context.workflow.standing(
      requests.filter(({ status }) => status === 'pending').map(({ id }) => id),
    );
    for (const request of requests) {
      const own = decisions.filter((decision) => decision.request_id === request.id);
      const approvers = new Set(
        own
          .filter((d) => d.outcome === 'approve' && d.decided_by !== request.requested_by)
          .map((d) => d.decided_by),
      );
      found.set(request.id, {
        requestId: request.id,
        status: request.status,
        approvals: approvers.size,
        requiredApprovals: request.required_approvals,
        canDecide: standing.get(request.id) === 'may_decide',
        needsAuthority: standing.get(request.id) === 'not_holder',
      });
    }
    return found;
  }

  /** Where a variation stands, from its own status and its request's. */
  function statusOf(stored: string, approval: VariationApproval | undefined): VariationStatus {
    if (stored === 'applied') return 'applied';
    if (approval?.status === 'withdrawn') return 'withdrawn';
    if (approval?.status === 'rejected') return 'rejected';
    if (stored === 'cancelled') return 'withdrawn';
    return approval?.status === 'approved' ? 'approved' : 'waiting';
  }

  async function variationsOf(
    tx: Tx,
    context: Pick<AwardContext, 'workflow' | 'membership'>,
    applicationId: string,
  ): Promise<Variation[]> {
    const rows = await awardDb(tx)
      .selectFrom('grants.variation')
      .select((eb) => [
        'id',
        'kind',
        'reason',
        'award_before_minor',
        'award_after_minor',
        'payments',
        eb.cast<string | null>('starts_before', 'text').as('starts_before'),
        eb.cast<string | null>('starts_after', 'text').as('starts_after'),
        eb.cast<string | null>('ends_before', 'text').as('ends_before'),
        eb.cast<string | null>('ends_after', 'text').as('ends_after'),
        'status',
        'approval_request_id',
        'created_at',
        'created_by',
      ])
      .where('application_id', '=', applicationId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .execute();
    const summaries = await approvals(
      tx,
      context,
      rows.map((row) => row.approval_request_id),
    );
    const asked = await askedInBy(
      tx,
      'variation_id',
      rows.map((row) => row.id),
    );
    return rows.map((row) => {
      const approval = summaries.get(row.approval_request_id);
      return {
        id: row.id,
        kind: row.kind,
        reason: row.reason,
        awardBeforeMinor: Number(row.award_before_minor),
        awardAfterMinor: Number(row.award_after_minor),
        payments: row.payments.map((payment) => ({ ...payment, paidOn: payment.paidOn ?? null })),
        dates:
          row.ends_after === null
            ? null
            : {
                startsBefore: row.starts_before,
                startsAfter: row.starts_after,
                endsBefore: row.ends_before,
                endsAfter: row.ends_after,
              },
        status: statusOf(row.status, approval),
        createdAt: row.created_at.toISOString(),
        mine: row.created_by === context.membership.id,
        approval: approval ?? null,
        askedIn: asked.get(row.id) ?? null,
      };
    });
  }

  async function repaymentsOf(tx: Tx, applicationId: string): Promise<Repayment[]> {
    const rows = await awardDb(tx)
      .selectFrom('grants.repayment')
      .select((eb) => [
        'id',
        'amount_minor',
        eb.cast<string>('received_on', 'text').as('received_on'),
        'reference',
        'note',
        'status',
        'created_at',
        'voided_at',
      ])
      .where('application_id', '=', applicationId)
      .orderBy('received_on', 'desc')
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      amountMinor: Number(row.amount_minor),
      receivedOn: row.received_on,
      reference: row.reference,
      note: row.note,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      voidedAt: row.voided_at?.toISOString() ?? null,
    }));
  }

  async function view(tx: Tx, context: AwardContext, applicationId: string): Promise<Award> {
    const db = awardDb(tx);
    const award = await currentAward(tx, applicationId);
    const offerWithdrawn = (await withdrawnOffers(tx, [applicationId])).size > 0;
    const agreement = await db
      .selectFrom('grants.agreement')
      .select([
        'id',
        'terms',
        'state',
        'offer',
        'signatures_needed',
        'offered_at',
        'accepted_at',
        'agreed',
      ])
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
    const conditions = await awardConditions(tx, applicationId);
    const closeout = await db
      .selectFrom('grants.closeout')
      .select([
        'closed_at',
        'award_minor',
        'paid_minor',
        'released_minor',
        'underspend_minor',
        'note',
      ])
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
    const schedule = await deps.schedule.readPayments(tx, applicationId);
    const variations = await Promise.all(
      (await variationsOf(tx, context, applicationId)).map(async (row) =>
        row.status === 'waiting' && row.awardAfterMinor > row.awardBeforeMinor
          ? { ...row, past: await limitsPassed(tx, context, applicationId, row.awardAfterMinor) }
          : row,
      ),
    );
    const repayments = await repaymentsOf(tx, applicationId);
    const repaidMinor = repaidIn(repayments);
    const writtenBackMinor =
      sum(
        variations
          .filter((v) => v.kind === 'writeback' && v.status === 'applied')
          .map((v) => v.awardBeforeMinor - v.awardAfterMinor),
      ) + (closeout === undefined ? 0 : Number(closeout.released_minor));
    const financeReference = await db
      .selectFrom('grants.finance_reference')
      .select('reference')
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
    const lines = await db
      .selectFrom('grants.budget_line')
      .select(['year', 'quarter', 'planned_minor', 'contracted_minor', 'actual_minor'])
      .where('application_id', '=', applicationId)
      .execute();
    const budgetUnderspendMinor = endedUnderspend(
      lines.map((line) => ({
        year: line.year,
        quarter: line.quarter,
        committedMinor: Number(line.contracted_minor ?? line.planned_minor),
        actualMinor: line.actual_minor === null ? null : Number(line.actual_minor),
      })),
      await funderToday(tx),
    );
    const reports = await db
      .selectFrom('grants.progress_report')
      .select((eb) => ['id', 'title', eb.cast<string>('due_on', 'text').as('due_on'), 'state'])
      .where('application_id', '=', applicationId)
      .orderBy('due_on')
      .orderBy('created_at')
      .execute();
    const blockers: CloseBlocker[] = [];
    if (reports.some((report) => report.state !== 'accepted')) blockers.push('reports_open');
    const onTheirWay = schedule.payments.filter(
      (payment) =>
        payment.sent !== null &&
        payment.sent.status !== 'paid' &&
        payment.sent.status !== 'cancelled',
    );
    if (onTheirWay.length > 0) blockers.push('payments_on_their_way');
    if (variations.some((v) => v.status === 'waiting' || v.status === 'approved')) {
      blockers.push('variation_waiting');
    }
    const alone = await isIndividual(tx, applicationId);
    const signatures = agreement === undefined ? [] : await signaturesOf(tx, agreement);
    const signers = await signersFor(tx, applicationId, signatures);
    const savedAt = async (part: ApplicationPart) =>
      (await partUpdatedAt(tx, part, applicationId)) ?? '';
    return {
      currency: await applicationCurrency(tx, applicationId),
      awardMinor: award.awardMinor,
      decidedMinor: award.decidedMinor,
      financeReference: financeReference?.reference ?? null,
      released: award.released,
      offerWithdrawn,
      paidMinor: schedule.totals.paidMinor,
      repaidMinor,
      ...(context.membership.permissions.has('grants.decisions.record')
        ? {
            owedMinor: sum(
              ((await deps.payments?.owedOn(tx, applicationId, false)) ?? []).map(
                ({ leftMinor }) => leftMinor,
              ),
            ),
          }
        : {}),
      writtenBackMinor,
      stillToPayMinor:
        closeout === undefined && !offerWithdrawn && award.awardMinor !== null
          ? Math.max(0, award.awardMinor - schedule.totals.paidMinor)
          : sum(onTheirWay.map((payment) => payment.amountMinor)),
      budgetUnderspendMinor,
      agreement:
        agreement === undefined
          ? null
          : {
              id: agreement.id,
              terms: agreement.terms,
              state: agreement.state,
              offeredAt: agreement.offered_at?.toISOString() ?? null,
              acceptedAt: agreement.accepted_at?.toISOString() ?? null,
              signaturesNeeded: agreement.signatures_needed,
              signatures: shownSignatures(signatures),
              earlier: await earlierSignatures(tx, agreement.id, signatures),
              earlierOffers: await earlierOffers(tx, agreement),
              conditionsSigned: conditionsSigned(agreement.agreed, conditions),
              conditionsKept: agreement.state !== 'accepted' || agreement.agreed !== null,
            },
      standardTerms: agreement === undefined ? await standardTermsFor(tx, applicationId) : '',
      signing: {
        maySign: signers.who.length,
        usual: alone ? 1 : (await readSigningSetting(tx)).signaturesNeeded,
        alone,
        ...signers,
      },
      conditions: conditions.map((row) => ({
        id: row.id,
        title: row.title,
        paymentId: row.payment_id,
        reportId: row.report_id,
        state: row.state,
        decidedAt: row.decided_at?.toISOString() ?? null,
      })),
      reports: reports.map((report) => ({
        id: report.id,
        title: report.title,
        dueOn: report.due_on,
        state: report.state,
      })),
      variations,
      repayments,
      closeout:
        closeout === undefined
          ? null
          : {
              closedAt: closeout.closed_at.toISOString(),
              awardMinor: Number(closeout.award_minor),
              paidMinor: Number(closeout.paid_minor),
              releasedMinor: Number(closeout.released_minor),
              underspendMinor: Number(closeout.underspend_minor),
              note: closeout.note,
            },
      closeBlockers: closeout === undefined && award.awardMinor !== null ? blockers : [],
      visitFollowUps: (await deps.visitFollowUps?.(tx, applicationId)) ?? 0,
      changed: {
        agreement: await savedAt('agreement'),
        conditions: await savedAt('conditions'),
        financeReference: await savedAt('financeReference'),
      },
    };
  }

  async function getAward({ tx, context, input }: AwardArgs<Submission>): Promise<Award> {
    const application = await staffApplication(tx, input.params.submissionId);
    return view(tx, context, application.id);
  }

  async function agreementRow(tx: Tx, applicationId: string) {
    return awardDb(tx)
      .selectFrom('grants.agreement')
      .select(['id', 'state', 'offer', 'terms', 'signatures_needed'])
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
  }

  /** How many people sign the agreement: as asked, as it was, or the organisation's own number. */
  async function signaturesFor(
    tx: Tx,
    applicationId: string,
    asked: number | undefined,
    was: number | undefined,
  ): Promise<number> {
    const alone = await isIndividual(tx, applicationId);
    if (alone && asked !== undefined && asked > 1) {
      throw deps.refuse(409, awardMessages.signaturesIndividual);
    }
    if (alone) return 1;
    return asked ?? was ?? (await readSigningSetting(tx)).signaturesNeeded;
  }

  async function setAgreement({
    tx,
    context,
    input,
  }: AwardArgs<Submission & { body: AgreementInput }>): Promise<Award> {
    const { application } = await openAward(tx, input.params.submissionId);
    const { terms, signaturesNeeded } = agreementInputSchema.parse(input.body);
    const db = awardDb(tx);
    const existing = await agreementRow(tx, application.id);
    if (existing?.state === 'offered') throw deps.refuse(409, awardMessages.agreementOffered);
    if (existing?.state === 'accepted') throw deps.refuse(409, awardMessages.agreementAccepted);
    const signatures = await signaturesFor(
      tx,
      application.id,
      signaturesNeeded,
      existing?.signatures_needed,
    );
    if (existing === undefined) {
      await db
        .insertInto('grants.agreement')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: application.id,
          terms,
          signatures_needed: signatures,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .execute();
    } else {
      await db
        .updateTable('grants.agreement')
        .set({ terms, signatures_needed: signatures, updated_by: context.membership.id })
        .where('id', '=', existing.id)
        .execute();
    }
    await context.audit.record({
      action: 'grants.application.agreement_saved',
      entityId: application.id,
      changes: {
        'grants.agreement.state': { after: 'draft' },
        'grants.agreement.signatures_needed': {
          before: existing?.signatures_needed ?? null,
          after: signatures,
        },
      },
      // What each offer said is kept with it (#1075), and a draft's words are kept here.
      ...(existing !== undefined && existing.terms !== terms
        ? { earlier: { 'grants.agreement.terms': existing.terms } }
        : {}),
    });
    return view(tx, context, application.id);
  }

  async function offerAgreement({ tx, context, input }: AwardArgs<Submission>): Promise<Award> {
    const { application, award } = await openAward(tx, input.params.submissionId);
    const existing = await agreementRow(tx, application.id);
    if (existing === undefined) throw deps.refuse(409, awardMessages.noAgreement);
    if (existing.state === 'offered') throw deps.refuse(409, awardMessages.agreementOffered);
    if (existing.state === 'accepted') throw deps.refuse(409, awardMessages.agreementAccepted);
    if (!award.released) throw deps.refuse(409, awardMessages.notReleased);
    const [last] = await earlierOffers(tx, existing);
    await awardDb(tx)
      .updateTable('grants.agreement')
      .set((eb) => ({
        state: 'offered',
        offered_at: eb.fn<Date>('now', []),
        offered_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', existing.id)
      .execute();
    const changed = last !== undefined && last.terms !== existing.terms;
    const again =
      last === undefined
        ? ''
        : ` ${changed ? 'Its terms have changed since we last offered it. You can still read the earlier ones there.' : 'We offered it to you before, and its terms are the same.'}${last.signatures.length === 0 ? '' : ' The signatures given before do not count for it, so everybody who signs it needs to read it and sign again.'}`;
    // The grantee hears of it as they hear of any funder message: by email and in the portal.
    await writeAboutAgreement(
      tx,
      deps,
      context,
      application.id,
      existing.signatures_needed === 1
        ? `Your grant agreement is ready. Read it, and accept it, from Grant agreement on your application in the portal.${again} We pay nothing until it is accepted.`
        : `Your grant agreement is ready, and ${String(existing.signatures_needed)} people at your organisation need to sign it. Each of you reads it and signs it from Grant agreement on your application in the portal, signed in as yourself. The applicant can invite colleagues to the application there, and let them submit, so that they can sign.${again} We pay nothing until everybody has signed.`,
    );
    await context.audit.record({
      action: 'grants.application.agreement_offered',
      entityId: application.id,
      changes: { 'grants.agreement.state': { before: 'draft', after: 'offered' } },
    });
    return view(tx, context, application.id);
  }

  async function takeBackAgreement({ tx, context, input }: AwardArgs<Submission>): Promise<Award> {
    const { application } = await openAward(tx, input.params.submissionId);
    const existing = await agreementRow(tx, application.id);
    if (existing?.state !== 'offered') throw deps.refuse(409, awardMessages.notOffered);
    await awardDb(tx)
      .updateTable('grants.agreement')
      .set({
        state: 'draft',
        offered_at: null,
        offered_by: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', existing.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.agreement_taken_back',
      entityId: application.id,
      changes: { 'grants.agreement.state': { before: 'offered', after: 'draft' } },
    });
    return view(tx, context, application.id);
  }

  async function setConditions({
    tx,
    context,
    input,
  }: AwardArgs<Submission & { body: ConditionsInput }>): Promise<Award> {
    const { application } = await openAward(tx, input.params.submissionId);
    const { conditions } = conditionsInputSchema.parse(input.body);
    const db = awardDb(tx);
    const before = await awardConditions(tx, application.id);
    const current = new Set(before.map((row) => row.id));
    const payments = new Set(
      (
        await db
          .selectFrom('grants.payment')
          .select('id')
          .where('application_id', '=', application.id)
          .execute()
      ).map((row) => row.id),
    );
    const reports = new Set(
      (
        await db
          .selectFrom('grants.progress_report')
          .select('id')
          .where('application_id', '=', application.id)
          .execute()
      ).map((row) => row.id),
    );
    const kept = new Set<string>();
    for (const condition of conditions) {
      if (condition.paymentId !== null && !payments.has(condition.paymentId)) {
        throw deps.refuse(409, awardMessages.paymentGone);
      }
      if (condition.reportId !== null && !reports.has(condition.reportId)) {
        throw deps.refuse(409, awardMessages.reportGone);
      }
      if (condition.id === undefined) continue;
      if (!current.has(condition.id) || kept.has(condition.id)) {
        throw deps.refuse(409, awardMessages.conditionGone);
      }
      kept.add(condition.id);
    }
    await tellingSigners(tx, deps, context, application.id, () =>
      writeConditions(tx, context, application.id, before, conditions),
    );
    const after = await awardConditions(tx, application.id);
    await recordConditions(context, application.id, before, after);
    const agreement = await agreementRow(tx, application.id);
    const differ =
      conditionsSigned(
        {
          conditions: before,
          held: before.map((row) => ({
            title: row.title,
            paymentId: row.payment_id,
            reportId: row.report_id,
          })),
        },
        after,
      ) !== null;
    if (agreement?.state === 'accepted' && differ) {
      await writeAboutAgreement(
        tx,
        deps,
        context,
        application.id,
        'We have changed the conditions of your grant since you accepted the agreement. Read them as they are now, beside the ones you agreed to, from Grant agreement on your application in the portal. If you did not expect this, reply to this message.',
      );
    }
    return view(tx, context, application.id);
  }

  /**
   * Records what the conditions said before a change and say after it, each
   * with its payment and report. A list in the audit log holds twenty, so a
   * longer one takes another entry.
   */
  async function recordConditions(
    context: AwardContext,
    applicationId: string,
    before: Awaited<ReturnType<typeof awardConditions>>,
    after: Awaited<ReturnType<typeof awardConditions>>,
  ): Promise<void> {
    const longest = Math.max(before.length, after.length);
    for (let from = 0; from === 0 || from < longest; from += AUDIT_LIST) {
      const was = before.slice(from, from + AUDIT_LIST);
      const is = after.slice(from, from + AUDIT_LIST);
      await context.audit.record({
        action: 'grants.application.conditions_changed',
        entityId: applicationId,
        changes: {
          'grants.award_condition.id': { before: before.length, after: after.length },
          'grants.award_condition.title': {
            before: was.map(({ title }) => title),
            after: is.map(({ title }) => title),
          },
          'grants.award_condition.payment_id': {
            before: was.map((row) => row.payment_id),
            after: is.map((row) => row.payment_id),
          },
          'grants.award_condition.report_id': {
            before: was.map((row) => row.report_id),
            after: is.map((row) => row.report_id),
          },
        },
      });
    }
  }

  /** Replaces an award's conditions, already checked, keeping what was decided on each one kept. */
  async function writeConditions(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    before: readonly { readonly id: string }[],
    conditions: ReturnType<typeof conditionsInputSchema.parse>['conditions'],
  ): Promise<void> {
    const db = awardDb(tx);
    const kept = new Set(conditions.flatMap(({ id }) => id ?? []));
    const removed = before.map(({ id }) => id).filter((id) => !kept.has(id));
    if (removed.length > 0) {
      await db
        .deleteFrom('grants.award_condition')
        .where('application_id', '=', applicationId)
        .where('id', 'in', removed)
        .execute();
    }
    for (const [index, condition] of conditions.entries()) {
      if (condition.id === undefined) {
        await db
          .insertInto('grants.award_condition')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            application_id: applicationId,
            title: condition.title,
            payment_id: condition.paymentId,
            report_id: condition.reportId,
            position: index + 1,
            created_by: context.membership.id,
          }))
          .execute();
      } else {
        await db
          .updateTable('grants.award_condition')
          .set({
            title: condition.title,
            payment_id: condition.paymentId,
            report_id: condition.reportId,
            position: index + 1,
          })
          .where('id', '=', condition.id)
          .execute();
      }
    }
  }

  async function conditionOf(tx: Tx, applicationId: string, conditionId: string) {
    const row = await awardDb(tx)
      .selectFrom('grants.award_condition')
      .select(['id', 'state'])
      .where('application_id', '=', applicationId)
      .where('id', '=', conditionId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function decideCondition({
    tx,
    context,
    input,
  }: AwardArgs<ConditionParams & { body: ConditionDecision }>): Promise<Award> {
    const { application } = await openAward(tx, input.params.submissionId);
    const row = await conditionOf(tx, application.id, input.params.conditionId);
    if (row.state !== 'open') throw deps.refuse(409, awardMessages.conditionDecided);
    const { outcome } = input.body;
    await awardDb(tx)
      .updateTable('grants.award_condition')
      .set((eb) => ({
        state: outcome,
        decided_at: eb.fn<Date>('now', []),
        decided_by: context.membership.id,
      }))
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.condition_decided',
      entityId: application.id,
      changes: {
        'grants.award_condition.id': { after: row.id },
        'grants.award_condition.state': { before: 'open', after: outcome },
      },
    });
    return view(tx, context, application.id);
  }

  async function reopenCondition({
    tx,
    context,
    input,
  }: AwardArgs<ConditionParams>): Promise<Award> {
    const { application } = await openAward(tx, input.params.submissionId);
    const row = await conditionOf(tx, application.id, input.params.conditionId);
    if (row.state === 'open') throw deps.refuse(409, awardMessages.conditionNotDecided);
    await awardDb(tx)
      .updateTable('grants.award_condition')
      .set({ state: 'open', decided_at: null, decided_by: null })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.condition_reopened',
      entityId: application.id,
      changes: {
        'grants.award_condition.id': { after: row.id },
        'grants.award_condition.state': { before: row.state, after: 'open' },
      },
    });
    return view(tx, context, application.id);
  }

  async function requestVariation({
    tx,
    context,
    input,
  }: AwardArgs<Submission & { body: VariationInput }>): Promise<Award> {
    const { application, award } = await openAward(tx, input.params.submissionId);
    await askForVariation(tx, context, application.id, award.awardMinor, input.body);
    return view(tx, context, application.id);
  }

  /**
   * Asks for a change of the award or its payments, as a variation somebody else approves, and
   * answers its id. The caller has locked the application and checked that its award is open.
   */
  async function askForVariation(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    awardNow: number,
    input: VariationInput,
  ): Promise<string> {
    const { kind, reason, awardMinor, payments } = variationInputSchema.parse(input);
    if (kind === 'move' && awardMinor !== awardNow) {
      throw deps.refuse(409, awardMessages.moveKeepsAward);
    }
    if (kind === 'writeback' && awardMinor >= awardNow) {
      throw deps.refuse(409, awardMessages.writebackLowers);
    }
    await settleStale(tx, context, applicationId);
    const db = awardDb(tx);
    if (await variationWaits(tx, applicationId, 'money')) {
      throw deps.refuse(409, awardMessages.variationWaiting);
    }
    if (sum(payments.map((payment) => payment.amountMinor)) > awardMinor) {
      throw deps.refuse(409, awardMessages.overAward);
    }
    const schedule = await deps.schedule.readPayments(tx, applicationId);
    refuseStrayDays(deps, payments, schedule.payments);
    await refuseFuturePaid(deps, tx, payments);
    await refusePaidByHand(deps, tx, payments, schedule.payments);
    const current = new Map(schedule.payments.map((payment) => [payment.id, payment]));
    const seen = new Set<string>();
    for (const payment of payments) {
      if (payment.id === undefined) continue;
      const was = current.get(payment.id);
      if (was === undefined || seen.has(payment.id)) {
        throw deps.refuse(409, financeMessages.instalmentGone);
      }
      seen.add(payment.id);
      if (was.sent !== null && shapeOf([was]) !== shapeOf([payment])) {
        throw deps.refuse(409, financeMessages.sentFixed);
      }
    }
    if (schedule.payments.some((payment) => payment.sent !== null && !seen.has(payment.id))) {
      throw deps.refuse(409, financeMessages.sentFixed);
    }
    if (awardMinor === awardNow && shapeOf(payments) === shapeOf(schedule.payments)) {
      throw deps.refuse(409, awardMessages.variationSame);
    }
    const requestId = await context.workflow.request({
      definitionKey: VARIATION_WORKFLOW,
      stepId: VARIATION_STEP,
      // The award as the variation leaves it: the commitment the approvers sign off.
      governed: {
        action: 'variation',
        amountMinor: awardMinor,
        currency: await applicationCurrency(tx, applicationId),
      },
    });
    const stored: StoredPayment[] = payments.map((payment) => ({
      ...(payment.id === undefined ? {} : { id: payment.id }),
      dueOn: payment.dueOn,
      amountMinor: payment.amountMinor,
      basis: payment.basis,
      condition: payment.condition,
      paidOn: payment.paidOn,
    }));
    const { id } = await db
      .insertInto('grants.variation')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: applicationId,
        kind,
        reason,
        award_before_minor: awardNow,
        award_after_minor: awardMinor,
        payments: JSON.stringify(stored),
        approval_request_id: requestId,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.variation_requested',
      entityId: applicationId,
      changes: { 'grants.variation.id': { after: id }, 'grants.variation.kind': { after: kind } },
    });
    return id;
  }

  /** Asks for new start and end dates, as a variation somebody else approves. */
  async function requestNewDates({
    tx,
    context,
    input,
  }: AwardArgs<Submission & { body: NewDatesInput }>): Promise<Award> {
    const { application } = await openAward(tx, input.params.submissionId);
    await askForNewDates(tx, context, { ...input.body, applicationId: application.id });
    return view(tx, context, application.id);
  }

  async function waitingVariation(tx: Tx, applicationId: string, variationId: string) {
    const row = await awardDb(tx)
      .selectFrom('grants.variation')
      .select((eb) => [
        'id',
        'kind',
        'status',
        'approval_request_id',
        'award_after_minor',
        'payments',
        eb.cast<string | null>('starts_after', 'text').as('starts_after'),
        eb.cast<string | null>('ends_after', 'text').as('ends_after'),
        'created_by',
      ])
      .where('application_id', '=', applicationId)
      .where('id', '=', variationId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'requested') throw deps.refuse(409, awardMessages.variationNotWaiting);
    return row;
  }

  type Waiting = Awaited<ReturnType<typeof waitingVariation>>;

  /** Gives a grant the new dates an approved variation asked for. */
  async function applyDates(tx: Tx, context: AwardContext, applicationId: string, row: Waiting) {
    const now = await grantDates(tx, applicationId);
    if (now.heldBy === 'fellowship') throw deps.refuse(409, termsMessages.heldByFellowship);
    const startsOn = row.starts_after ?? now.startsOn;
    // A start recorded since it was asked for may fall after the end it asks for.
    if (startsOn !== null && row.ends_after !== null && startsOn > row.ends_after) {
      throw deps.refuse(409, termsMessages.endBeforeStart);
    }
    await writeGrantDates(tx, applicationId, context.membership.id, {
      ...now,
      startsOn,
      endsOn: row.ends_after,
    });
  }

  /**
   * Applies an approved variation: the award it leaves and its schedule, or
   * the grant's new dates. The award as it stands is written on a variation
   * of the dates, since one of the money may have been applied while it
   * waited, and the last one applied is what the award is read from.
   */
  async function apply(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    row: Waiting,
    awardMinor: number,
  ) {
    await keepOriginal(tx, context, applicationId, 'variation');
    const dates = row.kind === 'dates';
    if (dates) {
      await applyDates(tx, context, applicationId, row);
    } else {
      await deps.schedule.writeSchedule(
        tx,
        context,
        applicationId,
        row.payments,
        Number(row.award_after_minor),
      );
    }
    await awardDb(tx)
      .updateTable('grants.variation')
      .set({
        status: 'applied',
        settled_by: context.membership.id,
        ...(dates ? { award_before_minor: awardMinor, award_after_minor: awardMinor } : {}),
      })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.variation_applied',
      entityId: applicationId,
      changes: {
        'grants.variation.id': { after: row.id },
        'grants.variation.status': { before: 'requested', after: 'applied' },
      },
    });
  }

  async function approveVariation({
    tx,
    context,
    input,
  }: AwardArgs<VariationParams>): Promise<Award> {
    const { application, award } = await openAward(tx, input.params.submissionId);
    const row = await waitingVariation(tx, application.id, input.params.variationId);
    const raisedTo = row.kind === 'dates' ? 0 : Number(row.award_after_minor);
    if (
      raisedTo > award.awardMinor &&
      (await raiseNeedsAdministrator(
        context,
        raisedTo,
        await applicationCurrency(tx, application.id),
      ))
    ) {
      throw deps.refuse(409, awardMessages.raisePastAuthority);
    }
    const decided = await context.workflow.decide(row.approval_request_id, { outcome: 'approve' });
    if (decided.status === 'approved') {
      await tellingSigners(tx, deps, context, application.id, () =>
        apply(tx, context, application.id, row, award.awardMinor),
      );
    }
    return view(tx, context, application.id);
  }

  async function rejectVariation({
    tx,
    context,
    input,
  }: AwardArgs<VariationParams & { body: { reasonCode: RejectionCode } }>): Promise<Award> {
    const { application } = await openAward(tx, input.params.submissionId);
    const row = await waitingVariation(tx, application.id, input.params.variationId);
    await context.workflow.decide(row.approval_request_id, {
      outcome: 'reject',
      reasonCode: input.body.reasonCode,
    });
    await awardDb(tx)
      .updateTable('grants.variation')
      .set({ status: 'cancelled', settled_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.variation_rejected',
      entityId: application.id,
      changes: {
        'grants.variation.id': { after: row.id },
        'grants.variation.status': { before: 'requested', after: 'cancelled' },
      },
    });
    return view(tx, context, application.id);
  }

  async function withdrawVariation({
    tx,
    context,
    input,
  }: AwardArgs<VariationParams>): Promise<Award> {
    const { application } = await openAward(tx, input.params.submissionId);
    const row = await waitingVariation(tx, application.id, input.params.variationId);
    if (row.created_by !== context.membership.id) {
      throw deps.refuse(409, awardMessages.variationNotYours);
    }
    const [approval] = [...(await approvals(tx, context, [row.approval_request_id])).values()];
    if (approval?.status === 'pending') {
      await context.workflow.withdraw(row.approval_request_id, 'no_longer_needed');
    }
    await awardDb(tx)
      .updateTable('grants.variation')
      .set({ status: 'cancelled', settled_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.variation_withdrawn',
      entityId: application.id,
      changes: {
        'grants.variation.id': { after: row.id },
        'grants.variation.status': { before: 'requested', after: 'cancelled' },
      },
    });
    return view(tx, context, application.id);
  }

  async function applyVariation({
    tx,
    context,
    input,
  }: AwardArgs<VariationParams>): Promise<Award> {
    const { application, award } = await openAward(tx, input.params.submissionId);
    const row = await waitingVariation(tx, application.id, input.params.variationId);
    const [approval] = [...(await approvals(tx, context, [row.approval_request_id])).values()];
    if (approval?.status !== 'approved') {
      throw deps.refuse(409, awardMessages.variationNotApproved);
    }
    await tellingSigners(tx, deps, context, application.id, () =>
      apply(tx, context, application.id, row, award.awardMinor),
    );
    return view(tx, context, application.id);
  }

  async function closeAward({
    tx,
    context,
    input,
  }: AwardArgs<Submission & { body: CloseInput }>): Promise<Award> {
    const { application, award } = await openAward(tx, input.params.submissionId);
    await settleStale(tx, context, application.id);
    const before = await view(tx, context, application.id);
    const [blocker] = before.closeBlockers;
    if (blocker === 'reports_open') throw deps.refuse(409, awardMessages.reportsOpen);
    if (blocker === 'payments_on_their_way') {
      throw deps.refuse(409, awardMessages.paymentsOnTheirWay);
    }
    if (blocker === 'variation_waiting') throw deps.refuse(409, awardMessages.variationWaiting);
    const { underspendMinor, note } = closeInputSchema.parse(input.body);
    if (underspendMinor > before.paidMinor) {
      throw deps.refuse(400, awardMessages.underspendTooLarge, [
        { field: 'underspendMinor', message: awardMessages.underspendTooLarge },
      ]);
    }
    await keepOriginal(tx, context, application.id, 'closeout');
    const { id } = await awardDb(tx)
      .insertInto('grants.closeout')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        award_minor: award.awardMinor,
        paid_minor: before.paidMinor,
        released_minor: Math.max(0, award.awardMinor - before.paidMinor),
        underspend_minor: underspendMinor,
        note,
        closed_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.closed',
      entityId: application.id,
      changes: { 'grants.closeout.id': { after: id } },
    });
    return view(tx, context, application.id);
  }

  /**
   * Records money paid back. A closed award takes repayments too: money
   * often comes back once the grantee has reported what they did not spend.
   */
  async function recordRepayment({
    tx,
    context,
    input,
  }: AwardArgs<Submission & { body: RepaymentInput }>): Promise<Award> {
    const owed = (await deps.payments?.owedOn(tx, input.params.submissionId, true)) ?? [];
    const application = await staffApplication(tx, input.params.submissionId, true);
    if ((await currentAward(tx, application.id)).awardMinor === null) {
      throw deps.refuse(409, awardMessages.notAwarded);
    }
    const { amountMinor, receivedOn, reference, note, another } = repaymentInputSchema.parse(
      input.body,
    );
    // Staff's today may run ahead of UTC's, by up to 14 hours.
    if (receivedOn > new Date(Date.now() + 14 * 60 * 60 * 1000).toISOString().slice(0, 10)) {
      throw deps.refuse(400, awardMessages.receivedOn, [
        { field: 'receivedOn', message: awardMessages.receivedOn },
      ]);
    }
    const before = await view(tx, context, application.id);
    if (before.paidMinor === 0) throw deps.refuse(409, awardMessages.nothingPaid);
    const { payments } = await deps.schedule.readPayments(tx, application.id);
    const [firstPaid] = payments.flatMap(({ paidOn }) => paidOn ?? []).sort();
    if (firstPaid !== undefined && receivedOn < firstPaid) {
      const day = formatDay(firstPaid, undefined, await funderFormats(tx));
      const message = `Nothing was paid before ${day}, so nothing can have come back. Enter that day or a later one.`;
      throw deps.refuse(400, message, [{ field: 'receivedOn', message }]);
    }
    if (before.repaidMinor + amountMinor > before.paidMinor) {
      throw deps.refuse(400, awardMessages.repaymentTooLarge, [
        { field: 'amountMinor', message: awardMessages.repaymentTooLarge },
      ]);
    }
    // Two people often enter the same line of a bank statement (#1166). The
    // application is locked, so the second of two at once finds the first.
    const alike = before.repayments.filter(
      (row) =>
        row.status === 'recorded' && row.receivedOn === receivedOn && row.reference === reference,
    );
    // One that paid off what was owed may be recorded in parts.
    const already =
      alike.some((row) => row.amountMinor === amountMinor) || repaidIn(alike) === amountMinor;
    if (already && another !== true) {
      throw deps.refuse(409, awardMessages.repaymentAgain, [
        { field: 'another', message: awardMessages.repaymentAgain },
      ]);
    }
    const { parts, heldMinor } = payingOff(amountMinor, owed);
    // What is owed can never be more than could still come back, or it could never be received.
    const pastOwed = parts.some(({ owedId }) => owedId === null);
    if (pastOwed && heldMinor > before.paidMinor - before.repaidMinor - amountMinor) {
      throw deps.refuse(409, awardMessages.repaymentWriteOff);
    }
    for (const part of parts) {
      const { id } = await awardDb(tx)
        .insertInto('grants.repayment')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: application.id,
          amount_minor: part.amountMinor,
          received_on: receivedOn,
          reference,
          note,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'grants.application.repayment_recorded',
        entityId: application.id,
        changes: {
          'grants.repayment.id': { after: id },
          'grants.repayment.amount_minor': { after: part.amountMinor },
        },
      });
      if (part.owedId !== null) {
        await deps.payments?.settleOwed(tx, context, {
          owedId: part.owedId,
          repaymentId: id,
          amountMinor: part.amountMinor,
          receivedOn,
          reference,
        });
      }
    }
    return view(tx, context, application.id);
  }

  async function voidRepayment({ tx, context, input }: AwardArgs<RepaymentParams>): Promise<Award> {
    const application = await staffApplication(tx, input.params.submissionId, true);
    const db = awardDb(tx);
    const row = await db
      .selectFrom('grants.repayment')
      .select(['id', 'status'])
      .where('application_id', '=', application.id)
      .where('id', '=', input.params.repaymentId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'recorded') throw deps.refuse(409, awardMessages.repaymentVoided);
    if ((await deps.payments?.holdsRepayment(tx, row.id)) === true) {
      throw deps.refuse(409, awardMessages.repaymentInPayments);
    }
    await db
      .updateTable('grants.repayment')
      .set({ status: 'voided', voided_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.repayment_voided',
      entityId: application.id,
      changes: {
        'grants.repayment.id': { after: row.id },
        'grants.repayment.status': { before: 'recorded', after: 'voided' },
      },
    });
    return view(tx, context, application.id);
  }

  /** Sets the grant's finance system reference; a closed award keeps matching the books. */
  async function setGrantFinanceReference({
    tx,
    context,
    input,
  }: AwardArgs<Submission & { body: GrantFinanceReference }>): Promise<Award> {
    const application = await staffApplication(tx, input.params.submissionId, true);
    if ((await currentAward(tx, application.id)).awardMinor === null) {
      throw deps.refuse(409, awardMessages.notAwarded);
    }
    const { reference } = grantFinanceReferenceSchema.parse(input.body);
    const db = awardDb(tx);
    const found = await db
      .selectFrom('grants.finance_reference')
      .select(['id', 'reference'])
      .where('application_id', '=', application.id)
      .executeTakeFirst();
    if ((found?.reference ?? null) !== reference) {
      if (found === undefined) {
        await db
          .insertInto('grants.finance_reference')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            application_id: application.id,
            reference: reference ?? '',
            updated_by: context.membership.id,
          }))
          .execute();
      } else if (reference === null) {
        await db.deleteFrom('grants.finance_reference').where('id', '=', found.id).execute();
      } else {
        await db
          .updateTable('grants.finance_reference')
          .set({ reference, updated_by: context.membership.id })
          .where('id', '=', found.id)
          .execute();
      }
      await context.audit.record({
        action: 'grants.application.finance_reference_changed',
        entityId: application.id,
        changes: {
          'grants.finance_reference.reference': {
            before: found?.reference ?? null,
            after: reference,
          },
        },
      });
    }
    return view(tx, context, application.id);
  }

  /** The caller's own application with a released award, or no record. */
  async function ownAward(args: AwardArgs<Mine>, lock = false) {
    const { tx, context, input } = args;
    const personId = await personIdForUser(tx, context.session.userId);
    const application =
      personId === null
        ? undefined
        : await submittedApplication(tx, input.params.applicationId, {
            applicantPersonId: personId,
            lock,
          });
    if (application === undefined || personId === null) throw deps.notFound();
    const award = await currentAward(tx, application.id);
    if (award.awardMinor === null || !award.released) throw deps.notFound();
    return { application, personId, awardMinor: award.awardMinor };
  }

  async function applicantView(
    tx: Tx,
    applicationId: string,
    personId: string,
    awardMinor: number,
  ): Promise<ApplicantAgreement> {
    const db = awardDb(tx);
    const agreement = await db
      .selectFrom('grants.agreement')
      .select((eb) => [
        'id',
        'terms',
        'state',
        'offer',
        'signatures_needed',
        'offered_at',
        'accepted_at',
        'agreed',
        // Read with the terms and before the rest, so that a change while this
        // reads leaves a hash that is refused, never one for what they did not see.
        eb.fn<Buffer>('grants.agreement_digest', ['id']).as('reads'),
      ])
      .where('application_id', '=', applicationId)
      .where('state', '<>', 'draft')
      .executeTakeFirst();
    const conditions = await awardConditions(tx, applicationId);
    const schedule = await deps.schedule.readPayments(tx, applicationId);
    const dates = await grantDates(tx, applicationId);
    const original = await originalTerms(tx, applicationId);
    const signatures = agreement === undefined ? [] : await signaturesOf(tx, agreement);
    const signers = await whoMaySign(tx, applicationId);
    return {
      currency: await applicationCurrency(tx, applicationId),
      awardMinor,
      offerWithdrawn: (await withdrawnOffers(tx, [applicationId])).size > 0,
      repaidMinor: repaidIn(await repaymentsOf(tx, applicationId)),
      dates: {
        startsOn: dates.startsOn,
        endsOn: dates.endsOn,
        firstStartsOn: dates.first?.startsOn ?? original?.startsOn ?? null,
        firstEndsOn: dates.first?.endsOn ?? original?.endsOn ?? null,
      },
      agreement:
        agreement === undefined
          ? null
          : {
              terms: agreement.terms,
              state: agreement.state,
              offeredAt: agreement.offered_at?.toISOString() ?? null,
              acceptedAt: agreement.accepted_at?.toISOString() ?? null,
              signaturesNeeded: agreement.signatures_needed,
              signatures: shownSignatures(signatures),
              earlier: await earlierSignatures(tx, agreement.id, signatures),
              earlierOffers: await earlierOffers(tx, agreement),
              conditionsSigned: conditionsSigned(agreement.agreed, conditions),
              conditionsKept: agreement.state !== 'accepted' || agreement.agreed !== null,
            },
      you: {
        maySign: signers.all.has(personId),
        signed: signatures.some((one) => one.personId === personId && one.counts),
        named: await isNamed(tx, personId),
        applicant: signers.applicant === personId,
      },
      maySign: signers.all.size,
      reads: agreement?.state === 'offered' ? agreement.reads.toString('hex') : null,
      conditions: conditions.map((row) => ({
        id: row.id,
        title: row.title,
        reportId: row.report_id,
        state: row.state,
        payment: row.payment,
        report: row.report,
        reportDueOn: row.reportDueOn,
      })),
      payments: schedule.payments.map((payment) => ({
        dueOn: payment.dueOn,
        amountMinor: payment.amountMinor,
        condition: payment.condition,
        paid: payment.paidOn !== null,
        paidOn: payment.paidOn,
        cameBackOn: payment.paidOn === null ? (payment.sent?.cameBackOn ?? null) : null,
      })),
      closed: await isClosed(tx, applicationId),
    };
  }

  /** An award's spending reports, earliest first. */
  async function spendReports(tx: Tx, applicationId: string): Promise<SpendReport[]> {
    const rows = await awardDb(tx)
      .selectFrom('grants.spend_report')
      .select((eb) => [
        eb.cast<string>('period_end', 'text').as('period_end'),
        'created_at',
        'updated_at',
        'actual_minor',
        'committed_minor',
        'lines',
      ])
      .where('application_id', '=', applicationId)
      .orderBy('period_end')
      .execute();
    return rows.map((row) => ({
      periodEnd: row.period_end,
      reportedAt: row.updated_at.toISOString(),
      replacedFrom:
        row.updated_at.getTime() === row.created_at.getTime() ? null : row.created_at.toISOString(),
      actualMinor: Number(row.actual_minor),
      committedMinor: Number(row.committed_minor),
      lines: row.lines,
    }));
  }

  /** The caller's budget with what has been spent, and when, as the portal shows it. */
  async function spendView(tx: Tx, applicationId: string): Promise<ApplicantSpend> {
    return {
      ...(await deps.schedule.readBudget(tx, applicationId)),
      closed: await isClosed(tx, applicationId),
      work: await workDates(tx, applicationId),
      agreedStart: await agreedStart(tx, applicationId),
      history: await spendReports(tx, applicationId),
      updatedAt: await partUpdatedAt(tx, 'spend', applicationId),
    };
  }

  async function getSpendHistory({ tx, input }: AwardArgs<Submission>): Promise<SpendHistory> {
    const application = await staffApplication(tx, input.params.submissionId);
    return {
      currency: await applicationCurrency(tx, application.id),
      work: await workDates(tx, application.id),
      reports: await spendReports(tx, application.id),
    };
  }

  /** A spending report's lines as the grant's history shows them: "Staff, 2027: £12,500". */
  const linesInWords = (lines: readonly SpendReportLine[], currency: Budget['currency']) =>
    lines.map(
      ({ category, year, quarter, actualMinor }) =>
        `${category}, ${quarter === null ? '' : `quarter ${String(quarter)} of `}${String(year)}: ${
          actualMinor === null
            ? 'nothing entered'
            : formatMoney({ amountMinor: actualMinor, currency })
        }`,
    );

  /** A date as YYYY-MM-DD, at UTC. */
  const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10);

  async function getApplicantSpend(args: AwardArgs<Mine>): Promise<ApplicantSpend> {
    const { application } = await ownAward(args);
    return spendView(args.tx, application.id);
  }

  async function reportApplicantSpend(
    args: AwardArgs<Mine & { body: SpendInput }>,
  ): Promise<ApplicantSpend> {
    const { tx, context, input } = args;
    const { application } = await ownAward(args, true);
    if (await isClosed(tx, application.id)) throw deps.refuse(409, awardMessages.closed);
    const before = await deps.schedule.readBudget(tx, application.id);
    const was = new Map(before.lines.map((line) => [line.id, line.actualMinor]));
    const changed = input.body.lines.filter((line) => {
      if (!was.has(line.id)) throw deps.refuse(409, awardMessages.spendLineGone);
      return was.get(line.id) !== line.actualMinor;
    });
    // A grantee's today may run ahead of UTC's, by up to 14 hours.
    const periodEnd = input.body.periodEnd ?? dateOf(Date.now());
    if (periodEnd > dateOf(Date.now() + 14 * 60 * 60 * 1000)) {
      throw deps.refuse(400, awardMessages.spendDate, [
        { field: 'periodEnd', message: awardMessages.spendDate },
      ]);
    }
    const startsOn = await agreedStart(tx, application.id);
    if (startsOn !== null && periodEnd < startsOn) {
      throw deps.refuse(400, awardMessages.spendBeforeStart, [
        { field: 'periodEnd', message: awardMessages.spendBeforeStart },
      ]);
    }
    const reports = await spendReports(tx, application.id);
    const replaced = reports.find((report) => report.periodEnd === periodEnd);
    // What had been spent by an earlier date is not what has been spent by now.
    const latest = !reports.some((report) => report.periodEnd > periodEnd);
    for (const line of latest ? changed : []) {
      await awardDb(tx)
        .updateTable('grants.budget_line')
        .set({ actual_minor: line.actualMinor === null ? null : String(line.actualMinor) })
        .where('id', '=', line.id)
        .where('application_id', '=', application.id)
        .execute();
    }
    const after = await deps.schedule.readBudget(tx, application.id);
    // Every save is a report up to its date, so the history shows spending
    // over time even when nothing changed since the last one.
    const sent = new Map(input.body.lines.map((line) => [line.id, line.actualMinor]));
    const lines: SpendReportLine[] = after.lines.map((line) => ({
      category: line.category,
      year: line.year,
      quarter: line.quarter,
      committedMinor: line.contractedMinor ?? line.plannedMinor,
      actualMinor: sent.get(line.id) ?? (sent.has(line.id) ? null : line.actualMinor),
    }));
    const actualMinor = lines.reduce((sum, line) => sum + (line.actualMinor ?? 0), 0);
    const committedMinor = lines.reduce((sum, line) => sum + line.committedMinor, 0);
    const report = {
      actual_minor: actualMinor,
      committed_minor: committedMinor,
      lines: JSON.stringify(lines),
      reported_by: context.membership.id,
    };
    await awardDb(tx)
      .insertInto('grants.spend_report')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        period_end: periodEnd,
        ...report,
      }))
      .onConflict((conflict) =>
        conflict.columns(['tenant_id', 'application_id', 'period_end']).doUpdateSet(report),
      )
      .execute();
    await context.audit.record({
      action: 'grants.application.spend_reported',
      entityId: application.id,
      changes: {
        'grants.budget_line.actual_minor': {
          before: before.totals.actualMinor,
          after: after.totals.actualMinor,
        },
        'grants.spend_report.period_end': {
          before: replaced?.periodEnd ?? null,
          after: periodEnd,
        },
        'grants.spend_report.actual_minor': {
          before: replaced?.actualMinor ?? null,
          after: actualMinor,
        },
        // The report this one replaces is kept nowhere else.
        ...(replaced !== undefined && {
          'grants.spend_report.lines': {
            before: linesInWords(replaced.lines, before.currency),
            after: linesInWords(lines, before.currency),
          },
        }),
      },
    });
    return spendView(tx, application.id);
  }

  async function getApplicantAgreement(args: AwardArgs<Mine>): Promise<ApplicantAgreement> {
    const { application, personId, awardMinor } = await ownAward(args);
    return applicantView(args.tx, application.id, personId, awardMinor);
  }

  /** Signs the agreement as the caller, and accepts it if theirs is the last signature it needs. */
  async function acceptApplicantAgreement(
    args: AwardArgs<Mine & { body: AcceptAgreement }>,
  ): Promise<ApplicantAgreement> {
    const { tx, context } = args;
    const { reads, role = '' } = args.input.body;
    const { application, personId, awardMinor } = await ownAward(args, true);
    await requireMaySubmit(tx, deps, application.id, context.session.userId);
    const row = await agreementRow(tx, application.id);
    if (row?.state !== 'offered') throw deps.refuse(409, awardMessages.notOffered);
    if ((await withdrawnOffers(tx, [application.id])).size > 0) {
      throw deps.refuse(409, awardMessages.offerGone);
    }
    const several = row.signatures_needed > 1;
    // With several signers the terms can wait days for the last, so each signs what they read.
    if ((several || reads !== undefined) && reads !== (await agreementReads(tx, row.id))) {
      throw deps.refuse(409, awardMessages.agreementChanged);
    }
    if (several && !(await isNamed(tx, personId))) {
      throw deps.refuse(409, awardMessages.signerName);
    }
    if (several && role === '') throw deps.refuse(409, awardMessages.signerRole);
    const before = await signaturesOf(tx, row);
    if (before.some((one) => one.personId === personId && one.counts)) {
      throw deps.refuse(409, awardMessages.alreadySigned);
    }
    // Two accounts on one mailbox are one person, so they give one signature between them.
    const mailbox = async (id: string) => {
      const address = (await contactDetails(tx, id))?.email;
      return address === undefined ? null : mailboxOf(address);
    };
    const own = await mailbox(personId);
    for (const one of before) {
      if (one.counts && own !== null && (await mailbox(one.personId)) === own) {
        throw deps.refuse(409, awardMessages.alreadySigned);
      }
    }
    const { id: signatureId } = await awardDb(tx)
      .insertInto('grants.agreement_signature')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        agreement_id: row.id,
        person_id: personId,
        role,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const signatures = await signaturesOf(tx, row);
    const toCome = signaturesToCome({ signaturesNeeded: row.signatures_needed, signatures });
    await context.audit.record({
      action: 'grants.application.agreement_signed',
      entityId: application.id,
      changes: {
        'grants.agreement_signature.id': { after: signatureId },
        'grants.agreement.signatures_needed': { after: row.signatures_needed },
      },
    });
    if (toCome > 0) return applicantView(tx, application.id, personId, awardMinor);
    // The terms as they stand are what the grantee agrees to, and are kept as such for good.
    await keepOriginal(tx, context, application.id, 'agreement', { asTheyStand: true });
    await awardDb(tx)
      .updateTable('grants.agreement')
      .set((eb) => ({ state: 'accepted', accepted_at: eb.fn<Date>('now', []) }))
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.agreement_accepted',
      entityId: application.id,
      changes: { 'grants.agreement.state': { before: 'offered', after: 'accepted' } },
    });
    await makeTemplateTasks(tx, deps.tasks, context.audit, 'agreement_accepted', [application.id]);
    await tellWhoOffered(tx, deps, application.id, context.requestId);
    return applicantView(tx, application.id, personId, awardMinor);
  }

  return {
    getAward,
    setAgreement,
    offerAgreement,
    takeBackAgreement,
    setConditions,
    decideCondition,
    reopenCondition,
    requestVariation,
    askForVariation,
    requestNewDates,
    approveVariation,
    rejectVariation,
    withdrawVariation,
    applyVariation,
    closeAward,
    recordRepayment,
    voidRepayment,
    setGrantFinanceReference,
    getSpendHistory,
    getApplicantAgreement,
    acceptApplicantAgreement,
    getApplicantSpend,
    reportApplicantSpend,
  };
}
