// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A file chooser that uploads the chosen file at once and hands back what the
// server stored. The server scans the file before it answers, so a file that
// comes back is clean and ready to link; it is linked only when the visit or
// the answers are saved.

import { ProblemError } from '@pixel-scientists/domain/api';
import type { FileView } from '@pixel-scientists/domain/files';
import { useId, useState } from 'react';

const NOT_SENT = 'The file was not added. Check your connection and try again.';

const said = (error: unknown) => (error instanceof ProblemError ? error.message : NOT_SENT);

export function AddFile({
  label,
  hint,
  send,
  onAdded,
}: {
  label: string;
  hint: string;
  send: (file: File) => Promise<FileView>;
  onAdded: (file: FileView) => void;
}) {
  const id = useId();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');

  async function add(file: File) {
    setProblem('');
    setSending(true);
    try {
      onAdded(await send(file));
    } catch (error) {
      setProblem(said(error));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-body font-medium text-ink">
        {label}
      </label>
      <p id={`${id}-hint`} className="text-body text-muted">
        {sending ? 'Uploading and checking the file for viruses.' : hint}
      </p>
      <input
        id={id}
        type="file"
        aria-describedby={`${id}-hint`}
        className="text-body text-ink"
        disabled={sending}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file !== undefined) void add(file);
        }}
      />
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
    </div>
  );
}
