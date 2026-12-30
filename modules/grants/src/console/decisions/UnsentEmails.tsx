// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, Notice, useCan } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { EmailDelivery } from '../../contracts/index.ts';
import { problemLines } from '../assessment/problems.ts';
import { Failure } from './Failure.tsx';
import { sendUnsent } from './loaders.ts';
import { countOf } from './totals.ts';
import { useStepUp } from './useStepUp.tsx';

export interface UnsentEmailsProps {
  roundId: string;
  /** How many emails are waiting to send or were not sent. */
  count: number;
  /** How many of those were queued in the last few minutes and have not failed. */
  onTheWay?: number;
  onSent: (delivery: EmailDelivery) => void;
}

/**
 * Says that emails have not gone, and sends them again. Applicants can already
 * read a released decision when they sign in. Only for someone who can release.
 * Emails queued moments ago are on their way, and are not a warning.
 */
export function UnsentEmails({ roundId, count, onTheWay = 0, onSent }: UnsentEmailsProps) {
  const canRelease = useCan('grants.decisions.release');
  const stepUp = useStepUp();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<readonly string[]>([]);
  // What this page itself queued again, which the list still shows as unsent until the emails go.
  const [queued, setQueued] = useState(0);
  if (count === 0) return null;
  if (Math.max(onTheWay, queued) >= count) {
    return (
      <Notice
        tone="info"
        title={`${countOf(count, 'decision email')} on ${count === 1 ? 'its' : 'their'} way`}
      >
        Emails go by themselves within a few minutes of a release. Applicants can read their
        decision when they sign in either way.
      </Notice>
    );
  }

  async function send() {
    if (pending) return;
    setPending(true);
    setFailure([]);
    try {
      const delivery = await stepUp.run(() => sendUnsent(roundId));
      if (delivery !== null) {
        setQueued(delivery.failed === 0 ? delivery.pending : 0);
        onSent(delivery);
      }
    } catch (error) {
      setFailure(problemLines(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Notice
        tone="warning"
        title={`${countOf(count, 'decision email')} not sent yet`}
        action={
          canRelease && (
            <Button
              aria-disabled={pending || undefined}
              onClick={() => {
                void send();
              }}
            >
              Send unsent emails
            </Button>
          )
        }
      >
        These failed, or have waited more than a few minutes. Send them again. Applicants can read
        their decision when they sign in either way.
      </Notice>
      <Failure lines={failure} />
      {stepUp.dialog}
    </>
  );
}
