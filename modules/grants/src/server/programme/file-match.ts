// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fitting the parts of a set-up file to the organisation that imports it. A
// name in the file is looked up in what the organisation has, with nothing
// written here. What can't be matched is left out and said so, in words for
// whoever imported the file, and never in a way that makes a flow looser: a
// rule or path that tests something missing goes, and a path whose reason
// for sign-off is missing always needs sign-off. Where a path goes, so does
// anything that would let its moves through without it.

import {
  savesToOf,
  measuresOf,
  type FormDefinition,
  type FormField,
} from '@pixel-scientists/domain/forms';
import type { CustomField } from '@pixel-scientists/domain/platform';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import type { Flow, FlowFile, ViewInput, ViewsFile } from '../../contracts/index.ts';
import { flowProblems } from '../flow/store.ts';
import type { NamedStage } from './file-read.ts';

/** What the importing organisation has, by the lower-case name or the key a file uses. */
export interface Here {
  readonly labels: ReadonlyMap<string, string>;
  readonly teams: ReadonlyMap<string, string>;
  readonly fields: readonly CustomField[];
  /** Members who may read applications, who can own one. */
  readonly readers: ReadonlySet<string>;
}

export const nameKey = (name: string): string => name.trim().toLocaleLowerCase(LANGUAGE);

type FlowPath = Flow['paths'][number];

const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;

export const quoted = (names: Iterable<string>): string =>
  listed([...new Set(names)].map((name) => `“${name}”`));

/** Whether a field here can stand for one in a file: the same kind, on the same records, with every choice. */
export const fieldFits = (here: CustomField, wanted: CustomField): boolean =>
  here.type === wanted.type &&
  wanted.records.every((record) => here.records.includes(record)) &&
  wanted.options.every(({ key }) => here.options.some((option) => option.key === key));

type SaveLink = NonNullable<ReturnType<typeof savesToOf>>;

/**
 * A form without its links to things this organisation doesn't have. The
 * question stays, and asks what it asked before.
 */
export function unlinked<T extends Pick<FormDefinition, 'sections'>>(
  form: T,
  keep: {
    readonly field: (link: SaveLink) => boolean;
    readonly indicator: (indicatorId: string) => boolean;
  },
): { readonly form: T; readonly fields: string[]; readonly indicators: string[] } {
  const fields: string[] = [];
  const indicators: string[] = [];
  const without = (field: FormField, key: 'savesTo' | 'measures') =>
    Object.fromEntries(Object.entries(field).filter(([name]) => name !== key)) as FormField;
  const sections = form.sections.map((section) => ({
    ...section,
    fields: section.fields.map((given) => {
      let field = given;
      const link = savesToOf(field);
      if (link !== undefined && !keep.field(link)) {
        if (field.type !== 'content') fields.push(field.label);
        field = without(field, 'savesTo');
      }
      const measures = measuresOf(field);
      if (measures !== undefined && !keep.indicator(measures.indicatorId)) {
        if (field.type !== 'content') indicators.push(field.label);
        field = without(field, 'measures');
      }
      return field;
    }),
  }));
  return { form: { ...form, sections }, fields, indicators };
}

/** A flow with this round's stages and this organisation's labels, teams and members, and what it lost. */
export function matchFlow(
  file: FlowFile,
  round: {
    readonly stages: readonly NamedStage[];
    readonly questions: ReadonlyMap<string, string>;
  },
  here: Here,
): { readonly flow: Flow; readonly leftOut: string[] } {
  const leftOut: string[] = [];
  // The contract has checked that the round has every stage the flow names.
  const stage = (name: string) => round.stages.find((each) => each.name === name)?.id ?? '';
  const known = {
    stages: new Set(round.stages.map(({ id }) => id)),
    questions: round.questions,
    fields: here.fields,
    members: here.readers,
    teams: new Set(here.teams.values()),
    labels: new Set(here.labels.values()),
  };
  const empty: Flow = { open: file.open, arrival: [], paths: [], actions: [], layout: {} };
  const fits = (part: Partial<Flow>) => flowProblems({ ...empty, ...part }, known).length === 0;

  const arrival = file.arrival.flatMap(({ when, to }, index): Flow['arrival'] => {
    const rule = { id: `rule_${String(index + 1)}`, when, to: stage(to) };
    if (fits({ arrival: [rule] })) return [rule];
    leftOut.push(
      `the rule that starts some submissions in “${to}”, which tests something you do not have`,
    );
    return [];
  });
  const lost: FlowPath[] = [];
  const fitting = file.paths.flatMap((path, index): { path: FlowPath; words: string }[] => {
    const from = path.from === null ? ('any' as const) : stage(path.from);
    const base = { ...path, id: `path_${String(index + 1)}`, from, to: stage(path.to) };
    const words = `the path from ${path.from === null ? 'any stage' : `“${path.from}”`} to “${path.to}”`;
    if (fits({ paths: [base] })) return [{ path: base, words }];
    const always = { ...base, signOff: 'always' as const, signOffWhen: [] };
    if (path.signOff === 'when' && fits({ paths: [always] })) {
      leftOut.push(`when ${words} needs sign-off, so it now always does`);
      return [{ path: always, words }];
    }
    leftOut.push(`${words}, which tests something you do not have`);
    lost.push(base);
    return [];
  });
  // Without its path, a move would go by a wider path to the same stage or, in
  // an open flow, by none, and so skip the conditions and the sign-off that
  // went with it. What would stand in goes too, and the flow is closed: the
  // move waits until staff draw its path again.
  const paths = fitting.flatMap(({ path, words }) => {
    const standsIn = lost.some(
      ({ from, to }) => path.to === to && (path.from === from || path.from === 'any'),
    );
    if (!standsIn) return [path];
    leftOut.push(`${words}, which would let a move skip what a path left out asks for`);
    return [];
  });
  const open = file.open && lost.length === 0;
  if (file.open && !open) {
    leftOut.push(
      'moves that have no path, which it allowed, so that none skips what a path left out asks for',
    );
  }
  const actions = file.actions.flatMap((action, index): Flow['actions'] => {
    const at = { id: `action_${String(index + 1)}`, stage: stage(action.stage) };
    const matched: Flow['actions'][number] =
      action.do === 'owner'
        ? { ...at, do: 'owner', member: action.colleague }
        : action.do === 'team'
          ? { ...at, do: 'team', team: here.teams.get(nameKey(action.team)) ?? '' }
          : action.do === 'label'
            ? { ...at, do: 'label', label: here.labels.get(nameKey(action.label)) ?? '' }
            : { ...at, do: 'field', key: action.key, value: action.value };
    if (fits({ actions: [matched] })) return [matched];
    const what = {
      owner: 'giving an owner who is not a member here',
      team: `sharing out among the team “${action.do === 'team' ? action.team : ''}”`,
      label: `adding the label “${action.do === 'label' ? action.label : ''}”`,
      field: 'setting a field you do not have',
    }[action.do];
    leftOut.push(`${what}, on arrival in “${action.stage}”`);
    return [];
  });
  return {
    flow: {
      open,
      arrival,
      paths,
      actions,
      layout: Object.fromEntries(
        file.layout.map(({ stage: name, x, y }) => [stage(name), { x, y }]),
      ),
    },
    leftOut,
  };
}

/** A name nothing in `taken` has: the same one, then with the programme's title, then with a number. */
export function freeName(name: string, title: string, taken: Set<string>, most: number): string {
  const ending = (words: string) => `${name.slice(0, Math.max(1, most - words.length))}${words}`;
  const short = ` (${title.slice(0, 40).trim()})`;
  let next = name;
  for (let count = 1; taken.has(nameKey(next)); count += 1) {
    next = ending(count === 1 ? short : ` ${String(count)}`);
  }
  taken.add(nameKey(next));
  return next;
}

/** A view of the new programme, or nothing where it filters by a label or an owner that is not here. */
export function matchView(
  { name, filter, sort, columns }: ViewsFile[number],
  programmeId: string,
  rounds: readonly { readonly id: string; readonly stages: readonly NamedStage[] }[],
  here: Here,
): ViewInput | undefined {
  const { round: at, stage: stageName, label, owner, ...kept } = filter;
  const round = at === undefined ? undefined : rounds[at];
  const stage = round?.stages.find((each) => each.name === stageName);
  const labelId = label === undefined ? undefined : here.labels.get(nameKey(label));
  if (label !== undefined && labelId === undefined) return undefined;
  if (typeof owner === 'string' && !here.readers.has(owner)) return undefined;
  return {
    name,
    filter: {
      ...kept,
      programmeId,
      ...(round === undefined ? {} : { roundId: round.id }),
      ...(stage === undefined ? {} : { stageId: stage.id }),
      ...(labelId === undefined ? {} : { labelId }),
      ...(owner === undefined ? {} : { ownerId: owner }),
    },
    sort,
    columns,
  };
}
