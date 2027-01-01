// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The applicant's application routes (ADR 0004), matched with their contracts
// in apps/api/src/modules.ts. Everything is checked again here: the
// organisation is one the caller is a current contact for, answers are checked
// against the pinned form version, and a client never says who is applying.
// Autosaves are not audited, being the applicant's own unsubmitted work.
// Submitting and withdrawing are in submit.ts.

import { funderFormats } from '@pixel-scientists/db';
import {
  ensurePersonForUser,
  isCurrentContact,
  organisationsOfContact,
  personIdForUser,
} from '@pixel-scientists/party/server';
import { formatDay } from '@pixel-scientists/domain/platform';

import type {
  AnswersSaved,
  Application,
  ApplicationList,
  Eligibility,
  OpenRoundDetail,
  OpenRoundList,
  SaveAnswersInput,
  StartApplicationInput,
} from '../../contracts/index.ts';
import { entryMessages, entryRefusals, startRefusals } from '../../contracts/index.ts';
import { isDuplicate } from '../forms/tables.ts';
import { closedTo, entryOf, invitedOf, waitUntil } from '../programme/entry.ts';
import type { Tx } from '../programme/tables.ts';
import type { RoundParams } from '../programme/context.ts';
import type { ApplicationArgs, ApplicationDependencies, ApplicationParams } from './context.ts';
import { checkDraftEligibility, saveDraft } from './draft.ts';
import { lockOwn, refusals } from './lock.ts';
import { ownApplication, readApplications } from './read.ts';
import {
  acceptsApplication,
  latestPublishedForm,
  readOpenRound,
  readOpenRounds,
} from './rounds.ts';
import { submitHandlers } from './submit.ts';
import { applicationsDb } from './tables.ts';
import { readUnsent } from './unsent.ts';

const column = (name: string) => `grants.application.${name}`;

/** Who is starting an application, as the round lets them. */
interface StartingApplicant {
  readonly kind: 'organisation' | 'individual';
  readonly organisationId: string | null;
  readonly hostOrganisationId: string | null;
}

/** The organisations the signed-in person is a current contact for. */
async function callerOrganisations(tx: Tx, userId: string): Promise<string[]> {
  const personId = await personIdForUser(tx, userId);
  return personId === null ? [] : (await organisationsOfContact(tx, personId)).map(({ id }) => id);
}

export function applicationHandlers(deps: ApplicationDependencies) {
  /**
   * Who applies to the round, checked against what the round lets in: one of
   * the caller's organisations, or the caller as themselves in a round for
   * individuals (#209), with a host organisation when the round asks for one.
   * Anything the caller may not use reads exactly as missing.
   */
  async function applicantFor(
    tx: Tx,
    roundId: string,
    personId: string,
    body: StartApplicationInput,
  ): Promise<StartingApplicant> {
    const entry = await entryOf(tx, roundId);
    if (entry.applicants === 'individuals') {
      if (body.organisationId !== undefined) throw deps.refuse(400, startRefusals.asYourself);
      const host = body.hostOrganisationId ?? null;
      if (host !== null && entry.host === 'none') throw deps.refuse(400, startRefusals.noHost);
      if (host === null && entry.host === 'required') {
        throw deps.refuse(400, entryMessages.hostRequired);
      }
      if (host !== null && !(await isCurrentContact(tx, personId, host))) throw deps.notFound();
      if (!(await acceptsApplication(tx, roundId, null))) throw deps.notFound();
      return { kind: 'individual', organisationId: null, hostOrganisationId: host };
    }
    const { organisationId } = body;
    if (organisationId === undefined) throw deps.refuse(400, startRefusals.organisation);
    if (body.hostOrganisationId !== undefined) throw deps.refuse(400, startRefusals.noHost);
    // An organisation the caller is no contact for reads exactly as a missing one.
    if (!(await isCurrentContact(tx, personId, organisationId))) throw deps.notFound();
    if (!(await acceptsApplication(tx, roundId, organisationId))) throw deps.notFound();
    // A round for invited organisations reads as missing to any other (#194).
    if (!(await invitedOf(tx, roundId, [organisationId])).has(organisationId)) {
      throw deps.notFound();
    }
    return { kind: 'organisation', organisationId, hostOrganisationId: null };
  }
  async function listOpenRounds({ tx, context }: ApplicationArgs<unknown>): Promise<OpenRoundList> {
    const rounds = await readOpenRounds(tx);
    // A round only invited organisations may enter shows only to their contacts (#194).
    const closed = await closedTo(
      tx,
      rounds.map(({ id }) => id),
      await callerOrganisations(tx, context.session.userId),
    );
    return { rounds: rounds.filter(({ id }) => !closed.has(id)) };
  }

  async function getOpenRound({
    tx,
    context,
    input,
  }: ApplicationArgs<RoundParams>): Promise<OpenRoundDetail> {
    const { roundId } = input.params;
    const round = await readOpenRound(tx, roundId);
    if (round === undefined) throw deps.notFound();
    const closed = await closedTo(
      tx,
      [roundId],
      await callerOrganisations(tx, context.session.userId),
    );
    if (closed.has(roundId)) throw deps.notFound();
    return round;
  }

  async function startApplication({
    tx,
    context,
    input,
  }: ApplicationArgs<RoundParams & { body: StartApplicationInput }>): Promise<Application> {
    const { roundId } = input.params;
    const { personId, created } = await ensurePersonForUser(tx, {
      userId: context.session.userId,
      email: await context.session.email(),
    });
    if (created) {
      await context.audit.record({
        action: 'party.person.created',
        entityId: personId,
        changes: { 'party.person.email': {}, 'party.person.user_id': {} },
      });
    }
    const applicant = await applicantFor(tx, roundId, personId, input.body);
    const until = await waitUntil(tx, roundId, applicant.organisationId ?? personId);
    if (until !== null) {
      const from = formatDay(until, undefined, await funderFormats(tx));
      throw deps.refuse(409, entryRefusals.tooSoon(from));
    }
    const form = await latestPublishedForm(tx, roundId);
    if (form === undefined) throw deps.notFound();

    const actor = context.membership.id;
    let id: string;
    try {
      ({ id } = await applicationsDb(tx)
        .insertInto('grants.application')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          round_id: roundId,
          form_version_id: form.id,
          applicant_person_id: personId,
          organisation_id: applicant.organisationId,
          applicant_kind: applicant.kind,
          host_organisation_id: applicant.hostOrganisationId,
          created_by: actor,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      // The applicant's application for this round was started first.
      if (!isDuplicate(error)) throw error;
      throw deps.refuse(
        409,
        applicant.kind === 'individual' ? refusals.existsOwn : refusals.exists,
      );
    }
    await context.audit.record({
      action: 'grants.application.created',
      entityId: id,
      changes: {
        [column('round_id')]: { before: null, after: roundId },
        [column('form_version_id')]: { before: null, after: form.id },
        [column('applicant_kind')]: { before: null, after: applicant.kind },
        ...(applicant.organisationId === null
          ? {}
          : { [column('organisation_id')]: { before: null, after: applicant.organisationId } }),
        ...(applicant.hostOrganisationId === null
          ? {}
          : {
              [column('host_organisation_id')]: {
                before: null,
                after: applicant.hostOrganisationId,
              },
            }),
        [column('status')]: { before: null, after: 'draft' },
      },
    });
    return ownApplication(tx, deps, context.session.userId, id);
  }

  async function listApplications({
    tx,
    context,
  }: ApplicationArgs<unknown>): Promise<ApplicationList> {
    return { applications: await readApplications(tx, context.session.userId) };
  }

  async function getApplication({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams>): Promise<Application> {
    const application = await ownApplication(
      tx,
      deps,
      context.session.userId,
      input.params.applicationId,
    );
    const unsent = await readUnsent(tx, application);
    return { ...application, ...(unsent === undefined ? {} : { unsent }) };
  }

  async function saveApplicationAnswers({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams & { body: SaveAnswersInput }>): Promise<AnswersSaved> {
    const application = await lockOwn(tx, deps, context.session.userId, input.params.applicationId);
    return (await saveDraft(tx, deps, context, application, input.body)).saved;
  }

  async function checkApplicationEligibility({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams>): Promise<Eligibility> {
    const application = await lockOwn(tx, deps, context.session.userId, input.params.applicationId);
    return checkDraftEligibility(tx, deps, context, application);
  }

  return {
    listOpenRounds,
    getOpenRound,
    startApplication,
    listApplications,
    getApplication,
    saveApplicationAnswers,
    checkApplicationEligibility,
    ...submitHandlers(deps),
  };
}
