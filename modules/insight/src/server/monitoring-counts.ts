// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants' counts of one round, laid out for the suppression function (ADR
// 0032, rule 8). A column with few people in it hides a lot around it, so
// before anything is hidden, small columns are put together: outcomes other
// than an award become "other outcomes", and a stage is joined to the next.
// What is joined depends on the counts and the platform's own minimum group
// alone, never on the tenant's rule, so raising the rule does not cut the
// same people a second way.

import {
  disclosureFloor,
  NO_STAGE,
  OTHER_OUTCOMES,
  type MonitoringReport,
} from '../contracts/index.ts';
import type { MonitoringCounts } from './context.ts';
import type { JointCounts } from './suppress.ts';

type Round = Extract<MonitoringCounts, { status: 'counted' }>['rounds'][number];

export interface LaidOut {
  readonly counts: JointCounts;
  /** What each stage column is called. */
  readonly columnNames: MonitoringReport['columnNames'];
}

/** The outcomes in the order a table shows them. */
const OUTCOMES = ['accepted', 'waitlisted', 'declined', 'withdrawn'];
const smallest = disclosureFloor.minimumGroup;

/** Which column each outcome counts in. An award always has its own. */
function outcomeColumns(people: ReadonlyMap<string, number>): Map<string, string> {
  const present = OUTCOMES.filter((outcome) => people.has(outcome));
  const others = present
    .filter((outcome) => outcome !== 'accepted')
    .sort((a, b) => (people.get(a) ?? 0) - (people.get(b) ?? 0));
  const joined: string[] = [];
  let count = 0;
  for (const outcome of others) {
    const size = people.get(outcome) ?? 0;
    if (size >= smallest && (joined.length === 0 || count >= smallest)) break;
    joined.push(outcome);
    count += size;
  }
  return new Map(
    present.map((outcome) => [
      outcome,
      joined.length > 1 && joined.includes(outcome) ? OTHER_OUTCOMES : outcome,
    ]),
  );
}

/** Which column each stage counts in, in the round's order: a small one is joined to the next. */
function stageColumns(
  stages: readonly { readonly id: string; readonly name: string }[],
  people: ReadonlyMap<string, number>,
) {
  const runs: { readonly members: { id: string; name: string }[]; count: number }[] = [];
  for (const stage of stages) {
    const size = people.get(stage.id) ?? 0;
    if (size === 0) continue;
    const run = runs.at(-1);
    if (run === undefined || run.count >= smallest) {
      runs.push({ members: [{ ...stage }], count: size });
    } else {
      run.members.push({ ...stage });
      run.count += size;
    }
  }
  const last = runs.at(-1);
  const before = runs.at(-2);
  if (last !== undefined && before !== undefined && last.count < smallest) {
    before.members.push(...last.members);
    runs.pop();
  }
  const columnOf = new Map<string, string>();
  const names: { code: string; name: string }[] = [];
  for (const { members } of runs) {
    const [first] = members;
    const end = members.at(-1);
    if (first === undefined || end === undefined) continue;
    for (const { id } of members) columnOf.set(id, first.id);
    names.push({
      code: first.id,
      name: first.id === end.id ? first.name : `${first.name} to ${end.name}`,
    });
  }
  return { columnOf, names };
}

/** One question's counts, split by stage and outcome once the round is settled. */
export function layOut(round: Round | undefined, question: string): LaidOut {
  const options = round?.questions.find(({ fieldId }) => fieldId === question)?.options ?? [];
  const respondents = round?.responses ?? 0;
  if (round?.settled !== true || round.groups.length === 0) {
    return {
      counts: {
        groups: [{ stage: '', outcome: '' }],
        rows: options.map(({ value, count }) => ({ option: value, cells: [count] })),
        stages: [],
        outcomes: [],
        respondents,
      },
      columnNames: [],
    };
  }

  const byOutcome = new Map<string, number>();
  const byStage = new Map<string, number>();
  for (const [at, { stageId, outcome }] of round.groups.entries()) {
    const people = options.reduce((total, { cells }) => total + (cells[at] ?? 0), 0);
    const stage = stageId ?? NO_STAGE;
    byOutcome.set(outcome, (byOutcome.get(outcome) ?? 0) + people);
    byStage.set(stage, (byStage.get(stage) ?? 0) + people);
  }
  const outcomeOf = outcomeColumns(byOutcome);
  const { columnOf, names } = stageColumns(
    [{ id: NO_STAGE, name: 'No stage' }, ...round.stages],
    byStage,
  );

  // The groups again, with the joined columns' groups added together.
  const groups: { stage: string; outcome: string }[] = [];
  const target = round.groups.map(({ stageId, outcome }) => {
    const stage = columnOf.get(stageId ?? NO_STAGE);
    const column = outcomeOf.get(outcome);
    // A group nobody who answered this question is in.
    if (stage === undefined || column === undefined) return undefined;
    const at = groups.findIndex((group) => group.stage === stage && group.outcome === column);
    return at >= 0 ? at : groups.push({ stage, outcome: column }) - 1;
  });
  return {
    counts: {
      groups,
      rows: options.map(({ value, cells }) => {
        const added = groups.map(() => 0);
        for (const [from, count] of cells.entries()) {
          const at = target[from];
          if (at !== undefined) added[at] = (added[at] ?? 0) + count;
        }
        return { option: value, cells: added };
      }),
      stages: names.map(({ code }) => code),
      outcomes: [...OUTCOMES, OTHER_OUTCOMES].filter((code) =>
        [...outcomeOf.values()].includes(code),
      ),
      respondents,
    },
    columnNames: names,
  };
}
