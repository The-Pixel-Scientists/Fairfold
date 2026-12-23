// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's set-up as a file (contracts/programme/file.ts). Reading one
// gathers the programme's texts, its latest email templates and its newest
// rounds, as many as a file holds and the earliest first, each with its
// stages, rubrics and forms. Importing one runs the same handlers staff use
// one step at a time, in the request's single transaction: so every step
// writes its own configuration version and audit event, checks what it would
// check by hand, and a refusal at any step undoes the whole import. The new
// programme is a draft, and its application forms stay drafts for staff to
// check and publish. A monitoring form must be published to be chosen, so it
// is published, which opens nothing.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import type {
  FormVersion,
  Programme,
  ProgrammeFile,
  ProgrammeImport,
  RoundMonitoringForm,
  StageList,
} from '../../contracts/index.ts';
import type { FormDraftInput, RoundMonitoringFormInput } from '../../contracts/index.ts';
import type {
  EmailTemplates,
  EmailTemplatesInput,
  ProgrammeInput,
  Round,
  RoundInput,
  ReviewKindNameInput,
  RubricInput,
  StagesInput,
} from '../../contracts/index.ts';
import { MAX_FILE_ROUNDS, reviewKinds } from '../../contracts/index.ts';
import { definitionOf } from '../forms/read.ts';
import { formsDb } from '../forms/tables.ts';
import type { Args, GrantsDependencies, ProgrammeParams, RoundParams } from './context.ts';
import { readRounds, readStages, readTemplates, reviewKindNames } from './read.ts';
import { grantsDb, type Tx } from './tables.ts';

type Step<I, O> = (args: Args<I>) => Promise<O>;
type VersionParams = { readonly params: { readonly formVersionId: string } };

/** The handlers an import runs, as staff would run them. */
export interface ProgrammeFileSteps {
  readonly createProgramme: Step<{ body: ProgrammeInput }, Programme>;
  readonly setEmailTemplates: Step<ProgrammeParams & { body: EmailTemplatesInput }, EmailTemplates>;
  readonly createRound: Step<ProgrammeParams & { body: RoundInput }, Round>;
  readonly setStages: Step<RoundParams & { body: StagesInput }, StageList>;
  readonly setRubric: Step<{ params: { stageId: string }; body: RubricInput }, unknown>;
  readonly nameReviewKind: Step<{ body: ReviewKindNameInput }, unknown>;
  readonly createFormDraft: Step<RoundParams, FormVersion>;
  readonly saveFormDraft: Step<VersionParams & { body: FormDraftInput }, FormVersion>;
  readonly publishFormDraft: Step<VersionParams, FormVersion>;
  readonly setRoundMonitoringForm: Step<
    RoundParams & { body: RoundMonitoringFormInput },
    RoundMonitoringForm
  >;
}

/** A round's forms as the file holds them: the monitoring form, and the newest other. */
async function roundForms(tx: Tx, roundId: string) {
  const round = await formsDb(tx)
    .selectFrom('grants.round')
    .select('monitoring_form_version_id')
    .where('id', '=', roundId)
    .executeTakeFirst();
  const versions = await formsDb(tx)
    .selectFrom('grants.form_version')
    .select(['id', 'status', 'definition'])
    .where('round_id', '=', roundId)
    .orderBy('version', 'desc')
    .execute();
  const monitoringId = round?.monitoring_form_version_id ?? null;
  const others = versions.filter((version) => version.id !== monitoringId);
  const application =
    others.find((version) => version.status === 'published' && version.definition !== null) ??
    others.find((version) => version.status === 'draft' && version.definition !== null);
  const monitoring = versions.find((version) => version.id === monitoringId);
  return {
    applicationForm: application === undefined ? null : definitionOf(application.definition),
    monitoringForm: monitoring === undefined ? null : definitionOf(monitoring.definition),
  };
}

export function programmeFileHandlers(
  deps: Pick<GrantsDependencies, 'notFound'>,
  steps: ProgrammeFileSteps,
) {
  async function exportProgrammeFile({ tx, input }: Args<ProgrammeParams>): Promise<ProgrammeFile> {
    const { programmeId } = input.params;
    const programme = await grantsDb(tx)
      .selectFrom('grants.programme')
      .select(['title', 'summary', 'description'])
      .where('id', '=', programmeId)
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    const templates = await readTemplates(tx, programmeId);
    const template = ({ subject, body }: EmailTemplates['accepted']) => ({ subject, body });
    // The newest as many as a file holds: a fund that opens several rounds a
    // year has more after a few years. The earliest of them first, so an
    // import makes them in the order they were made.
    const rounds = (await readRounds(tx, programmeId)).slice(0, MAX_FILE_ROUNDS).reverse();
    return {
      format: 'programme-configuration',
      formatVersion: 1,
      programme,
      emailTemplates: {
        accepted: template(templates.accepted),
        waitlisted: template(templates.waitlisted),
        declined: template(templates.declined),
      },
      rounds: await Promise.all(
        rounds.map(async (round) => ({
          round: {
            title: round.title,
            opensAt: round.opensAt,
            closesAt: round.closesAt,
            budget: round.budget,
            awardMinimum: round.awardMinimum,
            awardMaximum: round.awardMaximum,
            latePolicy: round.latePolicy,
            reportDueSoonDays: round.reportDueSoonDays,
            reportEscalateAfterDays: round.reportEscalateAfterDays,
            budgetRequest: round.budgetRequest,
            countriesRequest: round.countriesRequest,
          },
          stages: (await readStages(tx, round.id)).map((stage) => ({
            name: stage.name,
            reviewKind: stage.reviewKind,
            criteria: stage.criteria.map(({ label, guidance, weight, scaleMin, scaleMax }) => ({
              label,
              guidance,
              weight,
              scaleMin,
              scaleMax,
            })),
            ...((stage.questions ?? []).length === 0
              ? {}
              : {
                  questions: (stage.questions ?? []).map(({ label, guidance, required }) => ({
                    label,
                    guidance,
                    required,
                  })),
                }),
            ...(stage.reviewKindName === undefined || stage.reviewKindName === null
              ? {}
              : { reviewKindName: stage.reviewKindName }),
          })),
          ...(await roundForms(tx, round.id)),
        })),
      ),
    };
  }

  async function importProgrammeFile({
    tx,
    context,
    input,
  }: Args<{ body: ProgrammeFile }>): Promise<ProgrammeImport> {
    const file = input.body;
    const run = <I, O>(step: Step<I, O>, stepInput: I) => step({ tx, context, input: stepInput });

    const programme = await run(steps.createProgramme, {
      body: { ...file.programme, status: 'draft' },
    });
    const programmeId = programme.id;
    await run(steps.setEmailTemplates, { params: { programmeId }, body: file.emailTemplates });

    for (const entry of file.rounds) {
      const round = await run(steps.createRound, { params: { programmeId }, body: entry.round });
      const roundId = round.id;
      const { stages } = await run(steps.setStages, {
        params: { roundId },
        body: { stages: entry.stages.map(({ name }) => ({ name })) },
      });
      for (const [index, stage] of stages.entries()) {
        const criteria = entry.stages[index]?.criteria ?? [];
        const questions = entry.stages[index]?.questions ?? [];
        const reviewKind = entry.stages[index]?.reviewKind ?? 'assessment';
        const kindName = entry.stages[index]?.reviewKindName;
        if (criteria.length === 0 && questions.length === 0 && reviewKind === 'assessment')
          continue;
        if (kindName !== undefined && !Object.hasOwn(reviewKinds, reviewKind)) {
          // The funder's own name wins where it already has one for this kind.
          const named = await reviewKindNames(tx);
          const taken = [...named.values()].some(
            (name) => name.toLocaleLowerCase(LANGUAGE) === kindName.toLocaleLowerCase(LANGUAGE),
          );
          if (!named.has(reviewKind) && !taken) {
            await run(steps.nameReviewKind, { body: { key: reviewKind, name: kindName } });
          }
        }
        await run(steps.setRubric, {
          params: { stageId: stage.id },
          body: {
            reviewKind,
            criteria: criteria.map(({ label, guidance, weight, scaleMin, scaleMax }) => ({
              label,
              guidance,
              weight,
              scaleMin,
              scaleMax,
            })),
            questions,
          },
        });
      }
      // The monitoring form first: a new draft may not start while another is open.
      if (entry.monitoringForm !== null) {
        const draft = await run(steps.createFormDraft, { params: { roundId } });
        const params = { formVersionId: draft.id };
        await run(steps.saveFormDraft, { params, body: { definition: entry.monitoringForm } });
        await run(steps.publishFormDraft, { params });
        await run(steps.setRoundMonitoringForm, {
          params: { roundId },
          body: { formVersionId: draft.id },
        });
      }
      if (entry.applicationForm !== null) {
        const draft = await run(steps.createFormDraft, { params: { roundId } });
        await run(steps.saveFormDraft, {
          params: { formVersionId: draft.id },
          body: { definition: entry.applicationForm },
        });
      }
    }
    return { id: programmeId, title: programme.title, rounds: file.rounds.length };
  }

  /** What a retried import answers: the programme it made, as it reads now. */
  async function readProgrammeImport(tx: Tx, programmeId: string): Promise<ProgrammeImport> {
    const programme = await grantsDb(tx)
      .selectFrom('grants.programme')
      .select('title')
      .where('id', '=', programmeId)
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    const rounds = await readRounds(tx, programmeId);
    return { id: programmeId, title: programme.title, rounds: rounds.length };
  }

  return { exportProgrammeFile, importProgrammeFile, readProgrammeImport };
}
