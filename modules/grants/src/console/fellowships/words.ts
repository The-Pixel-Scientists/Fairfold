// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How fellowships read (#119): roles, review outcomes and reasons in the
// funder's own words, the tone each standing takes, and the calls the
// screens make.

import { call } from '@pixel-scientists/domain/api';
import { wordingCatalogue } from '@pixel-scientists/domain/platform';
import type { WordingKey } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';
import { useWording } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { getFellowship, listFellowships } from '../../contracts/index.ts';
import type { FellowshipQuery, FellowshipStanding } from '../../contracts/index.ts';
import { listAddress } from '../listAddress.ts';

export const FELLOWSHIPS_PATH = '/fellowships';

/** One fellowship's page, by the submission it was awarded on. */
export const fellowshipPath = (submissionId: string) => `${FELLOWSHIPS_PATH}/${submissionId}`;

/** The list's address for these filters. */
export const fellowshipsAddress = (query: FellowshipQuery) => listAddress(FELLOWSHIPS_PATH, query);

export const standingTones: Record<FellowshipStanding, TagTone> = {
  upcoming: 'neutral',
  active: 'success',
  paused: 'warning',
  finished: 'neutral',
  ended_early: 'neutral',
};

export const outcomeTones: Record<string, TagTone> = {
  on_track: 'success',
  needs_support: 'warning',
  concerns: 'danger',
  complete: 'success',
};

type Kind = 'role' | 'outcome' | 'reason';

/** What the funder calls a role, an outcome or a reason; a key Fairfold no longer ships shows as stored. */
export function useFellowshipWord(): (kind: Kind, key: string) => string {
  const word = useWording();
  return useCallback(
    (kind: Kind, key: string) => {
      const wording = `fellowship_${kind}.${key}`;
      return wording in wordingCatalogue ? word(wording as WordingKey) : key;
    },
    [word],
  );
}

export const loadFellowship = (submissionId: string) =>
  call(getFellowship, { params: { submissionId } });

export const loadFellowships = (query: FellowshipQuery) => call(listFellowships, { query });
