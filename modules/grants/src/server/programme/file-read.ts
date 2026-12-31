// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a set-up file (contracts/programme/file-parts.ts) says about a
// programme's flows, reminders, reviewers, labels, fields and views: each
// stage, label, field and team by its name or key. A view that is about one
// applicant, or that searches for one, stays behind, because a file that can
// travel holds nothing about them.

import { questionsOf, savesToOf, type FormDefinition } from '@pixel-scientists/domain/forms';
import type { CustomField, CustomValues } from '@pixel-scientists/domain/platform';

import {
  MAX_FILE_LABELS,
  MAX_FILE_VIEWS,
  MAX_FILE_VOTES,
  voteInputSchema,
} from '../../contracts/index.ts';
import type {
  Flow,
  FlowFile,
  LabelsFile,
  ProgrammeFile,
  ReminderSetting,
  RemindersFile,
  SavedView,
  ViewsFile,
  VotesFile,
} from '../../contracts/index.ts';
import { triageDb } from '../triage/tables.ts';
import { voteDb } from '../votes/tables.ts';
import { entryOf } from './entry.ts';
import type { Tx } from './tables.ts';
import { localAt } from './time.ts';

export interface NamedStage {
  readonly id: string;
  readonly name: string;
}

export interface Names {
  readonly labels: ReadonlyMap<string, string>;
  readonly teams: ReadonlyMap<string, string>;
}

/** The names of every label that can still be given, and of every team that has not been archived. */
export async function readNames(tx: Tx): Promise<Names> {
  const db = tx.$extendTables<{
    'grants.label': { id: string; name: string; archived: boolean };
    'app.team': { id: string; name: string; archived_at: Date | null };
  }>();
  const labels = await db
    .selectFrom('grants.label')
    .select(['id', 'name'])
    .where('archived', '=', false)
    .execute();
  const teams = await db
    .selectFrom('app.team')
    .select(['id', 'name'])
    .where('archived_at', 'is', null)
    .execute();
  const byId = (rows: readonly NamedStage[]) => new Map(rows.map(({ id, name }) => [id, name]));
  return { labels: byId(labels), teams: byId(teams) };
}

/** A flow by name. A step that names something since archived or removed does nothing now, so it stays behind. */
export function flowForFile(flow: Flow, stages: readonly NamedStage[], names: Names): FlowFile {
  const stage = new Map(stages.map(({ id, name }) => [id, name]));
  const known = <T>(items: readonly (T | undefined)[]) =>
    items.filter((item) => item !== undefined);
  return {
    open: flow.open,
    arrival: known(
      flow.arrival.map(({ when, to }) => {
        const name = stage.get(to);
        return name === undefined ? undefined : { when, to: name };
      }),
    ),
    paths: known(
      flow.paths.map(({ from, to, label, when, signOff, signOffWhen }) => {
        const start = from === 'any' ? null : stage.get(from);
        const end = stage.get(to);
        return start === undefined || end === undefined
          ? undefined
          : { from: start, to: end, label, when, signOff, signOffWhen };
      }),
    ),
    actions: known(
      flow.actions.map((action): FlowFile['actions'][number] | undefined => {
        const name = stage.get(action.stage);
        if (name === undefined) return undefined;
        if (action.do === 'owner') return { stage: name, do: 'owner', colleague: action.member };
        if (action.do === 'field') {
          return { stage: name, do: 'field', key: action.key, value: action.value };
        }
        if (action.do === 'team') {
          const team = names.teams.get(action.team);
          return team === undefined ? undefined : { stage: name, do: 'team', team };
        }
        const label = names.labels.get(action.label);
        return label === undefined ? undefined : { stage: name, do: 'label', label };
      }),
    ),
    layout: stages.flatMap(({ id, name }) => {
      const place = flow.layout[id];
      return place === undefined ? [] : [{ stage: name, ...place }];
    }),
  };
}

/**
 * Who can apply to a round, with the round that feeds it by its place among
 * the file's. Who was invited stays behind, because a file names nobody.
 */
export async function entryForFile(
  tx: Tx,
  roundId: string,
  rounds: readonly { readonly id: string }[],
): Promise<NonNullable<ProgrammeFile['rounds'][number]['entry']>> {
  const { interestRoundId, ...rules } = await entryOf(tx, roundId);
  const from = rounds.findIndex(({ id }) => id === interestRoundId);
  return { ...rules, interestRound: from === -1 ? null : from };
}

/**
 * A round's community votes as they were set up, the earliest first; one that
 * was cancelled stays behind. So does one closed in the minute it opened,
 * whose times no longer make a vote.
 */
export async function votesForFile(tx: Tx, roundId: string): Promise<VotesFile> {
  const votes = await voteDb(tx)
    .selectFrom('grants.vote')
    .selectAll()
    .where('round_id', '=', roundId)
    .where('status', '!=', 'cancelled')
    .orderBy('opens_at')
    .orderBy('id')
    .limit(MAX_FILE_VOTES)
    .execute();
  return votes.flatMap((vote) => {
    const { success, data } = voteInputSchema.safeParse({
      title: vote.title,
      introduction: vote.introduction,
      eligibility: vote.eligibility,
      kind: vote.kind,
      maxChoices: vote.max_choices,
      budgetMinor: vote.budget_minor === null ? null : Number(vote.budget_minor),
      opensAt: localAt(vote.timezone, vote.opens_at),
      closesAt: localAt(vote.timezone, vote.closes_at),
      signUp: vote.sign_up,
      postcodeAreas: vote.postcode_areas,
      keepVotersDays: vote.keep_voters_days,
    });
    return success ? [data] : [];
  });
}

/** A round's reminders with the words each sends, or the shipped words where it has none of its own. */
export function remindersForFile(setting: ReminderSetting): RemindersFile {
  const words = <T extends { enabled: boolean; templateId: string | null; email: object }>({
    templateId,
    email,
    ...rest
  }: T) => ({
    ...rest,
    templateId: null,
    // One that is on always says what it sends, even where that is the shipped words.
    ...(templateId === null && !rest.enabled ? {} : { email }),
  });
  return {
    draft: words(setting.draft),
    review: words(setting.review),
    opening: words(setting.opening),
    report: words(setting.report),
    escalation: words(setting.escalation),
  } as RemindersFile;
}

/** The programme's views, each stage and round by its place in the file. */
export function viewsForFile(
  views: readonly Pick<SavedView, 'name' | 'filter' | 'sort' | 'columns'>[],
  programmeId: string,
  rounds: readonly { readonly id: string; readonly stages: readonly NamedStage[] }[],
  names: Names,
): ViewsFile {
  const kept = views.flatMap(({ name, filter, sort, columns }) => {
    const { programmeId: of, roundId, stageId, labelId, ownerId, q, ...rest } = filter;
    const { organisationId, applicantPersonId, ...others } = rest;
    if ((q ?? '') !== '' || organisationId !== undefined || applicantPersonId !== undefined) {
      return [];
    }
    if (of !== undefined && of !== programmeId) return [];
    if (of === undefined && roundId === undefined && stageId === undefined) return [];
    const round = rounds.findIndex(
      ({ id, stages }) =>
        (roundId === undefined || id === roundId) &&
        (stageId === undefined || stages.some((stage) => stage.id === stageId)),
    );
    const one = roundId !== undefined || stageId !== undefined;
    if (one && round === -1) return [];
    const stage = rounds[round]?.stages.find(({ id }) => id === stageId)?.name;
    const label = labelId === undefined ? undefined : names.labels.get(labelId);
    if (labelId !== undefined && label === undefined) return [];
    return [
      {
        name,
        filter: {
          ...(one ? { round } : {}),
          ...(stage === undefined ? {} : { stage }),
          ...others,
          ...(label === undefined ? {} : { label }),
          ...(ownerId === undefined ? {} : { owner: ownerId }),
        },
        sort,
        columns,
      },
    ];
  });
  return kept.slice(0, MAX_FILE_VIEWS);
}

/** As many labels as a file holds. Those its flows and views name come first, as they need them. */
export function labelsThatFit(labels: LabelsFile, named: ReadonlySet<string>): LabelsFile {
  if (labels.length <= MAX_FILE_LABELS) return labels;
  const needed = labels.filter(({ name }) => named.has(name));
  const others = labels.filter(({ name }) => !named.has(name));
  return [...needed, ...others].slice(0, MAX_FILE_LABELS);
}

/** The labels on the programme's submissions, and those its flows and views name, by name. */
export async function labelsForFile(
  tx: Tx,
  programmeId: string,
  named: ReadonlySet<string>,
): Promise<LabelsFile> {
  const db = triageDb(tx).$extendTables<{
    'grants.round': { id: string; programme_id: string };
    'grants.application': { id: string; round_id: string; status: string };
  }>();
  const used = await db
    .selectFrom('grants.application_label as al')
    .innerJoin('grants.application as a', 'a.id', 'al.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select('al.label_id')
    .distinct()
    .where('r.programme_id', '=', programmeId)
    .execute();
  const ids = new Set(used.map(({ label_id }) => label_id));
  const rows = await db
    .selectFrom('grants.label')
    .select(['id', 'name', 'colour'])
    .where('archived', '=', false)
    .orderBy((eb) => eb.fn('lower', ['name']))
    .execute();
  const labels = rows
    .filter(({ id, name }) => ids.has(id) || named.has(name))
    .map(({ name, colour }) => ({ name, colour }));
  return labelsThatFit(labels, named);
}

/** The names of the labels that flows and views in a file use. */
export const labelsNamedIn = (
  flows: readonly (FlowFile | undefined)[],
  views: ViewsFile,
): Set<string> =>
  new Set([
    ...flows.flatMap((flow) =>
      (flow?.actions ?? []).flatMap((action) => (action.do === 'label' ? [action.label] : [])),
    ),
    ...views.flatMap(({ filter }) => (filter.label === undefined ? [] : [filter.label])),
  ]);

/** What a programme holds in the funder's own fields, without an address or a number that reaches a person. */
export function fieldValuesForFile(
  fields: readonly CustomField[],
  values: CustomValues,
): CustomValues {
  return Object.fromEntries(
    fields.flatMap(({ key, type }) => {
      const value = values[key];
      const travels = type !== 'email' && type !== 'phone';
      return travels && value !== undefined && value !== null ? [[key, value]] : [];
    }),
  );
}

/** The fields a submission or a programme shows, and any other that a form saves to or a flow reads. */
export function fieldsForFile(
  fields: readonly CustomField[],
  forms: readonly (FormDefinition | null | undefined)[],
  flows: readonly (FlowFile | undefined)[],
): CustomField[] {
  const used = new Set([
    ...forms.flatMap((form) =>
      form === null || form === undefined
        ? []
        : questionsOf(form).flatMap((question) => savesToOf(question)?.key ?? []),
    ),
    ...flows.flatMap((flow) =>
      [
        ...(flow?.arrival ?? []).flatMap(({ when }) => when),
        ...(flow?.paths ?? []).flatMap(({ when, signOffWhen }) => [...when, ...signOffWhen]),
      ].flatMap(({ source, ref }) => (source.endsWith('_field') ? [ref] : [])),
    ),
  ]);
  return fields.filter(
    ({ key, records }) =>
      used.has(key) || records.includes('grant') || records.includes('programme'),
  );
}
