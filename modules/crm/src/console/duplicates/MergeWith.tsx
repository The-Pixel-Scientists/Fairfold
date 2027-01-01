// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Picking the other record of a pair nobody suggested, such as a person who
// is here under two surnames (#1185). It only leads to the comparison, where
// a merge is decided.

import type { PartyKind } from '@pixel-scientists/party/contracts';
import { Button, Dialog, FormField, Input, Link, asProblem, useCan } from '@pixel-scientists/ui';
import { useState } from 'react';

import { search } from '../loaders.ts';
import { comparePath } from '../paths.ts';

const words = {
  organisation: { hint: 'A name, or a charity or company number.', none: 'No other organisations' },
  person: { hint: 'A name or an email address.', none: 'No other people' },
} as const satisfies Record<PartyKind, object>;

function Finder({
  kind,
  partyId,
  onClose,
}: {
  kind: PartyKind;
  partyId: string;
  onClose: () => void;
}) {
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<{ id: string; label: string }[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function find() {
    if (term.trim().length < 2) {
      setProblem('Enter at least 2 characters.');
      return;
    }
    setProblem(null);
    try {
      const page = await search({ term, kinds: [kind] });
      setFound(page.results.filter(({ id }) => id !== partyId));
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Merge with another record"
      description="Find the other record, then compare the two. Nothing is merged until you confirm it there."
      actions={<Button onClick={onClose}>Cancel</Button>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <FormField
            id="mergeSearch"
            label="The other record"
            hint={words[kind].hint}
            error={problem ?? undefined}
            className="w-full max-w-sm"
          >
            <Input
              type="search"
              autoComplete="off"
              value={term}
              onChange={(event) => {
                setTerm(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void find();
                }
              }}
            />
          </FormField>
          <Button onClick={() => void find()}>Find</Button>
        </div>
        <div role="status">
          {found !== null && found.length === 0 && (
            <p className="text-body text-muted">{words[kind].none} match. Check the spelling.</p>
          )}
        </div>
        {found !== null && found.length > 0 && (
          <ul aria-label="Records found" className="flex flex-col gap-2">
            {found.map(({ id, label }) => (
              <li key={id}>
                <Link to={comparePath(kind, partyId, id)}>Compare with {label}</Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

/** On a record in use, for whoever may merge records. */
export function MergeWith({
  kind,
  partyId,
  status,
}: {
  kind: PartyKind;
  partyId: string;
  status: string;
}) {
  const merges = useCan('crm.parties.merge');
  const [open, setOpen] = useState(false);
  if (!merges || status !== 'active') return null;
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        Merge with another record
      </Button>
      {open && (
        <Finder
          kind={kind}
          partyId={partyId}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
