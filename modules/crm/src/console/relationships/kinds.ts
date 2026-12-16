// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The kinds of relationship a member can choose (issue 204): Fairfold's, in
// the funder's own words from its wording settings, and the funder's own.

import { call } from '@pixel-scientists/domain/api';
import { useLoad, useWording } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { listRelationshipKinds } from '../../contracts/index.ts';
import type { RelationshipKind, ShippedRelationshipKind } from '../../contracts/index.ts';

export const loadRelationshipKinds = async (): Promise<RelationshipKind[]> =>
  (await call(listRelationshipKinds, {})).kinds;

/** A kind's name: a shipped kind in the funder's words, their own kind as they named it. */
export function useKindLabel(): (
  kind: Pick<RelationshipKind, 'id' | 'label' | 'shipped'>,
) => string {
  const word = useWording();
  return useCallback(
    (kind) =>
      kind.shipped ? word(`relationship.${kind.id as ShippedRelationshipKind}`) : kind.label,
    [word],
  );
}

const NO_KINDS: readonly { value: string; label: string }[] = [];

/** The kinds as choices for a segment filter, loaded only when `wanted`. */
export function useRelationshipKindChoices(wanted: boolean) {
  const { state } = useLoad(wanted ? loadRelationshipKinds : loadNothing, null);
  const label = useKindLabel();
  return state.status === 'ready'
    ? state.value.map((kind) => ({ value: kind.id, label: label(kind) }))
    : NO_KINDS;
}

const loadNothing = (): Promise<RelationshipKind[]> => Promise.resolve([]);
