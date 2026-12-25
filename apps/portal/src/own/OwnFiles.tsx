// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The files somebody keeps with one thing of their own, such as the evidence
// with an activity or the receipts with a claim: the list, and the control
// that adds and removes them while it is open to change.

import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import type { FileType } from '@pixel-scientists/domain/files';
import { FileQuestion } from '@pixel-scientists/ui';
import { useState } from 'react';

import { helpers } from '../apply/helpers.ts';
import type { Files } from './files.ts';

export function OwnFiles({
  id,
  label,
  hint,
  types,
  max,
  attached,
  open,
}: {
  /** The record they are kept with, which is also their field in `attached`. */
  id: string;
  label: string;
  hint: string;
  types: readonly FileType[];
  max: number;
  attached: Files;
  /** Whether files may still be added and removed. */
  open: boolean;
}) {
  const [refused, setRefused] = useState<readonly string[]>([]);
  return (
    <>
      <FileQuestion
        field={{
          id,
          type: 'file',
          label,
          hint,
          required: false,
          allowedTypes: [...types],
          maxBytes: MAX_FILE_BYTES,
          maxFiles: max,
        }}
        files={{ ...attached.form, readOnly: !open }}
        errors={refused}
        onRefused={setRefused}
        helpers={helpers}
      />
      {attached.removeFailed && (
        <p role="alert" className="text-body font-medium text-danger">
          We could not take the file out. Check your connection and try again.
        </p>
      )}
    </>
  );
}
