// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own organisation fields a segment can filter by (#180), with
// each choice as a filter's value, loaded only when a filter needs them.

import { call } from '@pixel-scientists/domain/api';
import { useLoad } from '@pixel-scientists/ui';

import { listOwnFieldFilters } from '../../contracts/index.ts';
import type { OwnFieldFilter } from '../../contracts/index.ts';

const loadOwnFields = async (): Promise<OwnFieldFilter[]> =>
  (await call(listOwnFieldFilters, {})).fields;

const loadNothing = (): Promise<OwnFieldFilter[]> => Promise.resolve([]);

const NO_FIELDS: readonly OwnFieldFilter[] = [];

/** The fields, or none until they are loaded or when not `wanted`. */
export function useOwnFields(wanted: boolean): readonly OwnFieldFilter[] {
  const { state } = useLoad(wanted ? loadOwnFields : loadNothing, null);
  return state.status === 'ready' ? state.value : NO_FIELDS;
}

/** Every choice of every field, named "Field: Choice", as a filter's values. */
export const ownFieldChoices = (fields: readonly OwnFieldFilter[]) =>
  fields.flatMap((field) =>
    field.choices.map((choice) => ({
      value: choice.value,
      label: `${field.label}: ${choice.label}`,
      field: field.label,
      choice: choice.label,
    })),
  );
