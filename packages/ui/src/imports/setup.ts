// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the first step of any import offers (ADR 0067): the systems a funder
// brings data from, the matchings saved for that kind of file, and the
// funder's own fields. A member who may run the import but not open Bring
// data in gets none of it, and the import works as it does without.

import { call } from '@pixel-scientists/domain/api';
import {
  headingAt,
  importRoutes,
  type ImportKind,
  type ImportMatching,
  type ImportMatchingInput,
  type ImportSetup,
} from '@pixel-scientists/domain/platform';

import { useLoad } from '../data/useLoad.tsx';
import { useCan } from '../session/SessionProvider.tsx';

const NOTHING: ImportSetup = { sources: [], matchings: [], fields: [] };

const load = async (kind: ImportKind | null) => ({
  kind,
  setup: kind === null ? NOTHING : await call(importRoutes.getImportSetup, { query: { kind } }),
});

export interface ImportSetupState {
  /** Whether the member may name systems and save matchings. */
  readonly allowed: boolean;
  /** Why the systems and matchings could not be read, or null. */
  readonly problem: string | null;
  readonly retry: () => void;
  readonly setup: ImportSetup;
}

export function useImportSetup(kind: ImportKind): ImportSetupState {
  const allowed = useCan('platform.imports.use');
  const { state, retry } = useLoad(load, allowed ? kind : null);
  return {
    allowed,
    problem: state.status === 'failed' ? state.message : null,
    retry,
    // Until the next kind is read, the last one's matchings are not offered for it.
    setup: state.status === 'ready' && state.value.kind === kind ? state.value.setup : NOTHING,
  };
}

/** The saved matching that fits a file: every column it names is there, and it names the most. */
export function fittingMatching(
  matchings: readonly ImportMatching[],
  headings: readonly string[],
): ImportMatching | null {
  const fits = matchings.filter(({ columns }) =>
    columns.every(({ heading }) => headingAt(headings, heading) !== -1),
  );
  return fits.toSorted((a, b) => b.columns.length - a.columns.length)[0] ?? null;
}

/** Where the file came from: no system, one that is named, or a new name to add. */
export interface SourceChoice {
  readonly id: string | null;
  /** The new system's name, while it is being added. */
  readonly adding: string | null;
}

export const noSource: SourceChoice = { id: null, adding: null };

/** The id of the chosen system, naming a new one first. */
export async function sourceIdOf(
  choice: SourceChoice,
  onAdded: (next: SourceChoice) => void,
): Promise<string | null> {
  if (choice.adding === null) return choice.id;
  const added = await call(
    importRoutes.addImportSource,
    { body: { name: choice.adding } },
    { idempotencyKey: crypto.randomUUID() },
  );
  // Kept as chosen, so sending the form again does not name it twice.
  onAdded({ id: added.id, adding: null });
  return added.id;
}

export const saveMatching = (body: ImportMatchingInput) =>
  call(importRoutes.saveImportMatching, { body });
