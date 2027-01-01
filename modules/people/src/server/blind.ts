// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who may not be told who a candidate is, and what they are shown instead
// (ADR 0077). A member who shortlists for a blind job is not told who its
// candidates are until the shortlisting has finished, whatever else they may
// do: not on the job, a candidate's page or a list, not by searching for a
// name, and not on a person's own record. A candidate who has gone on to an
// interview or an offer is named, because someone has to meet them.
//
// What is shown is worked out from the form's own rules: a question that
// says who someone is, a file, and any question the organisation chose to
// hide are gone with their labels, so nothing on the page says what was
// taken out.

import { projectedAnswers } from '@pixel-scientists/domain/api';
import { canSee, type Answers, type FormDefinition } from '@pixel-scientists/domain/forms';

import type { AnswersShown, StageKind } from '../contracts/index.ts';
import {
  peopleDb,
  unique,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';

/** The kinds of stage a blind panel meets candidates at, so is told who they are. */
export const MET: readonly StageKind[] = ['interview', 'offer', 'hired'];

/** The jobs whose candidates the caller is shortlisting blind now. */
export async function blindTo(
  tx: Tx,
  context: { readonly membership: Pick<PeopleContext['membership'], 'id'> },
): Promise<ReadonlySet<string>> {
  const rows = await peopleDb(tx)
    .selectFrom('people.panel_member as p')
    .innerJoin('people.vacancy as v', 'v.id', 'p.vacancy_id')
    .select('v.id')
    .where('p.membership_id', '=', context.membership.id)
    .where('p.sifts', '=', true)
    .where('v.blind', '=', true)
    .where('v.sift_finished_at', 'is', null)
    .where('v.status', '<>', 'cancelled')
    .execute();
  return new Set(rows.map((row) => row.id));
}

/** The jobs somebody has applied for, whatever became of it: its candidates are who they are up against. */
export async function appliedJobs(
  tx: Tx,
  personId: string | null,
): Promise<{ readonly vacancies: readonly string[]; readonly forms: ReadonlySet<string> }> {
  if (personId === null) return { vacancies: [], forms: new Set() };
  const rows = await peopleDb(tx)
    .selectFrom('people.candidate as c')
    .innerJoin('people.vacancy as v', 'v.id', 'c.vacancy_id')
    .select(['v.id', 'v.form_id'])
    .distinct()
    .where('c.person_id', '=', personId)
    .execute();
  return {
    vacancies: rows.map(({ id }) => id),
    forms: new Set(rows.flatMap(({ form_id }) => (form_id === null ? [] : [form_id]))),
  };
}

/** Whether a candidate is one the caller may not be told the name of. */
export const hiddenFrom = (
  blind: ReadonlySet<string>,
  candidate: { readonly vacancy_id: string; readonly kind: StageKind },
): boolean => blind.has(candidate.vacancy_id) && !MET.includes(candidate.kind);

/**
 * Answers to a job's form that the caller may not be told the sender of, by
 * response id: Forms shows the same answers, to whoever reads its responses.
 */
export async function blindResponses(tx: Tx, membershipId: string): Promise<ReadonlySet<string>> {
  const blind = await blindTo(tx, { membership: { id: membershipId } });
  if (blind.size === 0) return new Set();
  const rows = await peopleDb(tx)
    .selectFrom('people.candidate as c')
    .innerJoin('people.stage as s', 's.id', 'c.stage_id')
    .select('c.response_id')
    .where('c.vacancy_id', 'in', [...blind])
    .where('c.response_id', 'is not', null)
    .where('s.kind', 'not in', [...MET])
    .execute();
  return new Set(rows.flatMap(({ response_id }) => (response_id === null ? [] : [response_id])));
}

/**
 * The names the caller may be told, by application and never by person:
 * someone who is hidden in one job may be named in another, and a list
 * holding both must name them only once.
 */
export async function namesShown(
  deps: Pick<PeopleDependencies, 'people'>,
  tx: Tx,
  blind: ReadonlySet<string>,
  rows: readonly {
    readonly id: string;
    readonly person_id: string | null;
    readonly vacancy_id: string;
    readonly kind: StageKind;
  }[],
): Promise<ReadonlyMap<string, string>> {
  const shown = rows.flatMap((row) =>
    row.person_id === null || hiddenFrom(blind, row) ? [] : [{ id: row.id, person: row.person_id }],
  );
  const people = await deps.people(tx, unique(shown.map(({ person }) => person)));
  return new Map(
    shown.flatMap(({ id, person }) => {
      const name = people.get(person)?.name;
      return name === undefined || name === null ? [] : [[id, name] as const];
    }),
  );
}

/** The form with only the questions `keep` lets through, or null where it leaves none. */
function reduced(
  definition: FormDefinition,
  keep: (field: FormDefinition['sections'][number]['fields'][number]) => boolean,
): FormDefinition | null {
  const sections = definition.sections.flatMap((section) => {
    const fields = section.fields.filter(keep);
    return fields.length === 0 ? [] : [{ ...section, fields }];
  });
  return sections.length === 0 ? null : { sections };
}

const questions = (definition: FormDefinition | null): number =>
  definition?.sections.reduce((sum, section) => sum + section.fields.length, 0) ?? 0;

/** Whom a candidate's answers are shown to: staff, the panel, or a panel that is not told who they are. */
export type Reader = 'staff' | 'reviewer' | 'blind_reviewer';

/**
 * A candidate's answers as the reader may see them. The panel sees what the
 * form lets reviewers see, and a blind panel what it lets blind reviewers
 * see. `hidden` is what the organisation chose to hide while a job is
 * shortlisted. A question whose condition reads one that is gone goes as
 * well, since showing it would say how the hidden one was answered.
 */
export function shownAnswers(
  { definition, answers }: { readonly definition: FormDefinition; readonly answers: Answers },
  reader: Reader,
  hidden: readonly string[] = [],
): AnswersShown | null {
  const staff = reduced(definition, (field) => canSee(field, 'staff'));
  if (staff === null) return null;
  const gone = new Set(hidden);
  for (const field of staff.sections.flatMap((section) => section.fields)) {
    if (!canSee(field, reader)) gone.add(field.id);
  }
  for (let before = -1; before !== gone.size;) {
    before = gone.size;
    for (const section of staff.sections) {
      const whole = section.conditions.some(({ field }) => gone.has(field));
      for (const field of section.fields) {
        if (whole || field.conditions.some((condition) => gone.has(condition.field))) {
          gone.add(field.id);
        }
      }
    }
  }
  const shown = reduced(staff, (field) => !gone.has(field.id));
  if (shown === null) return null;
  return {
    definition: shown,
    answers: projectedAnswers(shown, answers, 'staff'),
    hidden: questions(staff) - questions(shown),
  };
}
