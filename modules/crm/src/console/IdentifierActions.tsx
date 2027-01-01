// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Verifying or removing one of an organisation's unverified identifiers,
// each after a question in a dialog. A verified identifier is a checked
// fact and offers neither: to correct one, change its number, which clears
// the verification. The refusal the API gives is shown as it says it.

import { call } from '@pixel-scientists/domain/api';
import { removeIdentifier, verifyIdentifier } from '@pixel-scientists/party/contracts';
import type { ConsoleOrganisation } from '@pixel-scientists/party/contracts';
import { Button, Dialog, asProblem } from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { schemeWords } from './words.ts';

type Identifier = ConsoleOrganisation['identifiers'][number];
type Action = 'verify' | 'remove';

const asked = {
  verify: {
    title: 'Verify this number',
    confirm: 'Yes, I checked it',
    pending: 'Verifying…',
    done: 'Identifier verified.',
  },
  remove: {
    title: 'Remove this number',
    confirm: 'Remove it',
    pending: 'Removing…',
    done: 'Identifier removed.',
  },
} as const satisfies Record<Action, Record<string, string>>;

const CHANGED =
  'This number has been changed since you opened this page, so it is not verified. Check the new number on the register first.';

function question(action: Action, row: Identifier): string {
  return action === 'verify'
    ? `Only verify ${row.identifier} once you have found it on the register (${schemeWords(row.scheme)}) and it belongs to this organisation.`
    : `${row.identifier} will come off this organisation's record. The change stays in its history.`;
}

/** The buttons for one identifier, or nothing for a verified one. */
export function IdentifierActions({
  organisationId,
  row,
  onDone,
}: {
  organisationId: string;
  row: Identifier;
  /** Called with the words to say once the change is saved, or none to read the number again. */
  onDone: (words: string) => void;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The number is no longer the one shown, so what they checked is not what they would verify. */
  const [moved, setMoved] = useState(false);
  if (row.verified) return null;

  function open(next: Action | null) {
    setProblem(null);
    setAction(next);
    if (moved) onDone('');
  }

  async function confirm() {
    if (action === null || pending) return;
    setPending(true);
    try {
      const params = { organisationId, identifierId: row.id };
      if (action === 'verify') {
        await call(verifyIdentifier, { params }, { openedAt: row.updatedAt });
      } else await call(removeIdentifier, { params });
      const words = asked[action].done;
      setAction(null);
      onDone(words);
    } catch (error) {
      setMoved(hasChanged(error));
      setProblem(
        hasChanged(error)
          ? CHANGED
          : (asProblem(error)?.detail ?? 'Something went wrong. Try again.'),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        aria-label={`Verify ${row.identifier}`}
        onClick={() => {
          open('verify');
        }}
      >
        Verify
      </Button>
      <Button
        aria-label={`Remove ${row.identifier}`}
        onClick={() => {
          open('remove');
        }}
      >
        Remove
      </Button>
      <Dialog
        open={action !== null}
        onOpenChange={(next) => {
          if (!next) open(null);
        }}
        title={action === null ? '' : asked[action].title}
        description={action === null ? undefined : question(action, row)}
        actions={
          action === null ? undefined : moved ? (
            <Button
              variant="primary"
              onClick={() => {
                open(null);
              }}
            >
              Show the new number
            </Button>
          ) : (
            <>
              <Button
                variant={action === 'remove' ? 'danger' : 'primary'}
                aria-disabled={pending || undefined}
                onClick={() => void confirm()}
              >
                {pending ? asked[action].pending : asked[action].confirm}
              </Button>
              <Button
                data-autofocus
                onClick={() => {
                  open(null);
                }}
              >
                Cancel
              </Button>
            </>
          )
        }
      >
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
      </Dialog>
    </div>
  );
}
