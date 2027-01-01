// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The code the funder's finance system knows a grant by (issue 206), such as
// a project code or cost centre. Payments puts it beside each payment and
// commitment of the grant in the ledger export.

import {
  asProblem,
  Button,
  FormField,
  Input,
  Panel,
  SummaryList,
  useCan,
  SaidNotice,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { SubmitEvent } from 'react';

import type { Award } from '../../contracts/index.ts';
import { saveFinanceReference } from './loaders.ts';

export function FinanceReferencePanel({
  submissionId,
  award,
  setAward,
}: {
  submissionId: string;
  award: Award;
  setAward: (award: Award) => void;
}) {
  const canChange = useCan('grants.decisions.record');
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [pending, setPending] = useState(false);
  const copy = { updatedAt: award.changed?.financeReference ?? null };
  const opened = useOpened(copy);

  async function save(reference: string | null) {
    if (pending) return;
    setPending(true);
    setProblem(null);
    try {
      setAward(await opened((options) => saveFinanceReference(submissionId, reference, options)));
      setEditing(false);
      setSaid(reference === null ? 'Finance reference taken away.' : 'Finance reference saved.');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    } finally {
      setPending(false);
    }
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = value.trim();
    void save(trimmed === '' ? null : trimmed);
  }

  return (
    <Panel
      title="Finance system reference"
      actions={
        canChange && !editing ? (
          <Button
            onClick={() => {
              opened.again(copy);
              setValue(award.financeReference ?? '');
              setSaid('');
              setEditing(true);
            }}
          >
            {award.financeReference === null ? 'Add reference' : 'Change reference'}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3">
        <SaidNotice>{said}</SaidNotice>
        {editing ? (
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            <FormField
              id="grant-finance-reference"
              label="Reference"
              hint="The code your finance system uses for this grant, such as a project code. Leave it empty to take it away."
              error={problem ?? undefined}
              className="w-full max-w-sm"
            >
              <Input
                value={value}
                autoComplete="off"
                maxLength={60}
                onChange={(event) => {
                  setValue(event.currentTarget.value);
                }}
              />
            </FormField>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                onClick={() => {
                  setEditing(false);
                  setProblem(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
                Save reference
              </Button>
            </div>
          </form>
        ) : (
          <SummaryList
            items={[
              {
                term: 'Reference',
                value: award.financeReference ?? 'Not set. The ledger export leaves it empty.',
              },
            ]}
          />
        )}
      </div>
    </Panel>
  );
}
