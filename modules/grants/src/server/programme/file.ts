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
//
// The parts that name something else, such as a label, a team or a
// colleague, are matched to what the organisation has (./file-match.ts).
// What has no match is left out, and the answer says so.

import { measuresOf, type FormDefinition } from '@pixel-scientists/domain/forms';
import type {
  CustomFieldValues,
  CustomValues,
  Permission,
} from '@pixel-scientists/domain/platform';

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import type {
  FormVersion,
  Label,
  LabelColour,
  LabelList,
  PoolAddInput,
  Programme,
  ProgrammeArea,
  ProgrammeAreaInput,
  ProgrammeTerms,
  ProgrammeTermsInput,
  ProgrammeCase,
  ProgrammeCaseInput,
  ProgrammeFile,
  ProgrammeImport,
  ReminderSetting,
  ReminderSettingAnswer,
  ReminderSettingInput,
  ReportForm,
  ReportFormInput,
  RoundEntryInput,
  RoundFlow,
  RoundMonitoringForm,
  SavedView,
  StageList,
  ViewInput,
  VoteBody,
} from '../../contracts/index.ts';
import type {
  Criterion,
  Flow,
  FormDraftInput,
  RoundMonitoringFormInput,
} from '../../contracts/index.ts';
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
import {
  MAX_FILE_REVIEWERS,
  MAX_FILE_ROUNDS,
  MAX_POOL_ADD,
  MAX_VIEW_NAME_LENGTH,
  reviewKinds,
} from '../../contracts/index.ts';
import { baseCurrency, tenantFields } from '../award/fields.ts';
import { readPool } from '../assessment/pool.ts';
import { flowTargets, latestQuestions } from '../flow/store.ts';
import { asksOnlyForTotals } from '../forms/application-form.ts';
import { definitionOf } from '../forms/read.ts';
import { formsDb } from '../forms/tables.ts';
import { parseView } from '../views/resolve.ts';
import { viewDb } from '../views/tables.ts';
import type { GrantsDependencies, ProgrammeParams, RoundParams } from './context.ts';
import {
  freeName,
  matchFlow,
  matchView,
  nameKey,
  quoted,
  unlinked,
  type Here,
} from './file-match.ts';
import {
  entryForFile,
  fieldsForFile,
  fieldValuesForFile,
  flowForFile,
  labelsForFile,
  labelsNamedIn,
  readNames,
  remindersForFile,
  viewsForFile,
  votesForFile,
  type NamedStage,
} from './file-read.ts';
import { settleFields, settleFieldValues, settleLabels, type FileContext } from './file-settle.ts';
import { readRounds, readStages, readTemplates, reviewKindNames } from './read.ts';
import { grantsDb, type Tx } from './tables.ts';

export interface FileArgs<I> {
  readonly tx: Tx;
  readonly context: FileContext;
  readonly input: I;
}
type Args<I> = FileArgs<I>;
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
  readonly setRoundEntry: Step<RoundParams & { body: RoundEntryInput }, unknown>;
  readonly getReportForm: Step<RoundParams, ReportForm>;
  readonly saveReportForm: Step<RoundParams & { body: ReportFormInput }, ReportForm>;
  readonly getRoundFlow: Step<RoundParams, RoundFlow>;
  readonly setRoundFlow: Step<RoundParams & { body: { flow: Flow | null } }, RoundFlow>;
  readonly getReminderSetting: Step<RoundParams, ReminderSettingAnswer>;
  readonly saveReminderSetting: Step<RoundParams & { body: ReminderSettingInput }, ReminderSetting>;
  readonly addReviewers: Step<RoundParams & { body: PoolAddInput }, unknown>;
  readonly listLabels: Step<object, LabelList>;
  readonly createLabel: Step<{ body: { name: string; colour: LabelColour | null } }, Label>;
  readonly createSavedView: Step<{ body: ViewInput }, SavedView>;
  readonly getProgrammeFields: Step<ProgrammeParams, CustomFieldValues>;
  readonly updateProgrammeFields: Step<
    ProgrammeParams & { body: { values: CustomValues } },
    CustomFieldValues
  >;
  readonly createVote: Step<RoundParams & { body: VoteBody }, unknown>;
  readonly getProgrammeArea: Step<ProgrammeParams, ProgrammeArea>;
  readonly saveProgrammeArea: Step<ProgrammeParams & { body: ProgrammeAreaInput }, unknown>;
  readonly getProgrammeTerms: Step<ProgrammeParams, ProgrammeTerms>;
  readonly saveProgrammeTerms: Step<ProgrammeParams & { body: ProgrammeTermsInput }, unknown>;
  readonly getProgrammeCase: Step<ProgrammeParams, ProgrammeCase>;
  readonly saveProgrammeCase: Step<ProgrammeParams & { body: ProgrammeCaseInput }, unknown>;
}

/** What the import reads of the platform, beside its steps. */
export type ProgrammeFileDependencies = Pick<
  GrantsDependencies,
  'notFound' | 'indicatorsHere' | 'addCustomFields'
> & {
  readonly membersWith: (tx: Tx, permission: Permission) => Promise<readonly string[]>;
};

/** Every stored view that still reads. */
async function storedViews(tx: Tx) {
  const rows = await viewDb(tx)
    .selectFrom('grants.saved_view')
    .select(['name', 'filter', 'sort', 'columns'])
    .orderBy((eb) => eb.fn('lower', ['name']))
    .orderBy('id')
    .execute();
  return rows.flatMap((row) => {
    const view = parseView(row);
    return view === undefined ? [] : [{ name: row.name, ...view }];
  });
}

/** Every indicator a form asks for. */
/** A criterion without its id, which means nothing outside its own rubric. */
const withoutId = ({
  label,
  guidance,
  weight,
  scaleMin,
  scaleMax,
  scoreWords,
}: Omit<Criterion, 'id'>): Omit<Criterion, 'id'> => ({
  label,
  guidance,
  weight,
  scaleMin,
  scaleMax,
  ...(scoreWords === undefined ? {} : { scoreWords }),
});

const measuredBy = (form: FormDefinition) =>
  form.sections.flatMap(({ fields }) =>
    fields.flatMap((field) => {
      const measures = measuresOf(field);
      return measures === undefined ? [] : [measures];
    }),
  );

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
  const others = versions.filter(({ id, definition }) => {
    const form = definitionOf(definition);
    return id !== monitoringId && (form === null || !asksOnlyForTotals(form));
  });
  const application =
    others.find((version) => version.status === 'published' && version.definition !== null) ??
    others.find((version) => version.status === 'draft' && version.definition !== null);
  const monitoring = versions.find((version) => version.id === monitoringId);
  return {
    applicationForm: application === undefined ? null : definitionOf(application.definition),
    monitoringForm: monitoring === undefined ? null : definitionOf(monitoring.definition),
  };
}

const ALREADY =
  'This file had been imported a moment before. Check the business case, who is invited, flow, reviewers, labels, fields and saved views, because any that did not fit were left out.';

export function programmeFileHandlers(deps: ProgrammeFileDependencies, steps: ProgrammeFileSteps) {
  /** A round's own report form, flow, reminders and reviewers; each left out where there is none. */
  async function roundParts(
    args: Omit<Args<unknown>, 'input'>,
    roundId: string,
    stages: readonly NamedStage[],
    names: Awaited<ReturnType<typeof readNames>>,
  ) {
    const input = { params: { roundId } };
    const { definition } = await steps.getReportForm({ ...args, input });
    const { flow } = await steps.getRoundFlow({ ...args, input });
    const { setting } = await steps.getReminderSetting({ ...args, input });
    // Who reviews is for those who choose reviewers to see.
    const { reviewers } = args.context.membership.permissions.has('grants.reviews.assign')
      ? await readPool(args.tx, roundId)
      : { reviewers: [] };
    // As a vote's own page, for those who read submissions.
    const votes = args.context.membership.permissions.has('grants.applications.read')
      ? await votesForFile(args.tx, roundId)
      : [];
    return {
      ...(definition === null ? {} : { reportForm: definition }),
      ...(flow === null ? {} : { flow: flowForFile(flow, stages, names) }),
      ...(setting === null ? {} : { reminders: remindersForFile(setting) }),
      ...(reviewers.length === 0
        ? {}
        : {
            reviewers: reviewers
              .map(({ membershipId }) => membershipId)
              .sort()
              .slice(0, MAX_FILE_REVIEWERS),
          }),
      ...(votes.length === 0 ? {} : { votes }),
    };
  }

  /** The business case, or nothing where none is written. */
  async function caseForFile(
    args: Omit<Args<unknown>, 'input'>,
    programmeId: string,
  ): Promise<ProgrammeFile['case']> {
    const written = await steps.getProgrammeCase({ ...args, input: { params: { programmeId } } });
    if (written.status === 'none') return undefined;
    const { activity, need, strategicFit, outcomes, indicators, risks, budgetMinor } = written;
    return {
      activity,
      need,
      strategicFit,
      outcomes,
      indicators,
      risks,
      budgetMinor,
      sponsorId: written.sponsor?.membershipId ?? null,
      budgetHolderId: written.budgetHolder?.membershipId ?? null,
    };
  }

  /** Saves the file's business case as a draft, and says who it could not name in it. */
  async function bringCase(
    { tx, context }: Omit<Args<unknown>, 'input'>,
    { case: written }: ProgrammeFile,
    programmeId: string,
  ): Promise<string[]> {
    if (written === undefined) return [];
    const staff = new Set(await deps.membersWith(tx, 'grants.programmes.manage'));
    const here = (id: string | null) => (id !== null && staff.has(id) ? id : null);
    const sponsorId = here(written.sponsorId);
    const budgetHolderId = here(written.budgetHolderId);
    await steps.saveProgrammeCase({
      tx,
      context,
      input: {
        params: { programmeId },
        body: { ...written, sponsorId, budgetHolderId, boardDecisionId: null },
      },
    });
    const missing = [
      ...(sponsorId === written.sponsorId ? [] : ['sponsor']),
      ...(budgetHolderId === written.budgetHolderId ? [] : ['budget holder']),
    ];
    return missing.length === 0
      ? []
      : [`The business case’s ${missing.join(' and ')}, who cannot manage programmes here.`];
  }

  async function exportProgrammeFile({
    tx,
    context,
    input,
  }: Args<
    ProgrammeParams & { query: { case?: boolean; values?: boolean } }
  >): Promise<ProgrammeFile> {
    const { programmeId } = input.params;
    const programme = await grantsDb(tx)
      .selectFrom('grants.programme')
      .select(['title', 'summary', 'description', 'kind'])
      .where('id', '=', programmeId)
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    const templates = await readTemplates(tx, programmeId);
    const template = ({ subject, body }: EmailTemplates['accepted']) => ({ subject, body });
    // The newest as many as a file holds: a fund that opens several rounds a
    // year has more after a few years. The earliest of them first, so an
    // import makes them in the order they were made.
    const rounds = (await readRounds(tx, programmeId)).slice(0, MAX_FILE_ROUNDS).reverse();
    const names = await readNames(tx);
    const placed: { id: string; stages: readonly NamedStage[] }[] = [];
    const entries: ProgrammeFile['rounds'] = [];
    for (const round of rounds) {
      const stages = await readStages(tx, round.id);
      placed.push({ id: round.id, stages });
      entries.push({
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
        stages: stages.map((stage) => ({
          name: stage.name,
          reviewKind: stage.reviewKind,
          criteria: stage.criteria.map(withoutId),
          ...((stage.questions ?? []).length === 0
            ? {}
            : {
                questions: (stage.questions ?? []).map(({ label, guidance, required }) => ({
                  label,
                  guidance,
                  required,
                })),
              }),
          ...(stage.reviewsDueOn === null ? {} : { reviewsDueOn: stage.reviewsDueOn }),
          ...(stage.reviewKindName === undefined || stage.reviewKindName === null
            ? {}
            : { reviewKindName: stage.reviewKindName }),
        })),
        entry: await entryForFile(tx, round.id, rounds),
        ...(await roundForms(tx, round.id)),
        ...(await roundParts({ tx, context }, round.id, stages, names)),
      });
    }
    const views = context.membership.permissions.has('grants.applications.read')
      ? viewsForFile(await storedViews(tx), programmeId, placed, names)
      : [];
    const written =
      input.query.case === true ? await caseForFile({ tx, context }, programmeId) : undefined;
    const { terms } = await steps.getProgrammeTerms({
      tx,
      context,
      input: { params: { programmeId } },
    });
    const { words, postcodes } = await steps.getProgrammeArea({
      tx,
      context,
      input: { params: { programmeId } },
    });
    const flows = entries.map(({ flow }) => flow);
    const labels = await labelsForFile(tx, programmeId, labelsNamedIn(flows, views));
    const fields = fieldsForFile(
      await tenantFields(tx),
      entries.flatMap((entry) => [entry.applicationForm, entry.monitoringForm, entry.reportForm]),
      flows,
    );
    const held =
      input.query.values === true
        ? await steps.getProgrammeFields({ tx, context, input: { params: { programmeId } } })
        : undefined;
    const values = held === undefined ? {} : fieldValuesForFile(held.fields, held.values);
    return {
      format: 'programme-configuration',
      formatVersion: 1,
      programme,
      emailTemplates: {
        accepted: template(templates.accepted),
        waitlisted: template(templates.waitlisted),
        declined: template(templates.declined),
      },
      ...(words === '' ? {} : { area: { words, postcodes } }),
      ...(terms === '' ? {} : { terms }),
      ...(written === undefined ? {} : { case: written }),
      rounds: entries,
      ...(labels.length === 0 ? {} : { labels }),
      ...(fields.length === 0 ? {} : { fields }),
      ...(held === undefined || Object.keys(values).length === 0
        ? {}
        : { fieldValues: { currency: held.currency, values } }),
      ...(views.length === 0 ? {} : { views }),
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

    if (file.terms !== undefined) {
      await run(steps.saveProgrammeTerms, { params: { programmeId }, body: { terms: file.terms } });
    }
    if (file.area !== undefined) {
      await run(steps.saveProgrammeArea, { params: { programmeId }, body: file.area });
    }

    const { permissions } = context.membership;
    const labelled = await settleLabels(
      file.labels ?? [],
      (await run(steps.listLabels, {})).labels,
      (body) => run(steps.createLabel, { body }),
    );
    const settled = await settleFields(deps, { tx, context }, file.fields ?? []);
    const { values, leftOut: unfilled } = settleFieldValues(
      file,
      settled.fields,
      await baseCurrency(tx),
    );
    if (Object.keys(values).length > 0) {
      await run(steps.updateProgrammeFields, { params: { programmeId }, body: { values } });
    }
    const readers = await deps.membersWith(tx, 'grants.applications.read');
    const targets = await flowTargets(tx, readers);
    const here: Here = {
      labels: labelled.labels,
      teams: new Map(targets.teams.map(({ id, name }) => [nameKey(name), id])),
      fields: settled.fields,
      readers: targets.readers,
    };
    const leftOut = [
      ...labelled.leftOut,
      ...settled.leftOut,
      ...unfilled,
      ...(await bringCase({ tx, context }, file, programmeId)),
    ];
    const placed: { id: string; stages: readonly NamedStage[] }[] = [];
    /** A form with no link to a field or an indicator that is not here. */
    const own = (
      form: NonNullable<ProgrammeFile['rounds'][number]['applicationForm']>,
      roundTitle: string,
      indicators: ReadonlySet<string> = new Set(),
    ) => {
      const fitted = unlinked(form, {
        field: settled.takes,
        indicator: (id) => indicators.has(id),
      });
      if (fitted.fields.length > 0) {
        leftOut.push(
          `“${roundTitle}”: the field each of these questions saves its answer to: ${quoted(fitted.fields)}.`,
        );
      }
      return fitted;
    };

    for (const entry of file.rounds) {
      const round = await run(steps.createRound, { params: { programmeId }, body: entry.round });
      const roundId = round.id;
      const { stages } = await run(steps.setStages, {
        params: { roundId },
        body: { stages: entry.stages.map(({ name }) => ({ name })) },
      });
      placed.push({ id: roundId, stages });
      for (const [index, stage] of stages.entries()) {
        const criteria = entry.stages[index]?.criteria ?? [];
        const questions = entry.stages[index]?.questions ?? [];
        const reviewKind = entry.stages[index]?.reviewKind ?? 'assessment';
        const kindName = entry.stages[index]?.reviewKindName;
        const reviewsDueOn = entry.stages[index]?.reviewsDueOn ?? null;
        if (
          criteria.length === 0 &&
          questions.length === 0 &&
          reviewKind === 'assessment' &&
          reviewsDueOn === null
        )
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
            criteria: criteria.map(withoutId),
            questions,
            ...(reviewsDueOn === null ? {} : { reviewsDueOn }),
          },
        });
      }
      // The monitoring form first: a new draft may not start while another is open.
      if (entry.monitoringForm !== null) {
        const draft = await run(steps.createFormDraft, { params: { roundId } });
        const params = { formVersionId: draft.id };
        await run(steps.saveFormDraft, {
          params,
          body: { definition: own(entry.monitoringForm, round.title).form },
        });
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
          body: { definition: own(entry.applicationForm, round.title).form },
        });
      }
      if (entry.reportForm !== undefined && entry.reportForm !== null) {
        const asked = measuredBy(entry.reportForm);
        const { form, indicators } = own(
          entry.reportForm,
          round.title,
          asked.length === 0 ? undefined : await deps.indicatorsHere?.(tx, asked),
        );
        if (indicators.length > 0) {
          leftOut.push(
            `“${round.title}”: the indicator each of these report questions measures: ${quoted(indicators)}.`,
          );
        }
        await run(steps.saveReportForm, { params: { roundId }, body: { definition: form } });
      }
      if (entry.reminders !== undefined) {
        await run(steps.saveReminderSetting, { params: { roundId }, body: entry.reminders });
      }
      // After the application form, whose questions its conditions read.
      if (entry.flow !== undefined) {
        const questions = await latestQuestions(tx, roundId);
        const matched = matchFlow(
          entry.flow,
          { stages, questions: new Map(questions.map(({ id, type }) => [id, type])) },
          here,
        );
        await run(steps.setRoundFlow, { params: { roundId }, body: { flow: matched.flow } });
        leftOut.push(
          ...new Set(matched.leftOut.map((what) => `The flow of “${round.title}”: ${what}.`)),
        );
      }
      // Each vote waits, as a draft, for a ballot and for staff to set it.
      for (const body of entry.votes ?? []) {
        await run(steps.createVote, { params: { roundId }, body });
      }
      if (entry.reviewers !== undefined && entry.reviewers.length > 0) {
        const wanted = [...new Set(entry.reviewers)];
        const canReview = new Set(await deps.membersWith(tx, 'grants.reviews.score'));
        const found = permissions.has('grants.reviews.assign')
          ? wanted.filter((id) => canReview.has(id))
          : [];
        for (let at = 0; at < found.length; at += MAX_POOL_ADD) {
          const membershipIds = found.slice(at, at + MAX_POOL_ADD);
          await run(steps.addReviewers, { params: { roundId }, body: { membershipIds } });
        }
        const missing = wanted.length - found.length;
        if (missing > 0) {
          const people = missing === 1 ? '1 reviewer' : `${String(missing)} reviewers`;
          leftOut.push(
            permissions.has('grants.reviews.assign')
              ? `“${round.title}”: ${people} who cannot review here.`
              : `“${round.title}”: ${people}, because you cannot choose reviewers.`,
          );
        }
      }
    }
    // After every round is made, as one can be fed by another later in the file.
    for (const [index, { entry, round }] of file.rounds.entries()) {
      const roundId = placed[index]?.id;
      if (entry === undefined || roundId === undefined) continue;
      const { interestRound, ...rules } = entry;
      const from = interestRound === null ? undefined : placed[interestRound]?.id;
      await run(steps.setRoundEntry, {
        params: { roundId },
        body: { ...rules, interestRoundId: from ?? null },
      });
      if (entry.access === 'invited') {
        leftOut.push(
          `“${round.title}”: the organisations invited to apply. The round is still for invited organisations only, so invite them again.`,
        );
      }
    }
    leftOut.push(...(await bringViews({ tx, context }, file, programme, placed, here)));
    return { id: programmeId, title: programme.title, rounds: file.rounds.length, leftOut };
  }

  /** Saves the file's views for the new programme, and says which it could not. */
  async function bringViews(
    { tx, context }: Omit<Args<unknown>, 'input'>,
    { views = [] }: ProgrammeFile,
    programme: Programme,
    rounds: readonly { id: string; stages: readonly NamedStage[] }[],
    here: Here,
  ): Promise<string[]> {
    if (views.length === 0) return [];
    if (!context.membership.permissions.has('grants.applications.read')) {
      return [
        `Saved views, because you cannot read submissions: ${quoted(views.map(({ name }) => name))}.`,
      ];
    }
    const taken = new Set((await storedViews(tx)).map(({ name }) => nameKey(name)));
    const missed: string[] = [];
    for (const view of views) {
      const body = matchView(view, programme.id, rounds, here);
      if (body === undefined) missed.push(view.name);
      else {
        const name = freeName(body.name, programme.title, taken, MAX_VIEW_NAME_LENGTH);
        await steps.createSavedView({ tx, context, input: { body: { ...body, name } } });
      }
    }
    return missed.length === 0
      ? []
      : [`Saved views that look for a label or a person you do not have: ${quoted(missed)}.`];
  }

  /**
   * What a retried import answers: the programme it made, as it reads now.
   * What the first try left out was not kept, so where the file had parts
   * that can be left out the answer says to check.
   */
  async function readProgrammeImport(
    tx: Tx,
    programmeId: string,
    file: ProgrammeFile,
  ): Promise<ProgrammeImport> {
    const programme = await grantsDb(tx)
      .selectFrom('grants.programme')
      .select('title')
      .where('id', '=', programmeId)
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    const rounds = await readRounds(tx, programmeId);
    const partial =
      [file.labels, file.fields, file.fieldValues, file.views, file.case].some(
        (part) => part !== undefined,
      ) ||
      file.rounds.some(
        ({ flow, reviewers, entry }) =>
          flow !== undefined || reviewers !== undefined || entry?.access === 'invited',
      );
    return {
      id: programmeId,
      title: programme.title,
      rounds: rounds.length,
      leftOut: partial ? [ALREADY] : [],
    };
  }

  return { exportProgrammeFile, importProgrammeFile, readProgrammeImport };
}
