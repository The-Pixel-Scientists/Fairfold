// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether one response has a place on a form with a limited number of them.
// The database decides who waits; staff give the places that come free.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import { asProblem, Button, Panel, Tag, useCan } from '@pixel-scientists/ui';
import { orReadAgain } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { setResponsePlace } from '../../contracts/index.ts';
import type {
  FormResponse,
  PlaceInput,
  PlaceState,
  ResponseSummary,
  ResponseTotals,
} from '../../contracts/index.ts';
import { placeTones, placeWords } from '../words.ts';

type Counts = NonNullable<ResponseTotals['places']>;

const COUNTED = { held: 'held', waiting: 'waiting', given_up: 'givenUp' } as const satisfies Record<
  PlaceState,
  keyof Counts
>;

const GIVE_UP: Record<Exclude<PlaceState, 'given_up'>, string> = {
  held: 'They gave up their place',
  waiting: 'They no longer want a place',
};

/** What a change to the response does to the page, and how the page finds out about somebody else's. */
export interface Changes {
  onChanged: (summary: ResponseSummary) => void;
  readAgain: () => Promise<void>;
}

export function Place({
  response,
  limit,
  places,
  onChanged,
  readAgain,
}: {
  response: Pick<FormResponse, 'id' | 'place' | 'personId' | 'spamReason' | 'updatedAt'>;
  limit: number;
  places: Counts;
} & Changes) {
  const canManage = useCan('forms.responses.manage');
  const { place } = response;
  const [counts, setCounts] = useState(places);
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  // Spam takes no place, whatever its row says.
  if (response.spamReason !== null) return null;

  async function change(to: PlaceInput['place']) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    setSaid('');
    try {
      const choice = { params: { responseId: response.id }, body: { place: to } };
      const after = await orReadAgain(
        call(setResponsePlace, choice, { openedAt: response.updatedAt }),
        readAgain,
      );
      const [from, into] = [COUNTED[place], COUNTED[after.place]];
      setCounts((before) => {
        const left = { ...before, [from]: before[from] - 1 };
        return { ...left, [into]: left[into] + 1 };
      });
      onChanged(after);
      setSaid(
        to === 'given_up'
          ? 'Saved.'
          : response.personId === null
            ? 'They have a place.'
            : 'They have a place, and we are emailing them.',
      );
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Place">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink">
        <Tag tone={placeTones[place]}>{placeWords[place]}</Tag>
        <span className="text-muted">
          {`${formatNumber(counts.held)} of ${formatNumber(limit)} places taken`}
          {counts.waiting > 0 && `, ${formatNumber(counts.waiting)} waiting`}
        </span>
      </div>
      {canManage && (
        <div className="flex flex-wrap items-center gap-3">
          {place !== 'held' && (
            <Button
              variant="primary"
              aria-disabled={busy || undefined}
              onClick={() => void change('held')}
            >
              Give them a place
            </Button>
          )}
          {place !== 'given_up' && (
            <Button aria-disabled={busy || undefined} onClick={() => void change('given_up')}>
              {GIVE_UP[place]}
            </Button>
          )}
          <p role="status" className="text-body text-muted">
            {said}
          </p>
        </div>
      )}
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
    </Panel>
  );
}
