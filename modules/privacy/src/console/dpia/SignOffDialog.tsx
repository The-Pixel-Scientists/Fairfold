// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { FormField, Input } from '@pixel-scientists/ui';
import { hasChanged, type OpenedAt } from '@pixel-scientists/ui/tool';

import { signOffDpia } from '../../contracts/index.ts';
import type { Dpia } from '../../contracts/index.ts';
import { ActionDialog, text } from '../parts.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
  dpiaId: string;
  /** The form's own useOpened(): signing changes the record, and the form goes on from that copy. */
  signing: (send: (options: OpenedAt) => Promise<Dpia>) => Promise<Dpia>;
  onSigned: (dpia: Dpia) => void;
  /** Somebody changed it while it was open, so it was not signed off. */
  onChanged: () => Promise<void>;
}

/** Signs the DPIA off as the signed-in member: the body carries only when to review it. */
export function SignOffDialog({ open, onClose, dpiaId, signing, onSigned, onChanged }: Props) {
  return (
    <ActionDialog
      open={open}
      onClose={onClose}
      title="Sign off DPIA"
      description="You are signing this assessment off in your own name. Changing it afterwards reopens it."
      submit="Sign off DPIA"
      fields={['reviewOn']}
      action={async (data, idempotencyKey) => {
        try {
          onSigned(
            await signing((options) =>
              call(
                signOffDpia,
                { params: { dpiaId }, body: { reviewOn: text(data, 'reviewOn') } },
                { ...options, ...(idempotencyKey === undefined ? {} : { idempotencyKey }) },
              ),
            ),
          );
        } catch (error) {
          if (!hasChanged(error)) throw error;
          await onChanged();
        }
        onClose();
      }}
    >
      {(errorFor) => (
        <FormField
          label="Review on"
          id="reviewOn"
          hint="The day this assessment should be looked at again."
          error={errorFor('reviewOn')}
        >
          <Input name="reviewOn" type="date" />
        </FormField>
      )}
    </ActionDialog>
  );
}
