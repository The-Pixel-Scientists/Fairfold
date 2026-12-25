// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a person stands on a form with a limited number of places, and the
// way to give up a place they cannot use so that somebody else gets it.

import { Button, Dialog, Panel } from '@pixel-scientists/ui';
import { useState } from 'react';

import { giveUpMyPlace } from '../contracts/index.ts';
import type { PlaceState } from '../contracts/index.ts';
import { useFormsHost } from './host.tsx';
import { YOUR_PLACE } from './places.ts';
import { wordsFor } from './problems.ts';

const WORDS = {
  held: {
    more: 'If you cannot use it, give it up so that somebody else can have it.',
    button: 'Give up my place',
    title: 'Give up your place?',
    description: 'We may give it to somebody else straight away, so you might not get it back.',
    keep: 'Keep my place',
  },
  waiting: {
    more: 'We will email you if we can give you a place.',
    button: 'Leave the waiting list',
    title: 'Leave the waiting list?',
    description: 'If you change your mind, you would join it again at the end.',
    keep: 'Stay on the list',
  },
} as const;

export function YourPlace({ responseId, initial }: { responseId: string; initial: PlaceState }) {
  const { call } = useFormsHost();
  const [place, setPlace] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const words = place === 'given_up' ? null : WORDS[place];

  async function giveUp() {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const after = await call(giveUpMyPlace, { params: { responseId } });
      if (after.place !== null) setPlace(after.place);
      setAsking(false);
    } catch (error) {
      setProblem(wordsFor(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Your place">
      <p role="status" className="text-body font-medium text-ink">
        {YOUR_PLACE[place]}
      </p>
      {words !== null && (
        <>
          <p className="text-body text-ink">{words.more}</p>
          <div>
            <Button
              onClick={() => {
                setAsking(true);
              }}
            >
              {words.button}
            </Button>
          </div>
          <Dialog
            open={asking}
            onOpenChange={setAsking}
            title={words.title}
            description={words.description}
            actions={
              <>
                <Button
                  data-autofocus
                  onClick={() => {
                    setAsking(false);
                  }}
                >
                  {words.keep}
                </Button>
                <Button
                  variant="primary"
                  aria-disabled={busy || undefined}
                  onClick={() => void giveUp()}
                >
                  {words.button}
                </Button>
              </>
            }
          >
            {problem !== '' && (
              <p role="alert" className="text-body font-medium text-danger">
                {problem}
              </p>
            )}
          </Dialog>
        </>
      )}
    </Panel>
  );
}
