// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, Dialog, ErrorSummary, RadioGroup, useSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';

import { reasonsFor, type DuplicateFlag } from '../../contracts/index.ts';
import { dismissFlag } from '../loaders.ts';
import { dismissReasonWords } from '../words.ts';

const FIELDS = ['reason'] as const;

const HINTS = {
  shared:
    'Say why this needs no action. The pair stays listed, marked as dismissed under your name. It changes neither record and pays nobody. If you are still asking, leave it open.',
  other:
    'Say why this needs no action. The flag stays listed, marked as dismissed under your name, whenever these two records match in the same way. Dismissing changes neither record.',
} as const;

/** Asks why a flag needs no action, with the reasons its signal allows, and dismisses it. */
export function DismissDialog({
  flag,
  onClose,
  onDismissed,
}: {
  flag: DuplicateFlag | null;
  onClose: () => void;
  onDismissed: (flag: DuplicateFlag) => void;
}) {
  const [reason, setReason] = useState('');
  const form = useSubmit(FIELDS, async () => {
    if (flag === null) return;
    onDismissed(await dismissFlag(flag.id, reason));
    setReason('');
    onClose();
  });
  return (
    <Dialog
      open={flag !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Dismiss flag"
      description={flag?.signal === 'shared_bank_details' ? HINTS.shared : HINTS.other}
    >
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <RadioGroup
          legend="Why dismiss it?"
          name="reason"
          id="reason"
          value={reason}
          onValueChange={setReason}
          options={reasonsFor(flag?.signal ?? 'similar_name').map((value) => ({
            value,
            label: dismissReasonWords[value],
          }))}
          error={form.errorFor('reason')}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Dismiss flag
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
