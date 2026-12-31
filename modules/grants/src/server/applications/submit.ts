// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Submitting and withdrawing (ADR 0004, architecture rules 6 to 8). Submitting
// checks the saved answers, never the client's view of what is shown or
// eligible: the answers are checked in `submit` mode against the pinned form
// version and its eligibility questions. The round must be taking applications
// (its programme open and its opening time passed), and its closing time is
// read by the database's clock: a late submission is refused or marked late, as
// the round's late policy says, and an organisation's deadline extension moves
// its closing time. The first stage is set by the server. The organisation's
// details are snapshotted in the same transaction (ADR 0017).

import { funderFormats } from '@pixel-scientists/db';
import { checkEligibility, validateAnswers } from '@pixel-scientists/domain/forms';
import { momentWords, type FormatCountry, messages } from '@pixel-scientists/domain/platform';
import { takeOrganisationSnapshot } from '@pixel-scientists/party/server';

import type {
  Application,
  SubmissionRoute,
  SubmitApplicationInput,
} from '../../contracts/index.ts';
import { countryMessages, financeMessages, referenceMessages } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { publishApplicationSubmitted } from '../events/index.ts';
import { budgetLineCount, budgetRequestOf } from '../finance/applicant.ts';
import { countriesRequestOf, readCountries } from '../finance/countries.ts';
import { saveFormAnswers } from '../award/fields.ts';
import { refereesOf } from '../references/tables.ts';
import { arrivalStage } from '../flow/evaluate.ts';
import { arrive, factsFor, readFlow, stagesOf } from '../flow/store.ts';
import { stageWorkflow } from '../submissions/stage-workflow.ts';
import { closingTime } from './closing.ts';
import type {
  ApplicationArgs,
  ActingContext,
  ApplicationDependencies,
  ApplicationParams,
} from './context.ts';
import { forgetSaid } from '../decisions/reasons.ts';
import { requireMaySubmit } from '../colleagues/standing.ts';
import { checkDraft, lockOwn, refusals, type LockedApplication } from './lock.ts';
import { answersWithFiles, ownApplication } from './read.ts';
import { applicationsDb } from './tables.ts';
import { tellWhoAwarded } from './tell.ts';

const column = (name: string) => `grants.application.${name}`;

/** "3 November 2026 at 5pm", on the wall clock of the round's zone. */
function closingWords(closesAt: Date, zone: string, country: FormatCountry): string {
  const { day, time } = momentWords(closesAt, zone, country);
  return `${day} at ${time}`;
}

/**
 * Whether the round is taking applications (its programme is open and its
 * opening time has passed), when the application closes and whether the
 * database's clock is past it (closing.ts), and the round's late policy.
 */
export async function closing(
  tx: Tx,
  application: Pick<LockedApplication, 'id' | 'roundId' | 'organisationId'>,
) {
  const round = await applicationsDb(tx)
    .selectFrom('grants.round as r')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select((eb) => [
      'r.programme_id',
      'r.timezone',
      'r.late_policy',
      eb
        .and([eb('p.status', '=', 'open'), eb('r.opens_at', '<=', eb.fn<Date>('now', []))])
        .as('taking'),
    ])
    .where('r.id', '=', application.roundId)
    .executeTakeFirstOrThrow();
  const { closesAt, closed } = await closingTime(tx, {
    roundId: application.roundId,
    organisationId: application.organisationId,
    applicationId: application.id,
  });
  return { ...round, closes_at: closesAt, closed };
}

/**
 * Submits a draft, for the applicant (`portal`) or for them on the
 * alternative route (`assisted`): one function, so both routes refuse the
 * same answers, ineligibility and lateness. The acting member is the
 * session's; on the assisted route they are recorded as the submitter, never
 * as the applicant. Everything is in the caller's transaction, so a failure
 * anywhere, the audit events included, leaves the draft as it was.
 */
export async function submitDraft(
  tx: Tx,
  deps: ApplicationDependencies,
  context: ActingContext,
  application: LockedApplication,
  basedOn: number,
  route: SubmissionRoute,
): Promise<void> {
  checkDraft(deps, application, basedOn);
  // One sent back for changes keeps its stage and its submission: it is resubmitted instead.
  if (application.inRevision) throw deps.refuse(409, refusals.sentBack);
  const applicationId = application.id;

  const round = await closing(tx, application);
  if (!round.taking) throw deps.notFound();
  const late = round.closed;
  if (late && round.late_policy === 'refuse') {
    throw deps.refuse(
      400,
      `This round closed on ${closingWords(round.closes_at, round.timezone, await funderFormats(tx))}.`,
    );
  }

  const { definition } = application;
  const answers = await answersWithFiles(tx, applicationId, application.answers);
  const problems = validateAnswers(definition, answers, 'submit');
  if (problems.length > 0) throw deps.refuse(400, messages.fixFields, problems);
  const eligibility = checkEligibility(definition, answers);
  if (eligibility.status === 'stopped') {
    const { fieldId, explanation } = eligibility;
    throw deps.refuse(400, explanation, [{ field: fieldId, message: explanation }]);
  }
  if (eligibility.status === 'incomplete') throw deps.refuse(400, refusals.notEligible);
  // Staff acting for an applicant enter the budget once it is submitted.
  if (
    route === 'portal' &&
    (await budgetRequestOf(tx, application.roundId)) === 'required' &&
    (await budgetLineCount(tx, applicationId)) === 0
  ) {
    throw deps.refuse(400, financeMessages.budgetRequired, [
      { field: 'budget', message: financeMessages.budgetRequired },
    ]);
  }
  if (route === 'portal' && (await countriesRequestOf(tx, application.roundId)) === 'required') {
    const { work, benefit } = await readCountries(tx, applicationId);
    if (work.length === 0 || benefit.length === 0) {
      throw deps.refuse(400, countryMessages.required, [
        { field: 'countries', message: countryMessages.required },
      ]);
    }
  }
  if (route === 'portal') {
    const { wanted, named } = await refereesOf(tx, application.roundId, applicationId);
    if (named < wanted) {
      throw deps.refuse(400, referenceMessages.required, [
        { field: 'referees', message: referenceMessages.required },
      ]);
    }
  }

  const db = applicationsDb(tx);
  const workflow = await stageWorkflow(tx, application.roundId);
  if (workflow === undefined) throw deps.notFound();

  const actor = context.membership.id;
  const submittedBy = route === 'assisted' ? actor : null;
  // The organisation as it stands now; the update below fixes it to this application.
  // An individual's application (#209) has no organisation to snapshot.
  const snapshotId =
    application.organisationId === null
      ? null
      : await takeOrganisationSnapshot(
          { tx, membership: context.membership, audit: context.audit },
          application.organisationId,
        );
  // Answers to questions that are the funder's own fields go to their records,
  // before the flow reads them to route the application.
  const applicant = await db
    .selectFrom('grants.application')
    .select('applicant_person_id')
    .where('id', '=', applicationId)
    .executeTakeFirstOrThrow();
  await saveFormAnswers(tx, context, {
    definition,
    answers,
    applicationId,
    organisationId: application.organisationId,
    personId: applicant.applicant_person_id,
  });
  // The round's flow may send it to another first stage, by what it says (flow/).
  const flow = await readFlow(tx, application.roundId);
  const firstStage =
    arrivalStage(
      flow,
      (await stagesOf(tx, application.roundId)).map(({ id }) => id),
      await factsFor(tx, applicationId),
    ) ?? workflow.initial;
  const submitted = await db
    .updateTable('grants.application')
    .set({
      status: 'submitted',
      submission_route: route,
      submitted_by: submittedBy,
      organisation_snapshot_id: snapshotId,
      stage_id: firstStage,
      submitted_late: late,
      updated_by: actor,
    })
    .where('id', '=', applicationId)
    .returning(['applicant_person_id', 'submitted_at'])
    .executeTakeFirstOrThrow();
  await db
    .insertInto('grants.stage_transition')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      round_id: application.roundId,
      application_id: applicationId,
      from_stage_id: null,
      to_stage_id: firstStage,
      moved_by: actor,
    }))
    .execute();
  await context.audit.record({
    action: 'grants.application.submitted',
    entityId: applicationId,
    changes: {
      [column('status')]: { before: 'draft', after: 'submitted' },
      [column('stage_id')]: { before: null, after: firstStage },
      [column('submitted_late')]: { before: false, after: late },
    },
  });
  await arrive(tx, context, flow, { id: applicationId, roundId: application.roundId }, firstStage);
  if (submitted.submitted_at === null) throw new Error('The submission time was not set.');
  await publishApplicationSubmitted(
    tx,
    deps,
    { requestId: context.requestId, membershipId: actor },
    {
      id: applicationId,
      roundId: application.roundId,
      programmeId: round.programme_id,
      organisationId: application.organisationId,
      applicantPersonId: submitted.applicant_person_id,
      route,
      late,
      submittedAt: submitted.submitted_at,
    },
  );
  if (submittedBy !== null) {
    await context.audit.record({
      action: 'grants.application.submitted_on_behalf',
      entityId: applicationId,
      changes: {
        [column('organisation_id')]: { before: null, after: application.organisationId },
        [column('submitted_by')]: { before: null, after: submittedBy },
      },
    });
  }
}

export function submitHandlers(deps: ApplicationDependencies) {
  async function submitApplication({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams & { body: SubmitApplicationInput }>): Promise<Application> {
    const { userId } = context.session;
    const { applicationId } = input.params;
    const application = await lockOwn(tx, deps, userId, applicationId);
    await requireMaySubmit(tx, deps, applicationId, userId);
    await submitDraft(tx, deps, context, application, input.body.basedOn, 'portal');
    return ownApplication(tx, deps, userId, applicationId);
  }

  async function withdrawApplication({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams>): Promise<Application> {
    const { userId } = context.session;
    const { applicationId } = input.params;
    const application = await lockOwn(tx, deps, userId, applicationId);
    await requireMaySubmit(tx, deps, applicationId, userId);
    if (application.status !== 'submitted') throw deps.refuse(409, refusals.notSubmitted);
    // A released decision stands. Only that one is read, so an unreleased one stays private.
    const decided = await applicationsDb(tx)
      .selectFrom('grants.decision')
      .select('application_id')
      .where('application_id', '=', applicationId)
      .where('released_at', 'is not', null)
      .executeTakeFirst();
    if (decided !== undefined) throw deps.refuse(409, refusals.decided);

    await applicationsDb(tx)
      .updateTable('grants.application')
      .set({ status: 'withdrawn', updated_by: context.membership.id })
      .where('id', '=', applicationId)
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.withdrawn',
      entityId: applicationId,
      changes: { [column('status')]: { before: 'submitted', after: 'withdrawn' } },
    });
    await forgetSaid(tx, applicationId, context.membership.id);
    if (deps.sender !== undefined) {
      await tellWhoAwarded(tx, deps.sender, applicationId, context.requestId);
    }
    return ownApplication(tx, deps, userId, applicationId);
  }

  return { submitApplication, withdrawApplication };
}
